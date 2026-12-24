-- =============================================================================
-- Joinio Forward Migration 0008: Module 5 Host Operations & Notifications
--
-- Reuses all existing tables and enums from migrations 0001-0007 without
-- creating duplicate tables, types, or unapproved automation rules.
-- NOTE: Prepared in repo alongside Module 5 MockBackend + UI; NOT YET EXECUTED
-- against a live PostgreSQL or Supabase instance in this workspace.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Notification Deduplication Key
-- -----------------------------------------------------------------------------
alter table public.notifications
  add column if not exists dedup_key text;

create unique index if not exists notifications_dedup_key_uidx
  on public.notifications (dedup_key)
  where dedup_key is not null;

-- -----------------------------------------------------------------------------
-- 2. Activity Optional Attendance Mode Toggle
-- -----------------------------------------------------------------------------
create or replace function public.set_activity_attendance_mode(
  p_host_id     bigint,
  p_target_kind public.booking_target_kind,
  p_target_id   bigint,
  p_mode        public.attendance_tracking_mode
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
begin
  if v_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if p_target_kind = 'event' then
    if not private.has_host_permission(p_host_id, 'events.manage') then
      raise exception 'Permission denied.' using errcode = '42501';
    end if;
    update public.events
    set attendance_tracking_mode = p_mode
    where id = p_target_id and host_id = p_host_id;
    if not found then
      raise exception 'Event not found.' using errcode = 'P0002';
    end if;
    insert into public.host_audit_logs (
      host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary
    )
    values (
      p_host_id, 'user', v_user_id, 'event.updated', 'event', p_target_id::text,
      'Set attendance tracking mode to ' || p_mode::text
    );
  else
    if not private.has_host_permission(p_host_id, 'classes.manage') then
      raise exception 'Permission denied.' using errcode = '42501';
    end if;
    update public.class_series
    set attendance_tracking_mode = p_mode
    where id = p_target_id and host_id = p_host_id;
    if not found then
      raise exception 'Class series not found.' using errcode = 'P0002';
    end if;
    insert into public.host_audit_logs (
      host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary
    )
    values (
      p_host_id, 'user', v_user_id, 'class_series.updated', 'class_series', p_target_id::text,
      'Set attendance tracking mode to ' || p_mode::text
    );
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- 3. Manual Host Participant Restrictions (Create & Lift; Fail-Closed on Auto)
-- -----------------------------------------------------------------------------
create or replace function public.create_host_participant_restriction(
  p_host_id          bigint,
  p_user_id          uuid,
  p_restriction_type public.restriction_type,
  p_source_reason    public.restriction_source_reason default 'manual_host_action',
  p_starts_at        timestamptz default now(),
  p_ends_at          timestamptz default null,
  p_internal_note    text default ''
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id    uuid := (select auth.uid());
  v_starts      timestamptz := coalesce(p_starts_at, now());
  v_note        text := trim(coalesce(p_internal_note, ''));
  v_reason_text text;
  v_id          bigint;
begin
  if v_actor_id is null or not private.has_host_permission(p_host_id, 'restrictions.manage') then
    raise exception 'Permission denied.' using errcode = '42501';
  end if;

  if p_source_reason in ('no_show_policy', 'late_cancellation') then
    raise exception 'Automated policy restrictions are disabled pending Product Owner approval.'
      using errcode = '42501';
  end if;

  if p_ends_at is not null and p_ends_at <= v_starts then
    raise exception 'Restriction expiry must be later than start time.' using errcode = '22023';
  end if;

  if char_length(v_note) < 2 then
    raise exception 'Enter a host-only internal note for this restriction.' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.bookings b where b.host_id = p_host_id and b.user_id = p_user_id
    union all
    select 1 from public.participant_class_passes cp where cp.host_id = p_host_id and cp.user_id = p_user_id
  ) then
    raise exception 'Participant has no bookings or class passes with this host.' using errcode = '22023';
  end if;

  if exists (
    select 1
    from public.host_participant_restrictions r
    where r.host_id = p_host_id
      and r.user_id = p_user_id
      and r.restriction_type = p_restriction_type
      and r.status = 'active'
      and (r.ends_at is null or r.ends_at > v_starts)
  ) then
    raise exception 'An active restriction of this type already exists for this participant.'
      using errcode = '23505';
  end if;

  v_reason_text := case
    when p_restriction_type = 'booking_blocked' then 'Booking with this host is currently restricted.'
    else 'This payment method is currently unavailable for your account with this host.'
  end;

  insert into public.host_participant_restrictions (
    host_id, user_id, restriction_type, source_reason, status,
    starts_at, ends_at, participant_reason, internal_note, created_by_user_id
  )
  values (
    p_host_id, p_user_id, p_restriction_type, 'manual_host_action', 'active',
    v_starts, p_ends_at, v_reason_text, v_note, v_actor_id
  )
  returning id into v_id;

  insert into public.host_audit_logs (
    host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary
  )
  values (
    p_host_id, 'user', v_actor_id, 'restriction.created', 'host_participant_restriction',
    v_id::text, 'Created manual restriction (' || p_restriction_type::text || ')'
  );

  return v_id;
end;
$$;

create or replace function public.lift_host_participant_restriction(
  p_host_id        bigint,
  p_restriction_id bigint,
  p_lift_reason    text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := (select auth.uid());
  v_row      public.host_participant_restrictions;
begin
  if v_actor_id is null or not private.has_host_permission(p_host_id, 'restrictions.manage') then
    raise exception 'Permission denied.' using errcode = '42501';
  end if;

  select * into v_row
  from public.host_participant_restrictions
  where id = p_restriction_id and host_id = p_host_id
  for update;

  if not found then
    raise exception 'Restriction not found.' using errcode = 'P0002';
  end if;
  if v_row.status <> 'active' or (v_row.ends_at is not null and v_row.ends_at <= now()) then
    raise exception 'Only active restrictions can be lifted.' using errcode = 'P0001';
  end if;

  update public.host_participant_restrictions
  set status = 'lifted',
      lifted_by_user_id = v_actor_id,
      lifted_at = now(),
      lift_reason = nullif(trim(coalesce(p_lift_reason, '')), '')
  where id = v_row.id;

  insert into public.host_audit_logs (
    host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary
  )
  values (
    p_host_id, 'user', v_actor_id, 'restriction.lifted', 'host_participant_restriction',
    v_row.id::text, coalesce(nullif(trim(coalesce(p_lift_reason, '')), ''), 'Lifted manual restriction')
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. Host Operational Report (Strictly Non-Financial & Email-Free under reports.view)
-- -----------------------------------------------------------------------------
create or replace function public.get_host_operational_report(
  p_host_id bigint
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id          uuid := (select auth.uid());
  v_total_bookings   bigint;
  v_event_bookings   bigint;
  v_class_bookings   bigint;
  v_participants     bigint;
  v_finite_cnt       bigint;
  v_unlimited_cnt    bigint;
  v_finite_cap_sum   bigint;
  v_finite_booked    bigint;
  v_active_rest_cnt  bigint;
begin
  if v_user_id is null or not private.has_host_permission(p_host_id, 'reports.view') then
    raise exception 'Permission denied.' using errcode = '42501';
  end if;

  select
    count(*),
    count(*) filter (where target_kind = 'event'),
    count(*) filter (where target_kind = 'class'),
    count(distinct user_id)
  into v_total_bookings, v_event_bookings, v_class_bookings, v_participants
  from public.bookings
  where host_id = p_host_id;

  select
    coalesce(sum(case when cap is not null and cap > 0 then 1 else 0 end), 0),
    coalesce(sum(case when cap is null then 1 else 0 end), 0),
    coalesce(sum(case when cap is not null and cap > 0 then cap else 0 end), 0),
    coalesce(sum(case when cap is not null and cap > 0 then alloc else 0 end), 0)
  into v_finite_cnt, v_unlimited_cnt, v_finite_cap_sum, v_finite_booked
  from (
    select e.overall_capacity as cap, e.total_allocated as alloc
    from public.events e
    where e.host_id = p_host_id and e.status not in ('draft', 'cancelled')
    union all
    select cs.effective_capacity as cap, cs.spots_allocated as alloc
    from public.class_sessions cs
    where cs.host_id = p_host_id and cs.status <> 'cancelled'
  ) cap_rows;

  select count(*)
  into v_active_rest_cnt
  from public.host_participant_restrictions r
  where r.host_id = p_host_id
    and r.status = 'active'
    and r.starts_at <= now()
    and (r.ends_at is null or r.ends_at > now());

  return jsonb_build_object(
    'total_bookings', v_total_bookings,
    'event_bookings_count', v_event_bookings,
    'class_bookings_count', v_class_bookings,
    'distinct_participants_count', v_participants,
    'finite_capacity_activity_count', v_finite_cnt,
    'unlimited_capacity_activity_count', v_unlimited_cnt,
    'finite_capacity_total', v_finite_cap_sum,
    'finite_spots_booked', v_finite_booked,
    'capacity_utilisation_pct',
      case when v_finite_cap_sum > 0 then round((v_finite_booked::numeric / v_finite_cap_sum) * 100)::integer else null end,
    'active_restrictions_count', v_active_rest_cnt
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. Notification Read Helpers (Recipient-Scoped)
-- -----------------------------------------------------------------------------
create or replace function public.mark_notification_read(
  p_notification_id bigint
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
begin
  if v_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  update public.notifications
  set read_at = coalesce(read_at, now())
  where id = p_notification_id and recipient_user_id = v_user_id;
end;
$$;

create or replace function public.mark_all_notifications_read()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
begin
  if v_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  update public.notifications
  set read_at = now()
  where recipient_user_id = v_user_id and read_at is null;
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. Explicit Least-Privilege Grants
-- -----------------------------------------------------------------------------
revoke execute on function public.set_activity_attendance_mode(bigint, public.booking_target_kind, bigint, public.attendance_tracking_mode) from public, anon;
revoke execute on function public.create_host_participant_restriction(bigint, uuid, public.restriction_type, public.restriction_source_reason, timestamptz, timestamptz, text) from public, anon;
revoke execute on function public.lift_host_participant_restriction(bigint, bigint, text) from public, anon;
revoke execute on function public.get_host_operational_report(bigint) from public, anon;
revoke execute on function public.mark_notification_read(bigint) from public, anon;
revoke execute on function public.mark_all_notifications_read() from public, anon;

grant execute on function public.set_activity_attendance_mode(bigint, public.booking_target_kind, bigint, public.attendance_tracking_mode) to authenticated, service_role;
grant execute on function public.create_host_participant_restriction(bigint, uuid, public.restriction_type, public.restriction_source_reason, timestamptz, timestamptz, text) to authenticated, service_role;
grant execute on function public.lift_host_participant_restriction(bigint, bigint, text) to authenticated, service_role;
grant execute on function public.get_host_operational_report(bigint) to authenticated, service_role;
grant execute on function public.mark_notification_read(bigint) to authenticated, service_role;
grant execute on function public.mark_all_notifications_read() to authenticated, service_role;

commit;

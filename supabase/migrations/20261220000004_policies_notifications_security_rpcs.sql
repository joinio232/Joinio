-- =============================================================================
-- Joinio Migration 0004: Approved No-Show Policies, Host Restrictions,
-- Notifications, Private Auth Helpers, 2026 PostgREST Grants, Strict RLS,
-- Security-Invoker Discovery Views & Transactional RPCs
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Policy, Restriction & Notification Enums and Tables (Tables 32-35)
-- -----------------------------------------------------------------------------

create type public.policy_applies_to as enum ('classes', 'events', 'both');

create type public.no_show_penalty_type as enum (
  'warning',
  'credit_forfeit',
  'temporary_booking_restriction',
  'require_prepayment'
);

create type public.policy_approval_status as enum (
  'draft',
  'pending_review',
  'approved',
  'rejected',
  'archived'
);

create type public.restriction_type as enum (
  'booking_blocked',
  'manual_payment_blocked',
  'prepayment_required'
);

create type public.restriction_source_reason as enum (
  'no_show_policy',
  'late_cancellation',
  'manual_host_action'
);

create type public.restriction_status as enum ('active', 'expired', 'lifted');

create type public.notification_category as enum (
  'team_invite',
  'booking',
  'payment',
  'schedule_change',
  'pass_credit',
  'restriction',
  'system'
);

create type public.notification_channel as enum ('in_app', 'email');
create type public.delivery_status as enum ('pending', 'sent', 'failed', 'skipped');

-- 32. Approved Host No-Show Policies (Platform approval required before activation)
create table public.host_no_show_policies (
  id                        bigint generated always as identity primary key,
  host_id                   bigint not null references public.hosts (id) on delete cascade,
  policy_name               text not null,
  applies_to                public.policy_applies_to not null,
  late_cancel_cutoff_minutes integer,
  max_no_shows_count        integer,
  window_days               integer,
  penalty_type              public.no_show_penalty_type not null,
  restriction_duration_days integer,
  approval_status           public.policy_approval_status not null default 'draft',
  approved_by_operator_id   bigint references public.platform_operators (id) on delete set null,
  approved_at               timestamptz,
  rejection_reason          text,
  is_active                 boolean not null default false,
  created_by                uuid not null references public.profiles (id) on delete restrict,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),

  constraint host_no_show_policies_name_len_chk check (char_length(trim(policy_name)) between 2 and 80),
  constraint host_no_show_policies_thresholds_chk check (
    (late_cancel_cutoff_minutes is null or late_cancel_cutoff_minutes >= 0)
    and (max_no_shows_count is null or max_no_shows_count > 0)
    and (window_days is null or window_days > 0)
    and (restriction_duration_days is null or restriction_duration_days > 0)
  ),
  constraint host_no_show_policies_active_approved_chk check (
    not is_active or (approval_status = 'approved' and approved_at is not null)
  )
);

-- Prevents conflicting active scopes (e.g., an active 'both' alongside active 'classes').
create or replace function private.validate_no_show_policy_scope()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not new.is_active then
    return new;
  end if;

  if exists (
    select 1
    from public.host_no_show_policies p
    where p.host_id = new.host_id
      and p.is_active
      and (tg_op = 'INSERT' or p.id <> new.id)
      and (
        p.applies_to = new.applies_to
        or p.applies_to = 'both'::public.policy_applies_to
        or new.applies_to = 'both'::public.policy_applies_to
      )
  ) then
    raise exception 'An active no-show policy already covers % for this host.', new.applies_to
      using errcode = '23P01';
  end if;

  return new;
end;
$$;

create trigger host_no_show_policies_no_scope_overlap
  before insert or update on public.host_no_show_policies
  for each row execute function private.validate_no_show_policy_scope();

-- Issue 2 PO Gate: platform approval workflow & policy activation remain blocked until explicit PO approval.
create or replace function private.guard_unapproved_no_show_policy()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.is_active or new.approval_status in ('pending_review', 'approved') then
    raise exception 'No-show policy approval workflows and policy activation are disabled pending explicit product-owner approval.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger host_no_show_policies_po_gate
  before insert or update on public.host_no_show_policies
  for each row execute function private.guard_unapproved_no_show_policy();

create trigger host_no_show_policies_set_updated_at
  before update on public.host_no_show_policies
  for each row execute function private.set_updated_at();

create index host_no_show_policies_host_idx on public.host_no_show_policies (host_id, approval_status);
create index host_no_show_policies_operator_idx
  on public.host_no_show_policies (approved_by_operator_id)
  where approved_by_operator_id is not null;
create index host_no_show_policies_created_by_idx on public.host_no_show_policies (created_by);

-- 33. Host-Specific Participant Restrictions (Strictly Host-Tenant Scoped)
create table public.host_participant_restrictions (
  id                   bigint generated always as identity primary key,
  host_id              bigint not null references public.hosts (id) on delete cascade,
  user_id              uuid not null references public.profiles (id) on delete cascade,
  restriction_type     public.restriction_type not null,
  source_reason        public.restriction_source_reason not null,
  policy_id            bigint references public.host_no_show_policies (id) on delete set null,
  triggering_booking_id bigint references public.bookings (id) on delete set null,
  status               public.restriction_status not null default 'active',
  starts_at            timestamptz not null default now(),
  ends_at              timestamptz,
  participant_reason   text not null default '',
  internal_note        text not null default '',
  created_by_user_id   uuid references public.profiles (id) on delete set null,
  lifted_by_user_id    uuid references public.profiles (id) on delete set null,
  lifted_at            timestamptz,
  lift_reason          text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),

  constraint host_participant_restrictions_window_chk check (
    ends_at is null or ends_at > starts_at
  ),
  constraint host_participant_restrictions_lift_chk check (
    (status = 'lifted' and lifted_at is not null)
    or (status <> 'lifted' and lifted_at is null)
  ),
  constraint host_participant_restrictions_reasons_len_chk check (
    char_length(participant_reason) <= 400 and char_length(internal_note) <= 1000
  )
);

create trigger host_participant_restrictions_set_updated_at
  before update on public.host_participant_restrictions
  for each row execute function private.set_updated_at();

-- Issue 2 PO Gate: automated restrictions from no-show / late-cancel remain blocked until explicit PO approval.
create or replace function private.guard_automated_restrictions()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.source_reason in ('no_show_policy', 'late_cancellation') then
    raise exception 'Automated participant restrictions are disabled pending explicit product-owner approval.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger host_participant_restrictions_automated_po_gate
  before insert or update on public.host_participant_restrictions
  for each row execute function private.guard_automated_restrictions();

create index host_participant_restrictions_active_idx
  on public.host_participant_restrictions (host_id, user_id)
  where status = 'active';
create index host_participant_restrictions_user_idx
  on public.host_participant_restrictions (user_id, status);
create index host_participant_restrictions_policy_idx
  on public.host_participant_restrictions (policy_id)
  where policy_id is not null;
create index host_participant_restrictions_booking_idx
  on public.host_participant_restrictions (triggering_booking_id)
  where triggering_booking_id is not null;
create index host_participant_restrictions_created_by_idx
  on public.host_participant_restrictions (created_by_user_id)
  where created_by_user_id is not null;
create index host_participant_restrictions_lifted_by_idx
  on public.host_participant_restrictions (lifted_by_user_id)
  where lifted_by_user_id is not null;

-- 34. Recipient-Facing Notifications
create table public.notifications (
  id                bigint generated always as identity primary key,
  recipient_user_id uuid not null references public.profiles (id) on delete cascade,
  host_id           bigint references public.hosts (id) on delete cascade,
  category          public.notification_category not null,
  title             text not null,
  body              text not null,
  action_path       text,
  entity_type       text,
  entity_id         text,
  read_at           timestamptz,
  created_at        timestamptz not null default now(),

  constraint notifications_title_len_chk check (char_length(trim(title)) between 1 and 160),
  constraint notifications_body_len_chk check (char_length(trim(body)) between 1 and 2000)
);

create index notifications_recipient_recent_idx
  on public.notifications (recipient_user_id, created_at desc, id desc);
create index notifications_recipient_unread_idx
  on public.notifications (recipient_user_id, id)
  where read_at is null;
create index notifications_host_idx
  on public.notifications (host_id)
  where host_id is not null;

-- 35. Outbound Delivery Operational Log (Service/Worker only — never exposed to clients)
create table public.notification_deliveries (
  id                  bigint generated always as identity primary key,
  notification_id     bigint not null references public.notifications (id) on delete cascade,
  channel             public.notification_channel not null,
  destination_address text,
  delivery_status     public.delivery_status not null default 'pending',
  provider_message_id text,
  attempts            integer not null default 0,
  last_error          text,
  sent_at             timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  constraint notification_deliveries_attempts_chk check (attempts >= 0)
);

create trigger notification_deliveries_set_updated_at
  before update on public.notification_deliveries
  for each row execute function private.set_updated_at();

create index notification_deliveries_notification_idx
  on public.notification_deliveries (notification_id);
create index notification_deliveries_queue_idx
  on public.notification_deliveries (delivery_status, created_at)
  where delivery_status in ('pending', 'failed');

-- -----------------------------------------------------------------------------
-- 2. Private Authorization & Identity Helper Functions
-- -----------------------------------------------------------------------------

create or replace function private.effective_host_permissions(
  p_host_id bigint,
  p_user_id uuid
)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  with membership as (
    select m.id, m.role, m.status, m.is_payment_settings_holder
    from public.host_memberships m
    where m.host_id = p_host_id
      and m.user_id = p_user_id
      and m.status = 'active'
  ),
  base_perms as (
    select rd.permission_key
    from membership m
    join public.host_role_default_permissions rd on rd.role = m.role
    where not exists (
      select 1
      from public.host_membership_permission_overrides o
      where o.membership_id = m.id
        and o.permission_key = rd.permission_key
        and o.effect = 'revoke'
    )
    union
    select o.permission_key
    from membership m
    join public.host_membership_permission_overrides o on o.membership_id = m.id
    where m.role <> 'owner'
      and o.effect = 'grant'
    union
    select 'payments.settings'::text
    from membership m
    where m.is_payment_settings_holder
  )
  select coalesce(array_agg(permission_key order by permission_key), '{}'::text[])
  from base_perms;
$$;

-- Configured permissions regardless of suspension (matches permissions.ts configuredPermissions for Owner display).
create or replace function private.configured_host_permissions(
  p_host_id bigint,
  p_user_id uuid
)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  with membership as (
    select m.id, m.role, m.status, m.is_payment_settings_holder
    from public.host_memberships m
    where m.host_id = p_host_id
      and m.user_id = p_user_id
      and m.status in ('active', 'suspended')
  ),
  base_perms as (
    select rd.permission_key
    from membership m
    join public.host_role_default_permissions rd on rd.role = m.role
    where not exists (
      select 1
      from public.host_membership_permission_overrides o
      where o.membership_id = m.id
        and o.permission_key = rd.permission_key
        and o.effect = 'revoke'
    )
    union
    select o.permission_key
    from membership m
    join public.host_membership_permission_overrides o on o.membership_id = m.id
    where m.role <> 'owner'
      and o.effect = 'grant'
    union
    select 'payments.settings'::text
    from membership m
    where m.is_payment_settings_holder
  )
  select coalesce(array_agg(permission_key order by permission_key), '{}'::text[])
  from base_perms;
$$;

create or replace function private.has_host_permission(
  p_host_id        bigint,
  p_permission_key text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.host_memberships m
    where m.host_id = p_host_id
      and m.user_id = (select auth.uid())
      and m.status = 'active'
      and (
        (p_permission_key = 'payments.settings' and m.is_payment_settings_holder)
        or (
          p_permission_key <> 'payments.settings'
          and (
            exists (
              select 1
              from public.host_role_default_permissions rd
              where rd.role = m.role
                and rd.permission_key = p_permission_key
            )
            or (
              m.role <> 'owner'
              and exists (
                select 1
                from public.host_membership_permission_overrides o
                where o.membership_id = m.id
                  and o.permission_key = p_permission_key
                  and o.effect = 'grant'
              )
            )
          )
          and (
            m.role = 'owner'
            or not exists (
              select 1
              from public.host_membership_permission_overrides o
              where o.membership_id = m.id
                and o.permission_key = p_permission_key
                and o.effect = 'revoke'
            )
          )
        )
      )
  );
$$;

create or replace function private.is_host_owner(p_host_id bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.host_memberships m
    where m.host_id = p_host_id
      and m.user_id = (select auth.uid())
      and m.role = 'owner'
      and m.status = 'active'
  );
$$;

create or replace function private.is_platform_operator(
  p_roles public.platform_operator_role[] default null
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.platform_operators op
    where op.user_id = (select auth.uid())
      and op.is_active
      and (p_roles is null or op.role = any(p_roles))
  );
$$;

create or replace function private.current_user_verified_email()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select lower(u.email)
  from auth.users u
  where u.id = (select auth.uid())
    and u.email is not null
    and u.email_confirmed_at is not null;
$$;

create or replace function private.shares_host_with(p_other_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.host_memberships me
    join public.host_memberships them
      on them.host_id = me.host_id
    where me.user_id = (select auth.uid())
      and me.status = 'active'
      and them.user_id = p_other_user_id
      and them.status in ('active', 'suspended')
      and private.has_host_permission(me.host_id, 'team.view')
  );
$$;

revoke execute on all functions in schema private from public, anon;

grant execute on function private.effective_host_permissions(bigint, uuid) to authenticated, service_role;
grant execute on function private.configured_host_permissions(bigint, uuid) to authenticated, service_role;
grant execute on function private.has_host_permission(bigint, text) to authenticated, service_role;
grant execute on function private.is_host_owner(bigint) to authenticated, service_role;
grant execute on function private.is_platform_operator(public.platform_operator_role[]) to authenticated, service_role;
grant execute on function private.current_user_verified_email() to authenticated, service_role;
grant execute on function private.shares_host_with(uuid) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. Row-Level Security & Least-Privilege Grants (2026 PostgREST Model)
-- -----------------------------------------------------------------------------
-- Rule: TO anon policies NEVER call private.* functions (only pure public row predicates).

revoke all on all tables in schema public from public, anon, authenticated;

-- 3.1 profiles
alter table public.profiles enable row level security;
grant select, update (full_name, avatar_storage_path, default_city) on public.profiles to authenticated;
grant all on public.profiles to service_role;

create policy profiles_select_self_teammate_or_op
  on public.profiles for select
  to authenticated
  using (
    id = (select auth.uid())
    or (select private.shares_host_with(id))
    or (select private.is_platform_operator(null))
  );

create policy profiles_update_self
  on public.profiles for update
  to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- 3.2 platform_operators (zero anon access; users can check only own operator status)
alter table public.platform_operators enable row level security;
grant select on public.platform_operators to authenticated;
grant all on public.platform_operators to service_role;

create policy platform_operators_select_self
  on public.platform_operators for select
  to authenticated
  using (user_id = (select auth.uid()));

-- 3.3 categories
alter table public.categories enable row level security;
grant select on public.categories to anon, authenticated;
grant all on public.categories to service_role;

create policy categories_select_active_anon
  on public.categories for select
  to anon
  using (is_active);

create policy categories_select_active_or_op_auth
  on public.categories for select
  to authenticated
  using (is_active or (select private.is_platform_operator(null)));

-- 3.4 hosts (anon never sees created_by)
alter table public.hosts enable row level security;
grant select (
  id, public_id, handle, name, host_type, activity_focus, color,
  logo_storage_path, cover_storage_path, description, city, suburb,
  street_address, timezone, website, instagram, public_email, status,
  created_at, updated_at
) on public.hosts to anon, authenticated;
grant all on public.hosts to service_role;

create policy hosts_select_active_anon
  on public.hosts for select
  to anon
  using (status = 'active');

create policy hosts_select_active_or_member_auth
  on public.hosts for select
  to authenticated
  using (
    status = 'active'
    or (select private.has_host_permission(id, 'workspace.view'))
    or (select private.is_platform_operator(null))
  );

-- 3.5 host_follows
alter table public.host_follows enable row level security;
grant select on public.host_follows to authenticated;
grant all on public.host_follows to service_role;

create policy host_follows_select_self
  on public.host_follows for select
  to authenticated
  using (user_id = (select auth.uid()));

-- 3.6 permissions & host_role_default_permissions
alter table public.permissions enable row level security;
alter table public.host_role_default_permissions enable row level security;
grant select on public.permissions, public.host_role_default_permissions to authenticated;
grant all on public.permissions, public.host_role_default_permissions to service_role;

create policy permissions_select_auth on public.permissions for select to authenticated using (true);
create policy role_defaults_select_auth on public.host_role_default_permissions for select to authenticated using (true);

-- 3.7 host_memberships & permission overrides
alter table public.host_memberships enable row level security;
grant select (
  id, host_id, user_id, role, status, is_payment_settings_holder,
  invited_by, joined_at, updated_at, removed_at
) on public.host_memberships to authenticated;
grant all on public.host_memberships to service_role;

create policy host_memberships_select_self_or_team
  on public.host_memberships for select
  to authenticated
  using (
    (user_id = (select auth.uid()) and status in ('active', 'suspended'))
    or (
      status in ('active', 'suspended')
      and (select private.has_host_permission(host_id, 'team.view'))
    )
    or (select private.is_platform_operator(array['super_admin', 'ops']::public.platform_operator_role[]))
  );

alter table public.host_membership_permission_overrides enable row level security;
grant select on public.host_membership_permission_overrides to authenticated;
grant all on public.host_membership_permission_overrides to service_role;

create policy perm_overrides_select_self_or_owner
  on public.host_membership_permission_overrides for select
  to authenticated
  using (
    exists (
      select 1
      from public.host_memberships m
      where m.id = host_membership_permission_overrides.membership_id
        and (
          m.user_id = (select auth.uid())
          or (select private.has_host_permission(m.host_id, 'team.permissions'))
        )
    )
  );

-- 3.8 host_invitations (token_hash never granted for SELECT)
alter table public.host_invitations enable row level security;
grant select (
  id, host_id, email, role, status, invited_by,
  created_at, expires_at, responded_at, responded_by
) on public.host_invitations to authenticated;
grant all on public.host_invitations to service_role;

create policy host_invitations_select_host_or_invitee
  on public.host_invitations for select
  to authenticated
  using (
    (select private.has_host_permission(host_id, 'team.invite'))
    or (
      status = 'pending'
      and expires_at > now()
      and lower(email) = (select private.current_user_verified_email())
    )
  );

-- 3.9 host_audit_logs
alter table public.host_audit_logs enable row level security;
grant select on public.host_audit_logs to authenticated;
grant all on public.host_audit_logs to service_role;

create policy host_audit_logs_select_authorized
  on public.host_audit_logs for select
  to authenticated
  using (
    (select private.has_host_permission(host_id, 'team.manage'))
    or (select private.is_platform_operator(array['super_admin', 'ops', 'finance']::public.platform_operator_role[]))
  );

-- 3.10 host_payment_accounts (strictly isolated to singleton payments.settings holder + super_admin)
alter table public.host_payment_accounts enable row level security;
grant select on public.host_payment_accounts to authenticated;
grant all on public.host_payment_accounts to service_role;

create policy host_payment_accounts_select_holder_or_op
  on public.host_payment_accounts for select
  to authenticated
  using (
    (select private.has_host_permission(host_id, 'payments.settings'))
    or (select private.is_platform_operator(array['super_admin']::public.platform_operator_role[]))
  );

-- 3.11 events & event_ticket_types
alter table public.events enable row level security;
grant select (
  id, public_id, host_id, category_id, title, description, image_storage_path,
  starts_at, ends_at, timezone, city, suburb, venue_name, street_address,
  organizer_name, overall_capacity, total_allocated, accepts_stripe,
  accepts_manual_payment, attendance_tracking_mode, status,
  cancellation_reason, cancelled_at, created_at, updated_at
) on public.events to anon, authenticated;
grant all on public.events to service_role;

create policy events_select_published_anon
  on public.events for select
  to anon
  using (
    status = 'published'
    and exists (select 1 from public.hosts h where h.id = events.host_id and h.status = 'active')
  );

create policy events_select_published_or_workspace_auth
  on public.events for select
  to authenticated
  using (
    (
      status = 'published'
      and exists (select 1 from public.hosts h where h.id = events.host_id and h.status = 'active')
    )
    or (select private.has_host_permission(host_id, 'workspace.view'))
    or (select private.is_platform_operator(null))
  );

alter table public.event_ticket_types enable row level security;
grant select on public.event_ticket_types to anon, authenticated;
grant all on public.event_ticket_types to service_role;

create policy event_tickets_select_published_anon
  on public.event_ticket_types for select
  to anon
  using (
    is_active
    and exists (
      select 1
      from public.events e
      join public.hosts h on h.id = e.host_id
      where e.id = event_ticket_types.event_id
        and e.status = 'published'
        and h.status = 'active'
    )
  );

create policy event_tickets_select_published_or_workspace_auth
  on public.event_ticket_types for select
  to authenticated
  using (
    exists (
      select 1
      from public.events e
      join public.hosts h on h.id = e.host_id
      where e.id = event_ticket_types.event_id
        and (
          (event_ticket_types.is_active and e.status = 'published' and h.status = 'active')
          or (select private.has_host_permission(e.host_id, 'workspace.view'))
          or (select private.is_platform_operator(null))
        )
    )
  );

-- 3.12 external_event_listings (anon never sees submitter/reviewer IDs)
alter table public.external_event_listings enable row level security;
grant select (
  id, public_id, host_id, category_id, title, description, organizer_name,
  external_url, image_storage_path, starts_at, ends_at, timezone, city,
  suburb, venue_name, is_free, price_summary, moderation_status, created_at
) on public.external_event_listings to anon, authenticated;
grant all on public.external_event_listings to service_role;

create policy external_listings_select_approved_anon
  on public.external_event_listings for select
  to anon
  using (moderation_status = 'approved');

create policy external_listings_select_approved_or_owner_auth
  on public.external_event_listings for select
  to authenticated
  using (
    moderation_status = 'approved'
    or submitted_by_user_id = (select auth.uid())
    or (select private.is_platform_operator(null))
  );

-- 3.13 class_series, class_recurrence_slots, class_sessions
alter table public.class_series enable row level security;
grant select (
  id, public_id, host_id, category_id, title, description, image_storage_path,
  timezone, default_duration_minutes, default_capacity, default_location,
  default_leader, city, suburb, is_recurring, recurrence_frequency,
  recurrence_interval, series_starts_on, series_ends_on, drop_in_price_cents,
  currency, accepts_class_pass, credits_required, accepts_stripe,
  accepts_manual_payment, attendance_tracking_mode,
  late_cancel_cutoff_minutes, late_cancel_forfeits_credit, cancellation_policy_summary,
  status, created_at, updated_at
) on public.class_series to anon, authenticated;
grant all on public.class_series to service_role;

create policy class_series_select_active_anon
  on public.class_series for select
  to anon
  using (
    status = 'active'
    and exists (select 1 from public.hosts h where h.id = class_series.host_id and h.status = 'active')
  );

create policy class_series_select_active_or_workspace_auth
  on public.class_series for select
  to authenticated
  using (
    (
      status = 'active'
      and exists (select 1 from public.hosts h where h.id = class_series.host_id and h.status = 'active')
    )
    or (select private.has_host_permission(host_id, 'workspace.view'))
    or (select private.is_platform_operator(null))
  );

alter table public.class_recurrence_slots enable row level security;
grant select on public.class_recurrence_slots to anon, authenticated;
grant all on public.class_recurrence_slots to service_role;

create policy class_slots_select_active_anon
  on public.class_recurrence_slots for select
  to anon
  using (
    is_active
    and exists (
      select 1
      from public.class_series s
      join public.hosts h on h.id = s.host_id
      where s.id = class_recurrence_slots.class_series_id
        and s.status = 'active'
        and h.status = 'active'
    )
  );

create policy class_slots_select_active_or_workspace_auth
  on public.class_recurrence_slots for select
  to authenticated
  using (
    exists (
      select 1
      from public.class_series s
      join public.hosts h on h.id = s.host_id
      where s.id = class_recurrence_slots.class_series_id
        and (
          (class_recurrence_slots.is_active and s.status = 'active' and h.status = 'active')
          or (select private.has_host_permission(s.host_id, 'workspace.view'))
        )
    )
  );

alter table public.class_sessions enable row level security;
grant select (
  id, public_id, class_series_id, host_id, recurrence_slot_id, starts_at,
  duration_minutes, ends_at, effective_capacity, spots_allocated,
  location_override, leader_override, drop_in_price_override_cents, status,
  cancellation_reason, cancelled_at, created_at, updated_at
) on public.class_sessions to anon, authenticated;
grant all on public.class_sessions to service_role;

create policy class_sessions_select_upcoming_anon
  on public.class_sessions for select
  to anon
  using (
    ends_at > now()
    and exists (
      select 1
      from public.class_series s
      join public.hosts h on h.id = s.host_id
      where s.id = class_sessions.class_series_id
        and s.status = 'active'
        and h.status = 'active'
    )
  );

create policy class_sessions_select_upcoming_or_workspace_auth
  on public.class_sessions for select
  to authenticated
  using (
    (
      ends_at > now()
      and exists (
        select 1
        from public.class_series s
        join public.hosts h on h.id = s.host_id
        where s.id = class_sessions.class_series_id
          and s.status = 'active'
          and h.status = 'active'
      )
    )
    or (select private.has_host_permission(host_id, 'workspace.view'))
    or (select private.is_platform_operator(null))
  );

-- 3.14 class_pass_products & class_pass_eligible_series
alter table public.class_pass_products enable row level security;
grant select (
  id, public_id, host_id, title, description, credits_total, price_cents,
  currency, validity_days, applies_to_all_series, allow_refunds,
  allow_partial_use_refund, refund_policy_summary, cancellation_policy_summary,
  is_active, created_at, updated_at
) on public.class_pass_products to anon, authenticated;
grant all on public.class_pass_products to service_role;

create policy pass_products_select_active_anon
  on public.class_pass_products for select
  to anon
  using (
    is_active
    and exists (select 1 from public.hosts h where h.id = class_pass_products.host_id and h.status = 'active')
  );

create policy pass_products_select_active_or_workspace_auth
  on public.class_pass_products for select
  to authenticated
  using (
    (
      is_active
      and exists (select 1 from public.hosts h where h.id = class_pass_products.host_id and h.status = 'active')
    )
    or (select private.has_host_permission(host_id, 'workspace.view'))
    or (select private.is_platform_operator(null))
  );

alter table public.class_pass_eligible_series enable row level security;
grant select on public.class_pass_eligible_series to anon, authenticated;
grant all on public.class_pass_eligible_series to service_role;

create policy pass_eligible_series_select_anon
  on public.class_pass_eligible_series for select
  to anon
  using (
    exists (
      select 1
      from public.class_pass_products p
      join public.hosts h on h.id = p.host_id
      where p.id = class_pass_eligible_series.pass_product_id
        and p.is_active
        and h.status = 'active'
    )
  );

create policy pass_eligible_series_select_auth
  on public.class_pass_eligible_series for select
  to authenticated
  using (
    exists (
      select 1
      from public.class_pass_products p
      join public.hosts h on h.id = p.host_id
      where p.id = class_pass_eligible_series.pass_product_id
        and p.is_active
        and h.status = 'active'
    )
    or (select private.has_host_permission(host_id, 'workspace.view'))
  );

-- 3.15 participant_class_passes & class_credit_ledger_entries
alter table public.participant_class_passes enable row level security;
alter table public.class_credit_ledger_entries enable row level security;
grant select on public.participant_class_passes, public.class_credit_ledger_entries to authenticated;
grant all on public.participant_class_passes, public.class_credit_ledger_entries to service_role;

create policy participant_passes_select_owner_or_host
  on public.participant_class_passes for select
  to authenticated
  using (
    user_id = (select auth.uid())
    or (select private.has_host_permission(host_id, 'passes.manage'))
    or (select private.has_host_permission(host_id, 'bookings.view'))
    or (select private.is_platform_operator(array['super_admin', 'ops', 'finance']::public.platform_operator_role[]))
  );

create policy credit_ledger_select_owner_or_host
  on public.class_credit_ledger_entries for select
  to authenticated
  using (
    user_id = (select auth.uid())
    or (select private.has_host_permission(host_id, 'passes.manage'))
    or (select private.has_host_permission(host_id, 'finance.view'))
    or (select private.is_platform_operator(array['super_admin', 'ops', 'finance']::public.platform_operator_role[]))
  );

-- 3.16 event_platform_fee_rules & discount_codes & discount_redemptions
alter table public.event_platform_fee_rules enable row level security;
grant select on public.event_platform_fee_rules to authenticated;
grant all on public.event_platform_fee_rules to service_role;

create policy fee_rules_select_auth
  on public.event_platform_fee_rules for select
  to authenticated
  using (
    is_active
    or (select private.is_platform_operator(array['super_admin', 'finance']::public.platform_operator_role[]))
  );

alter table public.discount_codes enable row level security;
grant select on public.discount_codes to authenticated;
grant all on public.discount_codes to service_role;

create policy discount_codes_select_host_or_op
  on public.discount_codes for select
  to authenticated
  using (
    (funding_source = 'host' and (select private.has_host_permission(owner_host_id, 'discounts.manage')))
    or (select private.is_platform_operator(null))
  );

alter table public.discount_redemptions enable row level security;
grant select on public.discount_redemptions to authenticated;
grant all on public.discount_redemptions to service_role;

create policy discount_redemptions_select_owner_host_or_op
  on public.discount_redemptions for select
  to authenticated
  using (
    user_id = (select auth.uid())
    or (
      booking_id is not null and exists (
        select 1 from public.bookings b
        where b.id = discount_redemptions.booking_id
          and (
            (select private.has_host_permission(b.host_id, 'finance.view'))
            or (select private.has_host_permission(b.host_id, 'discounts.manage'))
          )
      )
    )
    or (
      class_pass_id is not null and exists (
        select 1 from public.participant_class_passes pcp
        where pcp.id = discount_redemptions.class_pass_id
          and (
            (select private.has_host_permission(pcp.host_id, 'finance.view'))
            or (select private.has_host_permission(pcp.host_id, 'discounts.manage'))
          )
      )
    )
    or (select private.is_platform_operator(array['super_admin', 'finance']::public.platform_operator_role[]))
  );

-- 3.17 bookings, booking_items, payments, refunds, offline_platform_fee_records, stripe_webhook_events
alter table public.bookings enable row level security;
alter table public.booking_items enable row level security;
grant select on public.bookings, public.booking_items to authenticated;
grant all on public.bookings, public.booking_items to service_role;

create policy bookings_select_user_or_host
  on public.bookings for select
  to authenticated
  using (
    user_id = (select auth.uid())
    or (select private.has_host_permission(host_id, 'bookings.view'))
    or (select private.is_platform_operator(array['super_admin', 'ops', 'finance']::public.platform_operator_role[]))
  );

create policy booking_items_select_user_or_host
  on public.booking_items for select
  to authenticated
  using (
    exists (
      select 1 from public.bookings b
      where b.id = booking_items.booking_id
        and (
          b.user_id = (select auth.uid())
          or (select private.has_host_permission(b.host_id, 'bookings.view'))
          or (select private.is_platform_operator(array['super_admin', 'ops', 'finance']::public.platform_operator_role[]))
        )
    )
  );

alter table public.payments enable row level security;
alter table public.refunds enable row level security;
grant select on public.payments, public.refunds to authenticated;
grant all on public.payments, public.refunds to service_role;

create policy payments_select_payer_or_host_finance
  on public.payments for select
  to authenticated
  using (
    user_id = (select auth.uid())
    or (select private.has_host_permission(host_id, 'finance.view'))
    or (select private.has_host_permission(host_id, 'payments.manual_confirm'))
    or (select private.has_host_permission(host_id, 'refunds.manage'))
    or (select private.is_platform_operator(array['super_admin', 'finance']::public.platform_operator_role[]))
  );

create policy refunds_select_payer_or_host_finance
  on public.refunds for select
  to authenticated
  using (
    exists (
      select 1 from public.payments p
      where p.id = refunds.payment_id and p.user_id = (select auth.uid())
    )
    or (select private.has_host_permission(host_id, 'finance.view'))
    or (select private.has_host_permission(host_id, 'refunds.manage'))
    or (select private.is_platform_operator(array['super_admin', 'finance']::public.platform_operator_role[]))
  );

alter table public.offline_platform_fee_records enable row level security;
grant select on public.offline_platform_fee_records to authenticated;
grant all on public.offline_platform_fee_records to service_role;

create policy offline_fees_select_host_finance_or_op
  on public.offline_platform_fee_records for select
  to authenticated
  using (
    (select private.has_host_permission(host_id, 'finance.view'))
    or (select private.is_platform_operator(array['super_admin', 'finance']::public.platform_operator_role[]))
  );

-- Stripe webhook inbox is backend/service_role strictly.
alter table public.stripe_webhook_events enable row level security;
grant all on public.stripe_webhook_events to service_role;

-- 3.18 host_no_show_policies, host_participant_restrictions, notifications, notification_deliveries
alter table public.host_no_show_policies enable row level security;
grant select on public.host_no_show_policies to authenticated;
grant all on public.host_no_show_policies to service_role;

create policy no_show_policies_select_host_or_op
  on public.host_no_show_policies for select
  to authenticated
  using (
    (select private.has_host_permission(host_id, 'policies.manage'))
    or (select private.has_host_permission(host_id, 'bookings.view'))
    or (select private.is_platform_operator(null))
  );

-- internal_note intentionally omitted from column-level SELECT for client table access.
alter table public.host_participant_restrictions enable row level security;
grant select (
  id, host_id, user_id, restriction_type, source_reason, policy_id,
  triggering_booking_id, status, starts_at, ends_at, participant_reason,
  lifted_at, created_at
) on public.host_participant_restrictions to authenticated;
grant all on public.host_participant_restrictions to service_role;

create policy restrictions_select_subject_or_host
  on public.host_participant_restrictions for select
  to authenticated
  using (
    user_id = (select auth.uid())
    or (select private.has_host_permission(host_id, 'restrictions.manage'))
    or (select private.has_host_permission(host_id, 'bookings.view'))
    or (select private.is_platform_operator(array['super_admin', 'ops']::public.platform_operator_role[]))
  );

alter table public.notifications enable row level security;
grant select, update (read_at) on public.notifications to authenticated;
grant all on public.notifications to service_role;

create policy notifications_select_recipient
  on public.notifications for select
  to authenticated
  using (recipient_user_id = (select auth.uid()));

create policy notifications_update_read_recipient
  on public.notifications for update
  to authenticated
  using (recipient_user_id = (select auth.uid()))
  with check (recipient_user_id = (select auth.uid()));

-- Delivery PII/errors stay strictly backend/service_role.
alter table public.notification_deliveries enable row level security;
grant all on public.notification_deliveries to service_role;

-- -----------------------------------------------------------------------------
-- 4. Security-Invoker Discovery Views (Compatible with Public & Explore UI)
-- -----------------------------------------------------------------------------

create or replace view public.public_hosts
with (security_invoker = true) as
select
  h.id,
  h.public_id,
  h.handle,
  h.name,
  h.host_type,
  h.activity_focus,
  h.color,
  h.logo_storage_path,
  h.cover_storage_path,
  h.description,
  h.city,
  h.suburb,
  h.street_address,
  h.timezone,
  h.website,
  h.instagram,
  h.public_email,
  h.created_at,
  h.updated_at
from public.hosts h
where h.status = 'active';

create or replace view public.public_events
with (security_invoker = true) as
select
  e.id,
  e.public_id,
  e.host_id,
  e.category_id,
  e.title,
  e.description,
  e.image_storage_path,
  e.starts_at,
  e.ends_at,
  e.timezone,
  e.city,
  e.suburb,
  e.venue_name,
  e.organizer_name,
  e.overall_capacity,
  e.total_allocated,
  e.accepts_stripe,
  e.accepts_manual_payment,
  e.status,
  e.created_at
from public.events e
where e.status = 'published'
  and e.ends_at > now();

create or replace view public.public_class_sessions
with (security_invoker = true) as
select
  cs.id,
  cs.public_id,
  cs.class_series_id,
  cs.host_id,
  s.category_id,
  s.title,
  s.description,
  s.image_storage_path,
  s.timezone,
  cs.starts_at,
  cs.duration_minutes,
  cs.ends_at,
  cs.effective_capacity as capacity,
  cs.spots_allocated,
  coalesce(cs.location_override, s.default_location) as location,
  coalesce(cs.leader_override, s.default_leader) as leader,
  s.city,
  s.suburb,
  coalesce(cs.drop_in_price_override_cents, s.drop_in_price_cents) as price_cents,
  s.currency,
  s.accepts_class_pass,
  s.credits_required,
  s.accepts_stripe,
  s.accepts_manual_payment,
  cs.status,
  cs.created_at
from public.class_sessions cs
join public.class_series s on s.id = cs.class_series_id
where s.status = 'active'
  and cs.ends_at > now();

create or replace view public.public_external_event_listings
with (security_invoker = true) as
select
  x.public_id,
  x.category_id,
  x.title,
  x.description,
  x.organizer_name,
  x.external_url,
  x.image_storage_path,
  x.starts_at,
  x.ends_at,
  x.timezone,
  x.city,
  x.suburb,
  x.venue_name,
  x.is_free,
  x.price_summary,
  x.created_at
from public.external_event_listings x
where x.moderation_status = 'approved'
  and x.ends_at > now();

-- Unified Explore / Landing feed projection joining Hosts & Categories.
create or replace view public.public_discovery_feed
with (security_invoker = true) as
select
  'event'::text as item_kind,
  pe.public_id,
  h.handle as host_handle,
  h.name as host_name,
  h.color as host_color,
  h.logo_storage_path as host_logo_path,
  h.cover_storage_path as host_cover_path,
  c.slug as category_slug,
  c.name as category_name,
  pe.title,
  pe.starts_at,
  pe.ends_at,
  pe.timezone,
  coalesce(nullif(pe.city, ''), h.city) as city,
  coalesce(nullif(pe.suburb, ''), h.suburb) as suburb,
  pe.venue_name as location,
  pe.organizer_name as leader,
  coalesce(pe.image_storage_path, h.cover_storage_path) as image_path,
  pe.overall_capacity as capacity,
  pe.total_allocated as spots_taken,
  pe.status::text as status,
  null::text as external_url
from public.public_events pe
join public.public_hosts h on h.id = pe.host_id
join public.categories c on c.id = pe.category_id
union all
select
  'class'::text as item_kind,
  pcs.public_id,
  h.handle as host_handle,
  h.name as host_name,
  h.color as host_color,
  h.logo_storage_path as host_logo_path,
  h.cover_storage_path as host_cover_path,
  c.slug as category_slug,
  c.name as category_name,
  pcs.title,
  pcs.starts_at,
  pcs.ends_at,
  pcs.timezone,
  coalesce(nullif(pcs.city, ''), h.city) as city,
  coalesce(nullif(pcs.suburb, ''), h.suburb) as suburb,
  pcs.location,
  pcs.leader,
  coalesce(pcs.image_storage_path, h.cover_storage_path) as image_path,
  pcs.capacity,
  pcs.spots_allocated as spots_taken,
  pcs.status::text as status,
  null::text as external_url
from public.public_class_sessions pcs
join public.public_hosts h on h.id = pcs.host_id
join public.categories c on c.id = pcs.category_id
union all
select
  'external'::text as item_kind,
  px.public_id,
  null::text as host_handle,
  px.organizer_name as host_name,
  null::public.host_color as host_color,
  null::text as host_logo_path,
  null::text as host_cover_path,
  c.slug as category_slug,
  c.name as category_name,
  px.title,
  px.starts_at,
  px.ends_at,
  px.timezone,
  px.city,
  px.suburb,
  px.venue_name as location,
  px.organizer_name as leader,
  px.image_storage_path as image_path,
  null::integer as capacity,
  null::integer as spots_taken,
  'approved'::text as status,
  px.external_url
from public.public_external_event_listings px
join public.categories c on c.id = px.category_id;

grant select on
  public.public_hosts,
  public.public_events,
  public.public_class_sessions,
  public.public_external_event_listings,
  public.public_discovery_feed
to anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. Transactional RPCs (Lock-Ordered, Audited, Concurrency & Idempotency Safe)
-- -----------------------------------------------------------------------------

-- 5.1 Host Creation, Follow, Profile & Settings
create or replace function public.create_host(
  p_name           text,
  p_handle         text,
  p_host_type      public.host_type,
  p_activity_focus public.activity_focus,
  p_city           text default '',
  p_suburb         text default '',
  p_timezone       text default 'UTC'
)
returns public.public_hosts
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_host    public.hosts;
begin
  if v_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  insert into public.hosts (
    handle, name, host_type, activity_focus, city, suburb, timezone, created_by
  )
  values (
    lower(trim(p_handle)),
    trim(p_name),
    p_host_type,
    p_activity_focus,
    trim(coalesce(p_city, '')),
    trim(coalesce(p_suburb, '')),
    coalesce(nullif(trim(p_timezone), ''), 'UTC'),
    v_user_id
  )
  returning * into v_host;

  insert into public.host_memberships (
    host_id, user_id, role, status, is_payment_settings_holder
  )
  values (v_host.id, v_user_id, 'owner', 'active', true);

  insert into public.host_audit_logs (
    host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary
  )
  values (
    v_host.id, 'user', v_user_id, 'host.created', 'host', v_host.public_id::text, v_host.name
  );

  return (select ph from public.public_hosts ph where ph.id = v_host.id);
end;
$$;

create or replace function public.get_host_workspace(p_handle text)
returns table (
  host        public.public_hosts,
  membership_id bigint,
  role        public.host_role,
  status      public.membership_status,
  permissions text[]
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_host    public.hosts;
  v_mem     public.host_memberships;
begin
  if v_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  select * into v_host
  from public.hosts h
  where h.handle = lower(trim(p_handle));

  if not found then
    raise exception 'You do not have access to this host.' using errcode = '42501';
  end if;

  select * into v_mem
  from public.host_memberships m
  where m.host_id = v_host.id
    and m.user_id = v_user_id
    and m.status = 'active';

  if not found then
    raise exception 'You do not have access to this host.' using errcode = '42501';
  end if;

  return query
  select
    (select ph from public.public_hosts ph where ph.id = v_host.id),
    v_mem.id,
    v_mem.role,
    v_mem.status,
    private.effective_host_permissions(v_host.id, v_user_id);
end;
$$;

create or replace function public.follow_host(p_handle text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_host_id bigint;
begin
  if v_user_id is null then
    raise exception 'Please sign in to follow hosts.' using errcode = '42501';
  end if;

  select id into v_host_id
  from public.hosts
  where handle = lower(trim(p_handle)) and status = 'active';

  if not found then
    raise exception 'Host not found.' using errcode = 'P0002';
  end if;

  insert into public.host_follows (host_id, user_id)
  values (v_host_id, v_user_id)
  on conflict (host_id, user_id) do nothing;
end;
$$;

create or replace function public.unfollow_host(p_handle text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_host_id bigint;
begin
  if v_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  select id into v_host_id from public.hosts where handle = lower(trim(p_handle));
  if v_host_id is not null then
    delete from public.host_follows
    where host_id = v_host_id and user_id = v_user_id;
  end if;
end;
$$;

-- 5.2 Decision F-2 Team Roster, Relational Permission Overrides & Payment Holder Transfer
create or replace function public.get_host_members(p_host_id bigint)
returns table (
  membership_id              bigint,
  full_name                  text,
  email                      text,
  avatar_storage_path        text,
  role                       public.host_role,
  status                     public.membership_status,
  is_payment_settings_holder boolean,
  permissions                text[],
  joined_at                  timestamptz,
  is_you                     boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id   uuid := (select auth.uid());
  v_is_owner  boolean;
  v_can_perms boolean;
begin
  if v_user_id is null or not private.has_host_permission(p_host_id, 'team.view') then
    raise exception 'Permission denied.' using errcode = '42501';
  end if;

  v_is_owner  := private.is_host_owner(p_host_id);
  v_can_perms := private.has_host_permission(p_host_id, 'team.permissions');

  return query
  select
    m.id as membership_id,
    p.full_name,
    case when v_is_owner or m.user_id = v_user_id then u.email::text else null end as email,
    p.avatar_storage_path,
    m.role,
    m.status,
    m.is_payment_settings_holder,
    case
      when v_can_perms or m.user_id = v_user_id
        then private.configured_host_permissions(p_host_id, m.user_id)
      else null::text[]
    end as permissions,
    m.joined_at,
    (m.user_id = v_user_id) as is_you
  from public.host_memberships m
  join public.profiles p on p.id = m.user_id
  join auth.users u on u.id = m.user_id
  where m.host_id = p_host_id
    and m.status in ('active', 'suspended')
  order by
    case m.role when 'owner' then 0 when 'admin' then 1 when 'manager' then 2 else 3 end,
    p.full_name;
end;
$$;

create or replace function public.change_member_access(
  p_host_id           bigint,
  p_membership_id     bigint,
  p_role              public.invitable_role default null,
  p_wanted_grantables text[] default null
)
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id     uuid := (select auth.uid());
  v_target      public.host_memberships;
  v_next_role   public.host_role;
  v_target_name text;
  v_bad_key     text;
  v_before      text[];
  v_after       text[];
  v_wanted      text[];
begin
  if v_user_id is null or not private.has_host_permission(p_host_id, 'team.permissions') then
    raise exception 'Permission denied.' using errcode = '42501';
  end if;

  perform 1 from public.hosts where id = p_host_id for update;

  select * into v_target
  from public.host_memberships
  where id = p_membership_id and host_id = p_host_id and status <> 'removed'
  for update;

  if not found then
    raise exception 'Team member not found.' using errcode = 'P0002';
  end if;

  if v_target.user_id = v_user_id or v_target.role = 'owner' then
    raise exception 'Cannot modify own or Owner access.' using errcode = '42501';
  end if;

  select full_name into v_target_name from public.profiles where id = v_target.user_id;
  v_next_role := coalesce(p_role::text::public.host_role, v_target.role);
  v_before := private.configured_host_permissions(p_host_id, v_target.user_id);

  if p_wanted_grantables is not null then
    select k into v_bad_key
    from unnest(p_wanted_grantables) as k
    where not exists (
      select 1 from public.permissions perm where perm.key = k and perm.is_grantable
    )
    limit 1;

    if v_bad_key is not null then
      raise exception 'Permission % cannot be granted to team members.', v_bad_key using errcode = '22023';
    end if;

    v_wanted := coalesce(
      (
        select array_agg(distinct k order by k)
        from unnest(p_wanted_grantables) as k
      ),
      '{}'::text[]
    );
  elsif p_role is not null and v_next_role <> v_target.role then
    -- Carry member's effective grantables across role change, re-based onto new role defaults.
    select coalesce(array_agg(perm_key order by perm_key), '{}'::text[]) into v_wanted
    from unnest(v_before) as perm_key
    where exists (
      select 1 from public.permissions perm where perm.key = perm_key and perm.is_grantable
    );
  end if;

  if v_wanted is not null then
    -- Rebuild relational overrides cleanly as minimal deltas from v_next_role defaults.
    delete from public.host_membership_permission_overrides
    where membership_id = v_target.id;

    insert into public.host_membership_permission_overrides (membership_id, permission_key, effect, updated_by)
    select v_target.id, k, 'grant'::public.permission_override_effect, v_user_id
    from unnest(v_wanted) as k
    where not exists (
      select 1 from public.host_role_default_permissions rd
      where rd.role = v_next_role and rd.permission_key = k
    );

    insert into public.host_membership_permission_overrides (membership_id, permission_key, effect, updated_by)
    select v_target.id, rd.permission_key, 'revoke'::public.permission_override_effect, v_user_id
    from public.host_role_default_permissions rd
    join public.permissions perm on perm.key = rd.permission_key
    where rd.role = v_next_role
      and perm.is_grantable
      and not (rd.permission_key = any(v_wanted));
  end if;

  if p_role is not null and v_next_role <> v_target.role then
    update public.host_memberships set role = v_next_role where id = v_target.id;
    insert into public.host_audit_logs (
      host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary, metadata
    )
    values (
      p_host_id, 'user', v_user_id, 'member.role_changed', 'host_membership',
      v_target.id::text, coalesce(v_target_name, 'Member') || ' role changed to ' || v_next_role::text,
      jsonb_build_object('role', v_next_role::text)
    );
  end if;

  if p_wanted_grantables is not null then
    v_after := private.configured_host_permissions(p_host_id, v_target.user_id);
    if v_after <> v_before then
      insert into public.host_audit_logs (
        host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary, metadata
      )
      values (
        p_host_id, 'user', v_user_id, 'member.permissions_changed', 'host_membership',
        v_target.id::text, coalesce(v_target_name, 'Member') || ' permissions updated',
        jsonb_build_object('permissions', to_jsonb(v_wanted))
      );
    end if;
  end if;

  return private.configured_host_permissions(p_host_id, v_target.user_id);
end;
$$;

create or replace function public.set_payment_settings_holder(
  p_host_id       bigint,
  p_membership_id bigint
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id   uuid := (select auth.uid());
  v_prev_id   bigint;
  v_prev_uid  uuid;
  v_next      public.host_memberships;
  v_next_name text;
begin
  if v_user_id is null or not private.has_host_permission(p_host_id, 'team.permissions') then
    raise exception 'Permission denied.' using errcode = '42501';
  end if;

  -- Global lock order: hosts -> host_memberships (eliminates AB-BA deadlocks with set_member_status).
  perform 1 from public.hosts where id = p_host_id for update;

  select * into v_next
  from public.host_memberships
  where id = p_membership_id and host_id = p_host_id and status <> 'removed'
  for update;

  if not found then
    raise exception 'Team member not found.' using errcode = 'P0002';
  end if;
  if v_next.status <> 'active' then
    raise exception 'Reactivate this member before assigning Stripe settings access.' using errcode = '23514';
  end if;
  if v_next.is_payment_settings_holder then
    return;
  end if;

  select id, user_id into v_prev_id, v_prev_uid
  from public.host_memberships
  where host_id = p_host_id and is_payment_settings_holder = true
  for update;

  if v_prev_id is not null then
    update public.host_memberships
    set is_payment_settings_holder = false
    where id = v_prev_id;
  end if;

  update public.host_memberships
  set is_payment_settings_holder = true
  where id = v_next.id;

  select full_name into v_next_name from public.profiles where id = v_next.user_id;
  insert into public.host_audit_logs (
    host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary, metadata
  )
  values (
    p_host_id, 'user', v_user_id, 'payments.holder_changed', 'host_membership',
    v_next.id::text, 'Stripe settings transferred to ' || coalesce(v_next_name, 'Member'),
    jsonb_build_object(
      'previous_membership_id', v_prev_id,
      'previous_user_id', v_prev_uid,
      'next_membership_id', v_next.id,
      'next_user_id', v_next.user_id,
      'reason', 'manual_transfer'
    )
  );
end;
$$;

-- 5.3 Invitations (Create, Revoke, Accept — parameterized TTL, no invented business rules)
create or replace function public.create_invitation(
  p_host_id    bigint,
  p_email      text,
  p_role       public.invitable_role,
  p_token_hash text,
  p_expires_in interval default interval '7 days'
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id     uuid := (select auth.uid());
  v_host_status public.host_status;
  v_email       text := lower(trim(p_email));
  v_uid         uuid;
  v_status      public.membership_status;
  v_inv_id      bigint;
begin
  if v_user_id is null or not private.has_host_permission(p_host_id, 'team.invite') then
    raise exception 'Permission denied.' using errcode = '42501';
  end if;
  select status into v_host_status from public.hosts where id = p_host_id;
  if not found or v_host_status <> 'active' then
    raise exception 'Host is not active.' using errcode = 'P0001';
  end if;
  if p_token_hash is null or char_length(trim(p_token_hash)) = 0 then
    raise exception 'Invitation token hash is required.' using errcode = '22023';
  end if;
  if p_expires_in is null or p_expires_in <= interval '0' then
    raise exception 'Invitation expiry duration must be positive.' using errcode = '22023';
  end if;

  select id into v_uid from auth.users where lower(email) = v_email;
  if v_uid is not null then
    select status into v_status
    from public.host_memberships
    where host_id = p_host_id and user_id = v_uid and status <> 'removed';
    if v_status = 'active' then
      raise exception 'This person is already on the team.' using errcode = '23505';
    elsif v_status = 'suspended' then
      raise exception 'This person is suspended. Reactivate them instead.' using errcode = '23505';
    end if;
  end if;

  update public.host_invitations
  set status = 'expired'
  where host_id = p_host_id
    and lower(email) = v_email
    and status = 'pending'
    and expires_at <= now();

  insert into public.host_invitations (host_id, email, role, token_hash, invited_by, expires_at)
  values (p_host_id, v_email, p_role, p_token_hash, v_user_id, now() + p_expires_in)
  returning id into v_inv_id;

  insert into public.host_audit_logs (
    host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary, metadata
  )
  values (
    p_host_id, 'user', v_user_id, 'invitation.sent', 'host_invitation',
    v_inv_id::text, 'Invited ' || v_email, jsonb_build_object('role', p_role::text)
  );

  return v_inv_id;
end;
$$;

create or replace function public.accept_invitation(p_token_hash text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id     uuid := (select auth.uid());
  v_email       text := private.current_user_verified_email();
  v_inv         public.host_invitations;
  v_host_status public.host_status;
  v_existing    public.membership_status;
  v_mem_id      bigint;
begin
  if v_user_id is null or v_email is null then
    raise exception 'Verified account required.' using errcode = '42501';
  end if;

  select * into v_inv
  from public.host_invitations
  where token_hash = p_token_hash
  for update;

  if not found then
    raise exception 'Invalid invitation link.' using errcode = 'P0002';
  end if;
  select status into v_host_status from public.hosts where id = v_inv.host_id;
  if not found or v_host_status <> 'active' then
    raise exception 'This host is not active.' using errcode = 'P0001';
  end if;
  if lower(v_inv.email) <> v_email then
    raise exception 'This invitation was sent to a different email address.' using errcode = '42501';
  end if;
  if v_inv.status <> 'pending' then
    raise exception 'This invitation is no longer pending.' using errcode = 'P0001';
  end if;
  if v_inv.expires_at <= now() then
    update public.host_invitations set status = 'expired' where id = v_inv.id;
    raise exception 'This invitation has expired.' using errcode = 'P0001';
  end if;

  select status into v_existing
  from public.host_memberships
  where host_id = v_inv.host_id and user_id = v_user_id and status <> 'removed';
  if v_existing = 'active' then
    raise exception 'You are already a member of this host.' using errcode = '23505';
  elsif v_existing = 'suspended' then
    raise exception 'Your access to this host is suspended. Contact the host Owner.' using errcode = '42501';
  end if;

  insert into public.host_memberships (host_id, user_id, role, status, invited_by)
  values (v_inv.host_id, v_user_id, v_inv.role::text::public.host_role, 'active', v_inv.invited_by)
  returning id into v_mem_id;

  update public.host_invitations
  set status = 'accepted', responded_at = now(), responded_by = v_user_id
  where id = v_inv.id;

  insert into public.host_audit_logs (
    host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary, metadata
  )
  values (
    v_inv.host_id, 'user', v_user_id, 'invitation.accepted', 'host_membership',
    v_mem_id::text, 'Accepted invitation as ' || v_inv.role::text,
    jsonb_build_object('invitation_id', v_inv.id)
  );

  return v_inv.host_id;
end;
$$;

-- 5.4 Multi-Tier Event Booking Checkout (Atomic Inventory Lock, Early Bird Cap, Discounts & Tiered Fee Snapshots)
-- p_ticket_lines: jsonb array of {"ticket_type_id": bigint, "quantity": integer}
-- p_hold_expires_at: required for 'stripe_card' holds; ignored for 'cash'/'payid' unless host manual expiry is configured & enabled.
create or replace function public.create_event_booking(
  p_event_id        bigint,
  p_ticket_lines    jsonb,
  p_payment_method  public.payment_method default null,
  p_discount_code   text default null,
  p_hold_expires_at timestamptz default null,
  p_idempotency_key text default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id           uuid := (select auth.uid());
  v_event             public.events;
  v_host_status       public.host_status;
  v_req               record;
  v_tt                public.event_ticket_types;
  v_total_qty         integer := 0;
  v_currency          char(3);
  v_fee_rule          public.event_platform_fee_rules;
  v_booking_id        bigint;
  v_booking_ref       text;
  v_booking_status    public.booking_status;
  v_gross_total       integer := 0;
  v_fee_total         integer := 0;
  v_eb_sold           integer := 0;
  v_eb_take           integer := 0;
  v_std_take          integer := 0;
  v_eb_active         boolean := false;
  v_unit_fee          integer := 0;
  v_fee_rule_id       bigint;
  v_payment_status    public.payment_status;
  v_idem              text;
  v_pay_accounts      public.host_payment_accounts;
  v_is_first_line     boolean := true;
  v_clean_code        text := nullif(upper(trim(coalesce(p_discount_code, ''))), '');
  v_dc                public.discount_codes;
  v_user_redemptions  integer := 0;
  v_discount_total    integer := 0;
  v_host_disc_total   integer := 0;
  v_plat_disc_total   integer := 0;
  v_net_due           integer := 0;
  v_rem_disc          integer := 0;
  v_line              record;
  v_line_disc         integer := 0;
  v_last_item_id      bigint;
  v_redemption_status public.discount_redemption_status;
  v_effective_expiry  timestamptz;
  v_zero_net_policy   public.zero_net_discount_fee_policy;
  v_zero_fee_rule_id  bigint;
begin
  if v_user_id is null then
    raise exception 'Please sign in to book.' using errcode = '42501';
  end if;

  if p_ticket_lines is null or jsonb_typeof(p_ticket_lines) <> 'array' or jsonb_array_length(p_ticket_lines) = 0 then
    raise exception 'Select at least one ticket.' using errcode = '22023';
  end if;

  if p_idempotency_key is not null then
    select b.id into v_booking_id
    from public.bookings b
    where b.idempotency_key = p_idempotency_key and b.user_id = v_user_id;
    if v_booking_id is not null then
      return v_booking_id;
    end if;

    select p.booking_id into v_booking_id
    from public.payments p
    where p.idempotency_key = p_idempotency_key and p.user_id = v_user_id;
    if v_booking_id is not null then
      return v_booking_id;
    end if;
  end if;

  -- Lock Event in global lock order BEFORE ticket types, discounts, and bookings.
  select * into v_event
  from public.events
  where id = p_event_id
  for update;

  if not found or v_event.status <> 'published' then
    raise exception 'Event is not open for booking.' using errcode = 'P0002';
  end if;

  select status into v_host_status from public.hosts where id = v_event.host_id;
  if v_host_status <> 'active' then
    raise exception 'Host is not currently accepting bookings.' using errcode = 'P0001';
  end if;

  if v_event.ends_at <= now() then
    raise exception 'This event has already ended.' using errcode = 'P0001';
  end if;

  if exists (
    select 1
    from public.host_participant_restrictions r
    where r.host_id = v_event.host_id
      and r.user_id = v_user_id
      and r.status = 'active'
      and (r.ends_at is null or r.ends_at > now())
      and (
        r.restriction_type = 'booking_blocked'
        or (r.restriction_type in ('manual_payment_blocked', 'prepayment_required') and p_payment_method in ('cash', 'payid'))
      )
  ) then
    raise exception 'Booking with this host is currently restricted.' using errcode = '42501';
  end if;

  for v_req in
    select
      (elem ->> 'ticket_type_id')::bigint as ticket_type_id,
      sum((elem ->> 'quantity')::integer)::integer as qty
    from jsonb_array_elements(p_ticket_lines) as elem
    group by 1
    order by 1 asc
  loop
    if v_req.ticket_type_id is null or v_req.qty is null or v_req.qty <= 0 then
      raise exception 'Ticket selection must have positive quantity.' using errcode = '22023';
    end if;

    select * into v_tt
    from public.event_ticket_types
    where id = v_req.ticket_type_id and event_id = p_event_id and is_active
    for update;

    if not found then
      raise exception 'Ticket tier not found for this event.' using errcode = 'P0002';
    end if;
    if v_tt.sales_start_at is not null and v_tt.sales_start_at > now() then
      raise exception 'Ticket sales have not opened yet.' using errcode = 'P0001';
    end if;
    if v_tt.sales_end_at is not null and v_tt.sales_end_at <= now() then
      raise exception 'Ticket sales have closed.' using errcode = 'P0001';
    end if;
    if v_req.qty < v_tt.min_per_order or (v_tt.max_per_order is not null and v_req.qty > v_tt.max_per_order) then
      raise exception 'Requested quantity violates order limits.' using errcode = '22023';
    end if;
    if v_tt.capacity is not null and v_tt.quantity_allocated + v_req.qty > v_tt.capacity then
      raise exception 'Not enough tickets remaining in %.', v_tt.name using errcode = 'P0001';
    end if;

    if v_currency is null then
      v_currency := v_tt.currency;
    elsif v_tt.currency is not null and v_currency <> v_tt.currency then
      raise exception 'Cannot mix currencies in a single booking.' using errcode = '22023';
    end if;

    v_total_qty := v_total_qty + v_req.qty;
  end loop;

  if v_event.overall_capacity is not null and v_event.total_allocated + v_total_qty > v_event.overall_capacity then
    raise exception 'Event capacity exceeded.' using errcode = 'P0001';
  end if;

  -- Lock optional discount code cleanly before creating booking.
  if v_clean_code is not null then
    select * into v_dc
    from public.discount_codes dc
    where upper(dc.code) = v_clean_code
      and dc.is_active
      and (dc.owner_host_id = v_event.host_id or (dc.funding_source = 'platform' and (dc.target_host_id is null or dc.target_host_id = v_event.host_id)))
    order by (dc.owner_host_id is null) asc
    limit 1
    for update;

    if not found then
      raise exception 'Discount code is not valid.' using errcode = '22023';
    end if;
    if (v_dc.starts_at is not null and v_dc.starts_at > now())
       or (v_dc.expires_at is not null and v_dc.expires_at <= now()) then
      raise exception 'Discount code is outside its valid window.' using errcode = 'P0001';
    end if;
    if v_dc.scope_type not in ('all_eligible', 'events_only', 'specific_event')
       or (v_dc.target_event_id is not null and v_dc.target_event_id <> p_event_id) then
      raise exception 'Discount code does not apply to this event.' using errcode = '22023';
    end if;
    if v_dc.discount_type = 'fixed_amount' and (v_currency is null or v_dc.currency <> v_currency) then
      raise exception 'Discount code currency does not match event currency.' using errcode = '22023';
    end if;
    if v_dc.max_redemptions is not null and v_dc.redemptions_count >= v_dc.max_redemptions then
      raise exception 'Discount code redemption limit reached.' using errcode = 'P0001';
    end if;
    if v_dc.max_redemptions_per_user is not null then
      select count(*)::integer into v_user_redemptions
      from public.discount_redemptions dr
      where dr.discount_code_id = v_dc.id
        and dr.user_id = v_user_id
        and dr.status in ('held', 'applied');
      if v_user_redemptions >= v_dc.max_redemptions_per_user then
        raise exception 'You have already reached the usage limit for this code.' using errcode = 'P0001';
      end if;
    end if;
  end if;

  v_booking_ref := 'JIO-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));

  insert into public.bookings (
    booking_reference, host_id, user_id, target_kind, event_id, status, idempotency_key
  )
  values (
    v_booking_ref, v_event.host_id, v_user_id, 'event', p_event_id, 'confirmed', p_idempotency_key
  )
  returning id into v_booking_id;

  -- Allocate ticket inventory & snapshot per-ticket tiered fixed platform fees ($0 free / $0.15 <= $5 / $0.50 > $5).
  for v_req in
    select
      (elem ->> 'ticket_type_id')::bigint as ticket_type_id,
      sum((elem ->> 'quantity')::integer)::integer as qty
    from jsonb_array_elements(p_ticket_lines) as elem
    group by 1
    order by 1 asc
  loop
    select * into v_tt
    from public.event_ticket_types
    where id = v_req.ticket_type_id;

    v_eb_active := v_tt.early_bird_price_cents is not null
      and (v_tt.early_bird_starts_at is null or v_tt.early_bird_starts_at <= now())
      and (v_tt.early_bird_ends_at is null or v_tt.early_bird_ends_at > now());

    v_eb_take := 0;
    if v_eb_active then
      if v_tt.early_bird_max_quantity is null then
        v_eb_take := v_req.qty;
      else
        select coalesce(sum(bi.quantity), 0)::integer into v_eb_sold
        from public.booking_items bi
        join public.bookings b on b.id = bi.booking_id
        where bi.ticket_type_id = v_tt.id
          and bi.pricing_tier_snapshot = 'early_bird'
          and b.status in ('pending_payment', 'awaiting_manual_confirmation', 'confirmed');

        v_eb_take := least(v_req.qty, greatest(0, v_tt.early_bird_max_quantity - v_eb_sold));
      end if;
    end if;
    v_std_take := v_req.qty - v_eb_take;

    if v_eb_take > 0 then
      v_fee_rule := null;
      v_unit_fee := 0;
      v_fee_rule_id := null;
      if v_tt.early_bird_price_cents > 0 then
        select * into v_fee_rule
        from public.event_platform_fee_rules r
        where r.is_active
          and r.applies_to = 'event'
          and r.currency = coalesce(v_tt.currency, v_currency)
          and r.min_unit_price_cents <= v_tt.early_bird_price_cents
          and (r.max_unit_price_cents is null or v_tt.early_bird_price_cents <= r.max_unit_price_cents)
          and r.effective_from <= now()
          and (r.effective_to is null or r.effective_to > now())
        order by r.effective_from desc
        limit 1;

        if not found then
          raise exception 'No active Event platform fee rule configured for currency % and ticket price % cents.',
            coalesce(v_tt.currency, v_currency), v_tt.early_bird_price_cents using errcode = 'P0001';
        end if;
        v_fee_rule_id := v_fee_rule.id;
        v_unit_fee := case
          when v_fee_rule.fee_basis = 'per_ticket' then v_fee_rule.fixed_fee_cents
          when v_fee_rule.fee_basis = 'per_booking' and v_is_first_line then v_fee_rule.fixed_fee_cents
          else 0
        end;
      elsif coalesce(v_tt.currency, v_currency) is not null then
        select r.id into v_fee_rule_id
        from public.event_platform_fee_rules r
        where r.is_active and r.applies_to = 'event' and r.currency = coalesce(v_tt.currency, v_currency)
          and r.min_unit_price_cents = 0 and r.effective_from <= now()
          and (r.effective_to is null or r.effective_to > now())
        order by r.effective_from desc limit 1;
      end if;

      insert into public.booking_items (
        booking_id, host_id, item_kind, event_id, ticket_type_id,
        settlement_method, quantity, pricing_tier_snapshot,
        unit_price_cents_snapshot, line_gross_cents, line_net_due_cents,
        fee_rule_id, unit_platform_fee_cents_snapshot, line_platform_fee_cents_snapshot
      )
      values (
        v_booking_id, v_event.host_id, 'event_ticket', p_event_id, v_tt.id,
        coalesce(p_payment_method::text::public.settlement_method, 'free'),
        v_eb_take,
        case when v_tt.early_bird_price_cents = 0 then 'free'::public.pricing_tier_snapshot else 'early_bird'::public.pricing_tier_snapshot end,
        v_tt.early_bird_price_cents,
        v_tt.early_bird_price_cents * v_eb_take,
        v_tt.early_bird_price_cents * v_eb_take,
        v_fee_rule_id,
        v_unit_fee,
        case
          when v_unit_fee = 0 then 0
          when v_fee_rule.fee_basis = 'per_ticket' then v_unit_fee * v_eb_take
          else v_unit_fee
        end
      );
      v_gross_total := v_gross_total + (v_tt.early_bird_price_cents * v_eb_take);
      v_fee_total := v_fee_total + case
        when v_unit_fee = 0 then 0
        when v_fee_rule.fee_basis = 'per_ticket' then v_unit_fee * v_eb_take
        else v_unit_fee
      end;
      v_is_first_line := false;
    end if;

    if v_std_take > 0 then
      v_fee_rule := null;
      v_unit_fee := 0;
      v_fee_rule_id := null;
      if v_tt.price_cents > 0 then
        select * into v_fee_rule
        from public.event_platform_fee_rules r
        where r.is_active
          and r.applies_to = 'event'
          and r.currency = coalesce(v_tt.currency, v_currency)
          and r.min_unit_price_cents <= v_tt.price_cents
          and (r.max_unit_price_cents is null or v_tt.price_cents <= r.max_unit_price_cents)
          and r.effective_from <= now()
          and (r.effective_to is null or r.effective_to > now())
        order by r.effective_from desc
        limit 1;

        if not found then
          raise exception 'No active Event platform fee rule configured for currency % and ticket price % cents.',
            coalesce(v_tt.currency, v_currency), v_tt.price_cents using errcode = 'P0001';
        end if;
        v_fee_rule_id := v_fee_rule.id;
        v_unit_fee := case
          when v_fee_rule.fee_basis = 'per_ticket' then v_fee_rule.fixed_fee_cents
          when v_fee_rule.fee_basis = 'per_booking' and v_is_first_line then v_fee_rule.fixed_fee_cents
          else 0
        end;
      elsif coalesce(v_tt.currency, v_currency) is not null then
        select r.id into v_fee_rule_id
        from public.event_platform_fee_rules r
        where r.is_active and r.applies_to = 'event' and r.currency = coalesce(v_tt.currency, v_currency)
          and r.min_unit_price_cents = 0 and r.effective_from <= now()
          and (r.effective_to is null or r.effective_to > now())
        order by r.effective_from desc limit 1;
      end if;

      insert into public.booking_items (
        booking_id, host_id, item_kind, event_id, ticket_type_id,
        settlement_method, quantity, pricing_tier_snapshot,
        unit_price_cents_snapshot, line_gross_cents, line_net_due_cents,
        fee_rule_id, unit_platform_fee_cents_snapshot, line_platform_fee_cents_snapshot
      )
      values (
        v_booking_id, v_event.host_id, 'event_ticket', p_event_id, v_tt.id,
        coalesce(p_payment_method::text::public.settlement_method, 'free'),
        v_std_take,
        case when v_tt.price_cents = 0 then 'free'::public.pricing_tier_snapshot else 'standard'::public.pricing_tier_snapshot end,
        v_tt.price_cents,
        v_tt.price_cents * v_std_take,
        v_tt.price_cents * v_std_take,
        v_fee_rule_id,
        v_unit_fee,
        case
          when v_unit_fee = 0 then 0
          when v_fee_rule.fee_basis = 'per_ticket' then v_unit_fee * v_std_take
          else v_unit_fee
        end
      );
      v_gross_total := v_gross_total + (v_tt.price_cents * v_std_take);
      v_fee_total := v_fee_total + case
        when v_unit_fee = 0 then 0
        when v_fee_rule.fee_basis = 'per_ticket' then v_unit_fee * v_std_take
        else v_unit_fee
      end;
      v_is_first_line := false;
    end if;

    update public.event_ticket_types
    set quantity_allocated = quantity_allocated + v_req.qty
    where id = v_tt.id;
  end loop;

  update public.events
  set total_allocated = total_allocated + v_total_qty
  where id = p_event_id;

  -- Compute and distribute discount cleanly across line items so line_net_due_cents sums to payments.amount_due_cents.
  if v_dc.id is not null and v_gross_total > 0 then
    if v_dc.discount_type = 'percent' then
      v_discount_total := least(v_gross_total, (v_gross_total * v_dc.percent_bps) / 10000);
    else
      v_discount_total := least(v_gross_total, v_dc.amount_off_cents);
    end if;

    if v_discount_total > 0 then
      if v_dc.funding_source = 'host' then
        v_host_disc_total := v_discount_total;
      else
        v_plat_disc_total := v_discount_total;
      end if;

      v_rem_disc := v_discount_total;
      select id into v_last_item_id
      from public.booking_items
      where booking_id = v_booking_id and line_gross_cents > 0
      order by id desc
      limit 1;

      for v_line in
        select id, line_gross_cents
        from public.booking_items
        where booking_id = v_booking_id and line_gross_cents > 0
        order by id asc
      loop
        if v_line.id = v_last_item_id then
          v_line_disc := least(v_line.line_gross_cents, v_rem_disc);
        else
          v_line_disc := least(v_line.line_gross_cents, (v_discount_total * v_line.line_gross_cents) / v_gross_total);
        end if;
        v_rem_disc := v_rem_disc - v_line_disc;

        update public.booking_items
        set host_discount_cents = case when v_dc.funding_source = 'host' then v_line_disc else 0 end,
            platform_discount_cents = case when v_dc.funding_source = 'platform' then v_line_disc else 0 end,
            line_net_due_cents = line_gross_cents - v_line_disc
        where id = v_line.id;
      end loop;
    end if;
  end if;

  v_net_due := v_gross_total - v_discount_total;

  if v_net_due = 0 then
    if v_fee_total > 0 then
      -- Paid ticket(s) discounted 100% to $0 net due: obey explicit active fee rule policy
      -- rather than silently keeping an unbilled fee snapshot vs. misleading reporting.
      if exists (
        select 1
        from public.booking_items bi
        join public.event_platform_fee_rules r on r.id = bi.fee_rule_id
        where bi.booking_id = v_booking_id
          and bi.line_platform_fee_cents_snapshot > 0
          and r.zero_net_discount_policy = 'pending_po_decision'
      ) then
        raise exception '100%%-discounted paid Event tickets require Product-Owner confirmation of zero_net_discount_policy (waive_fee or charge_pre_discount_fee).'
          using errcode = 'P0001';
      end if;

      if exists (
        select 1
        from public.booking_items bi
        join public.event_platform_fee_rules r on r.id = bi.fee_rule_id
        where bi.booking_id = v_booking_id
          and bi.line_platform_fee_cents_snapshot > 0
          and r.zero_net_discount_policy = 'charge_pre_discount_fee'
      ) then
        v_zero_net_policy := 'charge_pre_discount_fee';
      else
        v_zero_net_policy := 'waive_fee';
      end if;

      if v_zero_net_policy = 'waive_fee' then
        update public.booking_items
        set unit_platform_fee_cents_snapshot = 0,
            line_platform_fee_cents_snapshot = 0
        where booking_id = v_booking_id;
        v_fee_total := 0;
      else
        select case when count(distinct bi.fee_rule_id) = 1 then max(bi.fee_rule_id) else null end
        into v_zero_fee_rule_id
        from public.booking_items bi
        where bi.booking_id = v_booking_id and bi.line_platform_fee_cents_snapshot > 0;

        insert into public.offline_platform_fee_records (
          host_id, booking_id, payment_id, fee_source, fee_rule_id, fee_amount_cents, currency, status, notes, updated_by_user_id
        )
        values (
          v_event.host_id, v_booking_id, null, 'zero_net_discount', v_zero_fee_rule_id,
          v_fee_total, v_currency, 'accrued', 'Pre-discount fee on 100%-discounted Event booking', v_user_id
        )
        on conflict (booking_id) where fee_source = 'zero_net_discount' do nothing;
      end if;
    end if;

    v_booking_status := 'confirmed';
    update public.bookings
    set status = v_booking_status, hold_expires_at = null
    where id = v_booking_id;
    update public.booking_items set settlement_method = 'free' where booking_id = v_booking_id;
    v_redemption_status := 'applied';
  else
    if p_payment_method is null then
      raise exception 'Payment method is required for paid bookings.' using errcode = '22023';
    end if;
    if p_payment_method = 'stripe_card' and not v_event.accepts_stripe then
      raise exception 'Card payments are not enabled for this event.' using errcode = '22023';
    end if;
    if p_payment_method in ('cash', 'payid') and not v_event.accepts_manual_payment then
      raise exception 'Cash or PayID payments are not enabled for this event.' using errcode = '22023';
    end if;

    select * into v_pay_accounts from public.host_payment_accounts where host_id = v_event.host_id;
    if p_payment_method = 'stripe_card' and (v_pay_accounts.id is null or not v_pay_accounts.charges_enabled or v_pay_accounts.stripe_account_id is null) then
      raise exception 'Host Stripe Connect account is not ready for card charges.' using errcode = 'P0001';
    end if;
    if p_payment_method = 'cash' and not coalesce(v_pay_accounts.cash_enabled, false) then
      raise exception 'Cash payments are not enabled by this host.' using errcode = '22023';
    end if;
    if p_payment_method = 'payid' and not coalesce(v_pay_accounts.payid_enabled, false) then
      raise exception 'PayID payments are not enabled by this host.' using errcode = '22023';
    end if;

    if p_payment_method = 'stripe_card' then
      if p_hold_expires_at is null or p_hold_expires_at <= now() then
        raise exception 'Checkout hold expiry timestamp is required for Stripe bookings.' using errcode = '22023';
      end if;
      v_effective_expiry := p_hold_expires_at;
    else
      -- Manual Cash/PayID hold expiry stays NULL unless explicitly configured and enabled on host_payment_accounts.
      if v_pay_accounts.manual_payment_auto_expire_enabled and v_pay_accounts.manual_payment_hold_minutes is not null then
        v_effective_expiry := now() + make_interval(mins => v_pay_accounts.manual_payment_hold_minutes);
      else
        v_effective_expiry := null;
      end if;
    end if;

    v_booking_status := case
      when p_payment_method = 'stripe_card' then 'pending_payment'::public.booking_status
      else 'awaiting_manual_confirmation'::public.booking_status
    end;
    v_payment_status := case
      when p_payment_method = 'stripe_card' then 'initiated'::public.payment_status
      else 'awaiting_manual_confirmation'::public.payment_status
    end;
    v_redemption_status := 'held';

    update public.bookings
    set status = v_booking_status,
        hold_expires_at = v_effective_expiry
    where id = v_booking_id;

    v_idem := coalesce(p_idempotency_key, 'pay_' || gen_random_uuid()::text);

    insert into public.payments (
      host_id, user_id, booking_id, method, status, currency,
      gross_subtotal_cents, host_discount_cents, platform_discount_cents,
      amount_due_cents, platform_fee_cents,
      stripe_application_fee_cents, stripe_connected_account_id,
      idempotency_key, expires_at
    )
    values (
      v_event.host_id, v_user_id, v_booking_id, p_payment_method, v_payment_status, v_currency,
      v_gross_total, v_host_disc_total, v_plat_disc_total,
      v_net_due, v_fee_total,
      case when p_payment_method = 'stripe_card' then v_fee_total else null end,
      case when p_payment_method = 'stripe_card' then v_pay_accounts.stripe_account_id else null end,
      v_idem, v_effective_expiry
    );
  end if;

  if v_dc.id is not null and v_discount_total > 0 then
    update public.discount_codes
    set redemptions_count = redemptions_count + 1
    where id = v_dc.id;

    insert into public.discount_redemptions (
      discount_code_id, user_id, booking_id, funding_source_snapshot,
      code_snapshot, discount_applied_cents, status
    )
    values (
      v_dc.id, v_user_id, v_booking_id, v_dc.funding_source,
      v_dc.code, v_discount_total, v_redemption_status
    );
  end if;

  return v_booking_id;
end;
$$;

-- 5.5 Class Session Booking (Supports Free, Paid Drop-In, or Atomic Class Credit Ledger)
create or replace function public.create_class_booking(
  p_class_session_id bigint,
  p_settlement       public.settlement_method default 'free',
  p_class_pass_id    bigint default null,
  p_hold_expires_at  timestamptz default null,
  p_idempotency_key  text default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id          uuid := (select auth.uid());
  v_session          public.class_sessions;
  v_series           public.class_series;
  v_host_status      public.host_status;
  v_pass             public.participant_class_passes;
  v_price_cents      integer;
  v_booking_id       bigint;
  v_item_id          bigint;
  v_new_balance      integer;
  v_booking_ref      text;
  v_pay_status       public.payment_status;
  v_b_status         public.booking_status;
  v_acct             public.host_payment_accounts;
  v_effective_expiry timestamptz;
begin
  if v_user_id is null then
    raise exception 'Please sign in to book.' using errcode = '42501';
  end if;

  if p_idempotency_key is not null then
    select b.id into v_booking_id
    from public.bookings b
    where b.idempotency_key = p_idempotency_key and b.user_id = v_user_id;
    if v_booking_id is not null then
      return v_booking_id;
    end if;

    select p.booking_id into v_booking_id
    from public.payments p
    where p.idempotency_key = p_idempotency_key and p.user_id = v_user_id;
    if v_booking_id is not null then
      return v_booking_id;
    end if;

    select bi.booking_id into v_booking_id
    from public.class_credit_ledger_entries cle
    join public.booking_items bi on bi.id = cle.booking_item_id
    where cle.idempotency_key = p_idempotency_key and cle.user_id = v_user_id;
    if v_booking_id is not null then
      return v_booking_id;
    end if;
  end if;

  select * into v_session
  from public.class_sessions
  where id = p_class_session_id
  for update;

  if not found or v_session.status <> 'scheduled' then
    raise exception 'Class session is not available for booking.' using errcode = 'P0002';
  end if;
  if v_session.starts_at <= now() then
    raise exception 'This session has already started.' using errcode = 'P0001';
  end if;

  select * into v_series from public.class_series where id = v_session.class_series_id;
  if v_series.status <> 'active' then
    raise exception 'This class series is not active for booking.' using errcode = 'P0001';
  end if;

  select status into v_host_status from public.hosts where id = v_session.host_id;
  if v_host_status <> 'active' then
    raise exception 'Host is not currently accepting bookings.' using errcode = 'P0001';
  end if;

  if exists (
    select 1
    from public.host_participant_restrictions r
    where r.host_id = v_session.host_id
      and r.user_id = v_user_id
      and r.status = 'active'
      and (r.ends_at is null or r.ends_at > now())
      and (
        r.restriction_type = 'booking_blocked'
        or (r.restriction_type in ('manual_payment_blocked', 'prepayment_required') and p_settlement in ('cash', 'payid'))
      )
  ) then
    raise exception 'Booking with this host is currently restricted.' using errcode = '42501';
  end if;

  if exists (
    select 1 from public.bookings b
    where b.class_session_id = p_class_session_id
      and b.user_id = v_user_id
      and b.status in ('pending_payment', 'awaiting_manual_confirmation', 'confirmed')
  ) then
    raise exception 'You have already booked this session.' using errcode = '23505';
  end if;

  if v_session.effective_capacity is not null and v_session.spots_allocated >= v_session.effective_capacity then
    raise exception 'This class session is full.' using errcode = 'P0001';
  end if;

  v_price_cents := coalesce(v_session.drop_in_price_override_cents, v_series.drop_in_price_cents);
  v_booking_ref := 'JIO-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));

  if p_settlement = 'class_credit' then
    if not v_series.accepts_class_pass then
      raise exception 'Class passes are not accepted for this class.' using errcode = '22023';
    end if;
    if p_class_pass_id is null then
      raise exception 'Select a class pass to redeem.' using errcode = '22023';
    end if;

    select * into v_pass
    from public.participant_class_passes
    where id = p_class_pass_id and user_id = v_user_id and host_id = v_session.host_id
    for update;

    if not found or v_pass.status <> 'active' then
      raise exception 'Class pass is not active.' using errcode = 'P0001';
    end if;
    if v_pass.expires_at is not null and v_pass.expires_at <= now() then
      raise exception 'This class pass has expired.' using errcode = 'P0001';
    end if;
    if not exists (
      select 1 from public.class_pass_products pp
      where pp.id = v_pass.pass_product_id
        and (
          pp.applies_to_all_series
          or exists (
            select 1 from public.class_pass_eligible_series es
            where es.pass_product_id = pp.id and es.class_series_id = v_series.id
          )
        )
    ) then
      raise exception 'This class pass does not cover this class.' using errcode = '22023';
    end if;
    if v_pass.credits_remaining_cached < v_series.credits_required then
      raise exception 'Not enough credits remaining on this pass.' using errcode = 'P0001';
    end if;
    if exists (
      select 1
      from public.refunds r
      where r.class_pass_id = v_pass.id
        and r.status in ('requested', 'pending_provider')
        and r.credits_clawback_requested is not null
        and (v_pass.credits_remaining_cached - v_series.credits_required) < r.credits_clawback_requested
    ) then
      raise exception 'Class pass has a pending refund covering these credits.' using errcode = 'P0001';
    end if;

    insert into public.bookings (
      booking_reference, host_id, user_id, target_kind, class_session_id, status, idempotency_key
    )
    values (
      v_booking_ref, v_session.host_id, v_user_id, 'class', p_class_session_id, 'confirmed', p_idempotency_key
    )
    returning id into v_booking_id;

    insert into public.booking_items (
      booking_id, host_id, item_kind, class_session_id, settlement_method,
      quantity, pricing_tier_snapshot, unit_price_cents_snapshot,
      line_gross_cents, line_net_due_cents, credit_cost_snapshot, class_pass_id
    )
    values (
      v_booking_id, v_session.host_id, 'class_spot', p_class_session_id, 'class_credit',
      1, 'class_pass', 0, 0, 0, v_series.credits_required, v_pass.id
    )
    returning id into v_item_id;

    v_new_balance := v_pass.credits_remaining_cached - v_series.credits_required;

    update public.participant_class_passes
    set credits_remaining_cached = v_new_balance,
        status = case when v_new_balance = 0 then 'exhausted'::public.class_pass_status else 'active'::public.class_pass_status end
    where id = v_pass.id;

    insert into public.class_credit_ledger_entries (
      class_pass_id, host_id, user_id, entry_type, credits_delta, balance_after,
      booking_item_id, actor_user_id, idempotency_key, reason
    )
    values (
      v_pass.id, v_session.host_id, v_user_id, 'redeem_booking',
      -v_series.credits_required, v_new_balance, v_item_id, v_user_id,
      coalesce(p_idempotency_key, 'redeem_' || v_item_id::text),
      'Booked ' || v_series.title
    );

  elsif v_price_cents = 0 or p_settlement = 'free' then
    if v_price_cents > 0 then
      raise exception 'This session requires payment or a class credit.' using errcode = '22023';
    end if;

    insert into public.bookings (
      booking_reference, host_id, user_id, target_kind, class_session_id, status, idempotency_key
    )
    values (
      v_booking_ref, v_session.host_id, v_user_id, 'class', p_class_session_id, 'confirmed', p_idempotency_key
    )
    returning id into v_booking_id;

    insert into public.booking_items (
      booking_id, host_id, item_kind, class_session_id, settlement_method,
      quantity, pricing_tier_snapshot, unit_price_cents_snapshot,
      line_gross_cents, line_net_due_cents
    )
    values (
      v_booking_id, v_session.host_id, 'class_spot', p_class_session_id, 'free',
      1, 'free', 0, 0, 0
    );

  else
    if p_settlement not in ('stripe_card', 'cash', 'payid') then
      raise exception 'Unsupported settlement method.' using errcode = '22023';
    end if;
    if v_series.currency is null then
      raise exception 'Class currency is not configured.' using errcode = 'P0001';
    end if;
    if p_settlement = 'stripe_card' and not v_series.accepts_stripe then
      raise exception 'Card payment is not enabled for this class.' using errcode = '22023';
    end if;
    if p_settlement in ('cash', 'payid') and not v_series.accepts_manual_payment then
      raise exception 'Manual payment is not enabled for this class.' using errcode = '22023';
    end if;

    select * into v_acct from public.host_payment_accounts where host_id = v_session.host_id;
    if p_settlement = 'stripe_card' and (v_acct.id is null or not v_acct.charges_enabled or v_acct.stripe_account_id is null) then
      raise exception 'Host Stripe Connect account is not ready.' using errcode = 'P0001';
    end if;
    if p_settlement = 'cash' and not coalesce(v_acct.cash_enabled, false) then
      raise exception 'Cash payments are not enabled by this host.' using errcode = '22023';
    end if;
    if p_settlement = 'payid' and not coalesce(v_acct.payid_enabled, false) then
      raise exception 'PayID payments are not enabled by this host.' using errcode = '22023';
    end if;

    if p_settlement = 'stripe_card' then
      if p_hold_expires_at is null or p_hold_expires_at <= now() then
        raise exception 'Checkout hold expiry timestamp is required for Stripe bookings.' using errcode = '22023';
      end if;
      v_effective_expiry := p_hold_expires_at;
    else
      if v_acct.manual_payment_auto_expire_enabled and v_acct.manual_payment_hold_minutes is not null then
        v_effective_expiry := now() + make_interval(mins => v_acct.manual_payment_hold_minutes);
      else
        v_effective_expiry := null;
      end if;
    end if;

    v_b_status := case
      when p_settlement = 'stripe_card' then 'pending_payment'::public.booking_status
      else 'awaiting_manual_confirmation'::public.booking_status
    end;
    v_pay_status := case
      when p_settlement = 'stripe_card' then 'initiated'::public.payment_status
      else 'awaiting_manual_confirmation'::public.payment_status
    end;

    insert into public.bookings (
      booking_reference, host_id, user_id, target_kind, class_session_id, status, hold_expires_at, idempotency_key
    )
    values (
      v_booking_ref, v_session.host_id, v_user_id, 'class', p_class_session_id, v_b_status,
      v_effective_expiry, p_idempotency_key
    )
    returning id into v_booking_id;

    insert into public.booking_items (
      booking_id, host_id, item_kind, class_session_id, settlement_method,
      quantity, pricing_tier_snapshot, unit_price_cents_snapshot,
      line_gross_cents, line_net_due_cents
    )
    values (
      v_booking_id, v_session.host_id, 'class_spot', p_class_session_id, p_settlement,
      1, 'standard', v_price_cents, v_price_cents, v_price_cents
    );

    insert into public.payments (
      host_id, user_id, booking_id, method, status, currency,
      gross_subtotal_cents, amount_due_cents, platform_fee_cents,
      stripe_connected_account_id, idempotency_key, expires_at
    )
    values (
      v_session.host_id, v_user_id, v_booking_id,
      p_settlement::text::public.payment_method, v_pay_status, v_series.currency,
      v_price_cents, v_price_cents, 0,
      case when p_settlement = 'stripe_card' then v_acct.stripe_account_id else null end,
      coalesce(p_idempotency_key, 'pay_' || gen_random_uuid()::text), v_effective_expiry
    );
  end if;

  update public.class_sessions
  set spots_allocated = spots_allocated + 1
  where id = p_class_session_id;

  return v_booking_id;
end;
$$;

-- 5.6 Manual Cash/PayID Confirmation -> Confirms Booking or Class Pass & Accrues Offline Event Fee
create or replace function public.confirm_manual_payment(
  p_host_id    bigint,
  p_payment_id bigint,
  p_note       text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id     uuid := (select auth.uid());
  v_pay_meta    record;
  v_pay         public.payments;
  v_booking     public.bookings;
  v_pass        public.participant_class_passes;
  v_prod        public.class_pass_products;
  v_fee_sum     integer := 0;
  v_fee_rule    bigint;
begin
  if v_user_id is null or not private.has_host_permission(p_host_id, 'payments.manual_confirm') then
    raise exception 'Permission denied.' using errcode = '42501';
  end if;

  -- Global lock order: read targets first without locking payments, then lock pass/booking -> payments.
  select id, booking_id, class_pass_id
  into v_pay_meta
  from public.payments
  where id = p_payment_id and host_id = p_host_id;

  if not found then
    raise exception 'Payment record not found.' using errcode = 'P0002';
  end if;

  if v_pay_meta.class_pass_id is not null then
    select * into v_pass
    from public.participant_class_passes
    where id = v_pay_meta.class_pass_id
    for update;
  end if;

  if v_pay_meta.booking_id is not null then
    select * into v_booking
    from public.bookings
    where id = v_pay_meta.booking_id
    for update;
  end if;

  select * into v_pay
  from public.payments
  where id = p_payment_id and host_id = p_host_id
  for update;

  if v_pay.method not in ('cash', 'payid') then
    raise exception 'Only Cash or PayID payments support manual confirmation.' using errcode = '22023';
  end if;
  if v_pay.status = 'succeeded' then
    return; -- Idempotent
  end if;
  if v_pay.status <> 'awaiting_manual_confirmation' then
    raise exception 'Payment is in status % and cannot be confirmed.', v_pay.status using errcode = 'P0001';
  end if;

  if v_pay.booking_id is not null then
    if v_booking.status <> 'awaiting_manual_confirmation' then
      raise exception 'Booking is in status % and cannot be manually confirmed.', v_booking.status using errcode = 'P0001';
    end if;

    update public.bookings
    set status = 'confirmed', hold_expires_at = null
    where id = v_booking.id;

    update public.discount_redemptions
    set status = 'applied'
    where booking_id = v_booking.id and status = 'held';
  elsif v_pay.class_pass_id is not null then
    if v_pass.status = 'pending_payment' then
      select * into v_prod from public.class_pass_products where id = v_pass.pass_product_id;

      update public.participant_class_passes
      set status = 'active',
          activated_at = now(),
          credits_remaining_cached = credits_granted,
          expires_at = case
            when expires_at is not null and expires_at > now() then expires_at
            when v_prod.validity_days is not null then now() + make_interval(days => v_prod.validity_days)
            else null
          end
      where id = v_pass.id;

      insert into public.class_credit_ledger_entries (
        class_pass_id, host_id, user_id, entry_type, credits_delta, balance_after,
        payment_id, actor_user_id, idempotency_key, reason
      )
      values (
        v_pass.id, v_pass.host_id, v_pass.user_id, 'grant_purchase',
        v_pass.credits_granted, v_pass.credits_granted, v_pay.id, v_user_id,
        'grant_' || v_pay.id::text, 'Purchased ' || v_pass.pass_title_snapshot
      )
      on conflict (idempotency_key) do nothing;
    elsif v_pass.status in ('refunded', 'voided', 'expired') then
      raise exception 'Class pass is already %.', v_pass.status using errcode = 'P0001';
    end if;

    update public.discount_redemptions
    set status = 'applied'
    where class_pass_id = v_pay.class_pass_id and status = 'held';
  end if;

  update public.payments
  set status = 'succeeded',
      amount_captured_cents = amount_due_cents,
      confirmed_at = now(),
      confirmed_by_user_id = v_user_id,
      manual_reference_note = coalesce(p_note, manual_reference_note)
  where id = v_pay.id;

  -- Record accrued offline Event platform fee obligation idempotently.
  if v_pay.booking_id is not null and v_booking.target_kind = 'event' then
    select
      coalesce(sum(bi.line_platform_fee_cents_snapshot), 0)::integer,
      case when count(distinct bi.fee_rule_id) = 1 then max(bi.fee_rule_id) else null end
    into v_fee_sum, v_fee_rule
    from public.booking_items bi
    where bi.booking_id = v_booking.id;

    if v_fee_sum > 0 or v_fee_rule is not null then
      insert into public.offline_platform_fee_records (
        host_id, booking_id, payment_id, fee_rule_id, fee_amount_cents, currency, status, updated_by_user_id
      )
      values (
        p_host_id, v_booking.id, v_pay.id, v_fee_rule, v_fee_sum, v_pay.currency, 'accrued', v_user_id
      )
      on conflict (payment_id) do nothing;
    end if;
  end if;

  insert into public.host_audit_logs (
    host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary, metadata
  )
  values (
    p_host_id, 'user', v_user_id, 'payment.manual_confirmed', 'payment',
    v_pay.public_id::text, 'Confirmed ' || v_pay.method::text || ' payment',
    jsonb_build_object('amount_cents', v_pay.amount_due_cents, 'currency', v_pay.currency)
  );
end;
$$;

-- 5.7 Verified Stripe Webhook Processor (service_role strictly; idempotent replay & late-hold protection)
create or replace function public.apply_stripe_webhook_event(
  p_stripe_event_id   text,
  p_event_type        text,
  p_stripe_account_id text,
  p_api_version       text,
  p_livemode          boolean,
  p_payload           jsonb
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wh         public.stripe_webhook_events;
  v_obj_id     text;
  v_session_id text;
  v_pi_id      text;
  v_charge_id  text;
  v_pay_meta   public.payments;
  v_pay        public.payments;
  v_booking    public.bookings;
  v_event      public.events;
  v_session    public.class_sessions;
  v_pass       public.participant_class_passes;
  v_prod       public.class_pass_products;
  v_ref_meta   public.refunds;
  v_ref        public.refunds;
  v_ref_status public.refund_status;
  v_clawback   integer := 0;
  v_new_bal    integer := 0;
  v_ref_paid   integer := 0;
  v_qty        integer := 0;
  v_ok_cap     boolean := true;
  v_item       record;
  v_reclaim    boolean := false;
begin
  insert into public.stripe_webhook_events (
    stripe_event_id, event_type, stripe_account_id, api_version, livemode, payload, processing_status
  )
  values (
    p_stripe_event_id, p_event_type, p_stripe_account_id, p_api_version, p_livemode, p_payload, 'processing'
  )
  on conflict (stripe_event_id) do nothing
  returning * into v_wh;

  if not found then
    return 'duplicate_ignored';
  end if;

  v_obj_id := p_payload -> 'data' -> 'object' ->> 'id';

  if p_event_type in ('checkout.session.completed', 'payment_intent.succeeded') then
    if p_event_type = 'checkout.session.completed' then
      v_session_id := v_obj_id;
      v_pi_id := p_payload -> 'data' -> 'object' ->> 'payment_intent';
    else
      v_session_id := null;
      v_pi_id := v_obj_id;
    end if;
    v_charge_id := p_payload -> 'data' -> 'object' ->> 'latest_charge';

    -- Non-locking lookup first so locks always follow global dependency order:
    -- events -> event_ticket_types (id asc) -> class_sessions -> participant_class_passes -> bookings -> payments.
    select * into v_pay_meta
    from public.payments
    where (v_session_id is not null and stripe_checkout_session_id = v_session_id)
       or (v_pi_id is not null and stripe_payment_intent_id = v_pi_id);

    if found then
      if v_pay_meta.booking_id is not null then
        select * into v_booking from public.bookings where id = v_pay_meta.booking_id;
        if v_booking.target_kind = 'event' then
          select * into v_event from public.events where id = v_booking.event_id for update;
          perform 1
          from public.event_ticket_types tt
          where tt.id in (select bi.ticket_type_id from public.booking_items bi where bi.booking_id = v_booking.id)
          order by tt.id asc
          for update;
        else
          select * into v_session from public.class_sessions where id = v_booking.class_session_id for update;
        end if;
        select * into v_booking from public.bookings where id = v_pay_meta.booking_id for update;
      elsif v_pay_meta.class_pass_id is not null then
        select * into v_pass from public.participant_class_passes where id = v_pay_meta.class_pass_id for update;
      end if;

      select * into v_pay from public.payments where id = v_pay_meta.id for update;

      if v_pay.status <> 'succeeded' then
        if v_pay.booking_id is not null then
          if v_booking.status = 'pending_payment' then
            update public.bookings set status = 'confirmed', hold_expires_at = null where id = v_booking.id;

            insert into public.host_audit_logs (
              host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary, metadata
            )
            values (
              v_pay.host_id, 'stripe_webhook', null, 'payment.stripe_confirmed', 'booking',
              v_booking.booking_reference, 'Stripe confirmed payment for ' || v_booking.booking_reference,
              jsonb_build_object('stripe_event_id', p_stripe_event_id, 'amount_cents', v_pay.amount_due_cents)
            );
          elsif v_booking.status = 'expired' then
            -- Late capture after hold expiry: parent inventory is already locked; verify capacity atomically.
            v_reclaim := true;
            if v_booking.target_kind = 'event' then
              select coalesce(sum(quantity), 0)::integer into v_qty from public.booking_items where booking_id = v_booking.id;

              for v_item in
                select bi.ticket_type_id, sum(bi.quantity)::integer as q
                from public.booking_items bi
                where bi.booking_id = v_booking.id
                group by bi.ticket_type_id
                order by bi.ticket_type_id asc
              loop
                if exists (
                  select 1 from public.event_ticket_types tt
                  where tt.id = v_item.ticket_type_id and tt.capacity is not null and tt.quantity_allocated + v_item.q > tt.capacity
                ) then
                  v_ok_cap := false;
                end if;
              end loop;

              if v_event.overall_capacity is not null and v_event.total_allocated + v_qty > v_event.overall_capacity then
                v_ok_cap := false;
              end if;

              if v_ok_cap then
                update public.event_ticket_types tt
                set quantity_allocated = tt.quantity_allocated + sub.q
                from (select ticket_type_id, sum(quantity)::integer as q from public.booking_items where booking_id = v_booking.id group by 1) sub
                where tt.id = sub.ticket_type_id;

                update public.events set total_allocated = total_allocated + v_qty where id = v_event.id;
                update public.bookings set status = 'confirmed', hold_expires_at = null where id = v_booking.id;
              else
                insert into public.refunds (
                  host_id, payment_id, booking_id, requested_by_user_id,
                  refund_method, status, amount_cents, platform_fee_refunded_cents,
                  currency, reason, reason_detail
                )
                values (
                  v_pay.host_id, v_pay.id, v_booking.id, v_pay.user_id,
                  'stripe_refund', 'requested', v_pay.amount_due_cents, v_pay.platform_fee_cents,
                  v_pay.currency, 'duplicate', 'Automatic refund: capacity sold out before delayed checkout completion.'
                );
                insert into public.host_audit_logs (
                  host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary, metadata
                )
                values (
                  v_pay.host_id, 'stripe_webhook', null, 'refund.oversell_auto_requested', 'booking',
                  v_booking.booking_reference, 'Late Stripe capture after capacity sold out; refund requested',
                  jsonb_build_object('stripe_event_id', p_stripe_event_id, 'amount_cents', v_pay.amount_due_cents)
                );
              end if;
            else
              if v_session.effective_capacity is null or v_session.spots_allocated + 1 <= v_session.effective_capacity then
                update public.class_sessions set spots_allocated = spots_allocated + 1 where id = v_session.id;
                update public.bookings set status = 'confirmed', hold_expires_at = null where id = v_booking.id;
              else
                v_ok_cap := false;
                insert into public.refunds (
                  host_id, payment_id, booking_id, requested_by_user_id,
                  refund_method, status, amount_cents, currency, reason, reason_detail
                )
                values (
                  v_pay.host_id, v_pay.id, v_booking.id, v_pay.user_id,
                  'stripe_refund', 'requested', v_pay.amount_due_cents,
                  v_pay.currency, 'duplicate', 'Automatic refund: class capacity filled before delayed checkout completion.'
                );
                insert into public.host_audit_logs (
                  host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary, metadata
                )
                values (
                  v_pay.host_id, 'stripe_webhook', null, 'refund.oversell_auto_requested', 'booking',
                  v_booking.booking_reference, 'Late Stripe capture after class filled; refund requested',
                  jsonb_build_object('stripe_event_id', p_stripe_event_id, 'amount_cents', v_pay.amount_due_cents)
                );
              end if;
            end if;
          end if;
        elsif v_pay.class_pass_id is not null then
          if v_pass.status = 'pending_payment' then
            select * into v_prod from public.class_pass_products where id = v_pass.pass_product_id;

            update public.participant_class_passes
            set status = 'active',
                activated_at = now(),
                credits_remaining_cached = credits_granted,
                expires_at = case
                  when expires_at is not null and expires_at > now() then expires_at
                  when v_prod.validity_days is not null then now() + make_interval(days => v_prod.validity_days)
                  else null
                end
            where id = v_pass.id;

            insert into public.class_credit_ledger_entries (
              class_pass_id, host_id, user_id, entry_type, credits_delta, balance_after,
              payment_id, actor_user_id, idempotency_key, reason
            )
            values (
              v_pass.id, v_pass.host_id, v_pass.user_id, 'grant_purchase',
              v_pass.credits_granted, v_pass.credits_granted, v_pay.id, v_pass.user_id,
              'grant_' || v_pay.id::text, 'Purchased ' || v_pass.pass_title_snapshot
            )
            on conflict (idempotency_key) do nothing;
          end if;
        end if;

        update public.payments
        set status = 'succeeded',
            amount_captured_cents = amount_due_cents,
            stripe_payment_intent_id = coalesce(stripe_payment_intent_id, v_pi_id),
            stripe_charge_id = coalesce(stripe_charge_id, v_charge_id),
            confirmed_at = coalesce(confirmed_at, now())
        where id = v_pay.id;

        if v_pay.booking_id is not null then
          if not v_reclaim or v_ok_cap then
            -- If re-confirming an expired hold, re-apply any discount redemption previously reversed on expiry.
            if v_reclaim and v_ok_cap then
              update public.discount_codes dc
              set redemptions_count = dc.redemptions_count + 1
              from public.discount_redemptions dr
              where dr.booking_id = v_pay.booking_id and dr.status = 'reversed' and dc.id = dr.discount_code_id;

              update public.discount_redemptions
              set status = 'applied'
              where booking_id = v_pay.booking_id and status in ('held', 'reversed');
            else
              update public.discount_redemptions
              set status = 'applied'
              where booking_id = v_pay.booking_id and status = 'held';
            end if;
          end if;
        elsif v_pay.class_pass_id is not null then
          update public.discount_redemptions
          set status = 'applied'
          where class_pass_id = v_pay.class_pass_id and status = 'held';
        end if;
      end if;
    end if;

  elsif p_event_type in ('checkout.session.expired', 'payment_intent.payment_failed') then
    if p_event_type = 'checkout.session.expired' then
      v_session_id := v_obj_id;
      v_pi_id := p_payload -> 'data' -> 'object' ->> 'payment_intent';
    else
      v_session_id := null;
      v_pi_id := v_obj_id;
    end if;

    select * into v_pay_meta
    from public.payments
    where (v_session_id is not null and stripe_checkout_session_id = v_session_id)
       or (v_pi_id is not null and stripe_payment_intent_id = v_pi_id);

    if found then
      if v_pay_meta.booking_id is not null then
        select * into v_booking from public.bookings where id = v_pay_meta.booking_id;
        if v_booking.target_kind = 'event' then
          perform 1 from public.events where id = v_booking.event_id for update;
          perform 1 from public.event_ticket_types tt
          where tt.id in (select bi.ticket_type_id from public.booking_items bi where bi.booking_id = v_booking.id)
          order by tt.id asc for update;
        else
          perform 1 from public.class_sessions where id = v_booking.class_session_id for update;
        end if;
        select * into v_booking from public.bookings where id = v_pay_meta.booking_id for update;
      elsif v_pay_meta.class_pass_id is not null then
        select * into v_pass from public.participant_class_passes where id = v_pay_meta.class_pass_id for update;
      end if;

      select * into v_pay from public.payments where id = v_pay_meta.id for update;

      if v_pay.status in ('initiated', 'pending_customer_action') then
        update public.payments
        set status = case
              when p_event_type = 'checkout.session.expired' then 'expired'::public.payment_status
              else 'failed'::public.payment_status
            end,
            failure_reason = coalesce(p_payload -> 'data' -> 'object' -> 'last_payment_error' ->> 'message', failure_reason)
        where id = v_pay.id;

        if v_pay.booking_id is not null and v_booking.status = 'pending_payment' then
          if v_booking.target_kind = 'event' then
            select coalesce(sum(quantity), 0)::integer into v_qty from public.booking_items where booking_id = v_booking.id;
            update public.event_ticket_types tt
            set quantity_allocated = greatest(0, tt.quantity_allocated - sub.q)
            from (select ticket_type_id, sum(quantity)::integer as q from public.booking_items where booking_id = v_booking.id group by 1) sub
            where tt.id = sub.ticket_type_id;
            update public.events set total_allocated = greatest(0, total_allocated - v_qty) where id = v_booking.event_id;
          else
            update public.class_sessions set spots_allocated = greatest(0, spots_allocated - 1) where id = v_booking.class_session_id;
          end if;
          update public.bookings set status = 'expired' where id = v_booking.id;

          update public.discount_codes dc
          set redemptions_count = greatest(0, dc.redemptions_count - 1)
          from public.discount_redemptions dr
          where dr.booking_id = v_booking.id and dr.status = 'held' and dc.id = dr.discount_code_id;

          update public.discount_redemptions set status = 'reversed' where booking_id = v_booking.id and status = 'held';
        elsif v_pay.class_pass_id is not null and v_pass.status = 'pending_payment' then
          update public.participant_class_passes set status = 'voided' where id = v_pass.id;

          update public.discount_codes dc
          set redemptions_count = greatest(0, dc.redemptions_count - 1)
          from public.discount_redemptions dr
          where dr.class_pass_id = v_pass.id and dr.status = 'held' and dc.id = dr.discount_code_id;

          update public.discount_redemptions set status = 'reversed' where class_pass_id = v_pass.id and status = 'held';
        end if;
      end if;
    end if;

  elsif p_event_type in ('refund.updated', 'refund.created') then
    v_obj_id := p_payload -> 'data' -> 'object' ->> 'id';
    v_ref_status := case p_payload -> 'data' -> 'object' ->> 'status'
      when 'succeeded' then 'succeeded'::public.refund_status
      when 'failed' then 'failed'::public.refund_status
      when 'canceled' then 'cancelled'::public.refund_status
      else null
    end;

    select * into v_ref_meta from public.refunds where stripe_refund_id = v_obj_id;
    if found then
      if v_ref_meta.class_pass_id is not null then
        select * into v_pass from public.participant_class_passes where id = v_ref_meta.class_pass_id for update;
      end if;
      select * into v_pay from public.payments where id = v_ref_meta.payment_id for update;
      select * into v_ref from public.refunds where id = v_ref_meta.id for update;

      update public.refunds
      set status = coalesce(v_ref_status, status),
          failure_reason = coalesce(p_payload -> 'data' -> 'object' ->> 'failure_reason', failure_reason),
          processed_at = case
            when v_ref_status = 'succeeded' then coalesce(processed_at, now())
            else processed_at
          end
      where id = v_ref.id;

      if v_ref_status = 'succeeded' and v_ref.status <> 'succeeded' and v_ref.class_pass_id is not null then
        select coalesce(sum(r.amount_cents), 0)::integer into v_ref_paid
        from public.refunds r
        where r.payment_id = v_pay.id and r.status = 'succeeded';

        v_clawback := least(
          v_pass.credits_remaining_cached,
          coalesce(
            v_ref.credits_clawback_requested,
            case when v_ref_paid >= v_pay.amount_captured_cents then v_pass.credits_remaining_cached else 0 end
          )
        );
        v_new_bal := greatest(0, v_pass.credits_remaining_cached - v_clawback);

        if v_clawback > 0 then
          insert into public.class_credit_ledger_entries (
            class_pass_id, host_id, user_id, entry_type, credits_delta, balance_after,
            payment_id, actor_user_id, idempotency_key, reason
          )
          values (
            v_pass.id, v_pass.host_id, v_pass.user_id, 'refund_clawback',
            -v_clawback, v_new_bal, v_pay.id, v_ref.requested_by_user_id,
            'clawback_' || v_ref.id::text, coalesce(v_ref.reason_detail, 'Pass refund settled')
          )
          on conflict (idempotency_key) do nothing;
        end if;

        update public.participant_class_passes
        set credits_remaining_cached = v_new_bal,
            status = case
              when v_ref_paid >= v_pay.amount_captured_cents or v_new_bal = 0 then 'refunded'::public.class_pass_status
              else status
            end
        where id = v_pass.id;
      end if;
    end if;

  elsif p_event_type = 'account.updated' and p_stripe_account_id is not null then
    update public.host_payment_accounts
    set charges_enabled = coalesce((p_payload -> 'data' -> 'object' ->> 'charges_enabled')::boolean, charges_enabled),
        payouts_enabled = coalesce((p_payload -> 'data' -> 'object' ->> 'payouts_enabled')::boolean, payouts_enabled),
        details_submitted = coalesce((p_payload -> 'data' -> 'object' ->> 'details_submitted')::boolean, details_submitted),
        stripe_onboarding_status = case
          when coalesce((p_payload -> 'data' -> 'object' ->> 'charges_enabled')::boolean, false)
               and coalesce((p_payload -> 'data' -> 'object' ->> 'payouts_enabled')::boolean, false)
            then 'enabled'::public.stripe_onboarding_status
          when coalesce((p_payload -> 'data' -> 'object' ->> 'details_submitted')::boolean, false)
            then 'restricted'::public.stripe_onboarding_status
          else 'onboarding'::public.stripe_onboarding_status
        end
    where stripe_account_id = p_stripe_account_id;
  end if;

  update public.stripe_webhook_events
  set processing_status = 'processed', processed_at = now()
  where id = v_wh.id;

  return 'processed';
end;
$$;

-- 5.8 Hold Expiry Sweeper (service_role background worker; global lock ordering + Cash/PayID opt-in guard)
create or replace function public.release_expired_booking_holds(p_limit integer default 100)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cand   record;
  v_b      public.bookings;
  v_count  integer := 0;
  v_qty    integer := 0;
begin
  -- Candidate pass without holding booking lock before parent inventory locks.
  for v_cand in
    select b.id, b.target_kind, b.event_id, b.class_session_id
    from public.bookings b
    left join public.host_payment_accounts hpa on hpa.host_id = b.host_id
    where b.hold_expires_at is not null
      and b.hold_expires_at <= now()
      and (
        b.status = 'pending_payment'
        or (
          b.status = 'awaiting_manual_confirmation'
          and coalesce(hpa.manual_payment_auto_expire_enabled, false)
          and hpa.manual_payment_hold_minutes is not null
        )
      )
    order by b.hold_expires_at asc
    limit p_limit
  loop
    if v_cand.target_kind = 'event' then
      perform 1 from public.events where id = v_cand.event_id for update;
      perform 1
      from public.event_ticket_types tt
      where tt.id in (select bi.ticket_type_id from public.booking_items bi where bi.booking_id = v_cand.id)
      order by tt.id asc
      for update;
    else
      perform 1 from public.class_sessions where id = v_cand.class_session_id for update;
    end if;

    select * into v_b
    from public.bookings
    where id = v_cand.id
      and hold_expires_at is not null
      and hold_expires_at <= now()
      and status in ('pending_payment', 'awaiting_manual_confirmation')
    for update skip locked;

    continue when not found;

    if v_b.target_kind = 'event' then
      select coalesce(sum(quantity), 0)::integer into v_qty
      from public.booking_items where booking_id = v_b.id;

      update public.event_ticket_types tt
      set quantity_allocated = greatest(0, tt.quantity_allocated - sub.q)
      from (select ticket_type_id, sum(quantity)::integer as q from public.booking_items where booking_id = v_b.id group by 1) sub
      where tt.id = sub.ticket_type_id;

      update public.events
      set total_allocated = greatest(0, total_allocated - v_qty)
      where id = v_b.event_id;
    else
      update public.class_sessions
      set spots_allocated = greatest(0, spots_allocated - 1)
      where id = v_b.class_session_id;
    end if;

    update public.bookings set status = 'expired' where id = v_b.id;
    update public.payments
    set status = 'expired'
    where booking_id = v_b.id
      and status in ('initiated', 'pending_customer_action', 'awaiting_manual_confirmation');
    update public.discount_codes dc
    set redemptions_count = greatest(0, dc.redemptions_count - 1)
    from public.discount_redemptions dr
    where dr.booking_id = v_b.id and dr.status = 'held' and dc.id = dr.discount_code_id;

    update public.discount_redemptions set status = 'reversed' where booking_id = v_b.id and status = 'held';

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

-- 5.9 Attendance Tracking (Strictly Optional; Never Mutates Bookings/Payments/Credits/Restrictions) & Financial Summary RPC
create or replace function public.record_booking_attendance(
  p_host_id          bigint,
  p_booking_id       bigint,
  p_status           public.attendance_status,
  p_checked_in_count integer default 1
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id   uuid := (select auth.uid());
  v_b         public.bookings;
  v_mode      public.attendance_tracking_mode;
  v_total_qty integer := 1;
begin
  if v_user_id is null or not private.has_host_permission(p_host_id, 'attendance.record') then
    raise exception 'Permission denied.' using errcode = '42501';
  end if;
  if p_status = 'not_applicable' then
    raise exception 'Invalid attendance status.' using errcode = '22023';
  end if;

  select * into v_b
  from public.bookings
  where id = p_booking_id and host_id = p_host_id
  for update;

  if not found then
    raise exception 'Booking not found.' using errcode = 'P0002';
  end if;
  if v_b.status <> 'confirmed' then
    raise exception 'Attendance can only be recorded on confirmed bookings.' using errcode = 'P0001';
  end if;

  if v_b.target_kind = 'event' then
    select attendance_tracking_mode into v_mode from public.events where id = v_b.event_id;
  else
    select s.attendance_tracking_mode into v_mode
    from public.class_sessions cs
    join public.class_series s on s.id = cs.class_series_id
    where cs.id = v_b.class_session_id;
  end if;

  if v_mode = 'disabled' then
    raise exception 'Attendance tracking is disabled for this activity.' using errcode = 'P0001';
  end if;

  select coalesce(sum(quantity), 1)::integer into v_total_qty
  from public.booking_items
  where booking_id = v_b.id;

  if p_status = 'checked_in' and (p_checked_in_count is null or p_checked_in_count < 1 or p_checked_in_count > v_total_qty) then
    raise exception 'Checked-in count must be between 1 and booked quantity (%).', v_total_qty using errcode = '22023';
  end if;

  update public.bookings
  set attendance_status = p_status,
      checked_in_count = case when p_status = 'checked_in' then p_checked_in_count else 0 end,
      attendance_recorded_at = now(),
      attendance_recorded_by = v_user_id
  where id = v_b.id;

  insert into public.host_audit_logs (
    host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary, metadata
  )
  values (
    p_host_id, 'user', v_user_id, 'attendance.recorded', 'booking',
    v_b.booking_reference, 'Marked ' || v_b.booking_reference || ' as ' || p_status::text,
    jsonb_build_object('attendance_status', p_status::text)
  );
end;
$$;

-- Issue 3 Separation: payments.settings does NOT unlock financial reporting; requires finance.view.
create or replace function public.get_host_financial_summary(
  p_host_id bigint,
  p_from    timestamptz default (now() - interval '30 days'),
  p_to      timestamptz default now()
)
returns table (
  currency                  char(3),
  confirmed_bookings_count  bigint,
  stripe_gross_cents        bigint,
  manual_gross_cents        bigint,
  host_discounts_cents      bigint,
  platform_discounts_cents  bigint,
  platform_fees_cents       bigint,
  offline_fees_accrued_cents bigint,
  offline_fees_settled_cents bigint,
  refunds_succeeded_cents   bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
begin
  if v_user_id is null or not private.has_host_permission(p_host_id, 'finance.view') then
    raise exception 'Permission denied.' using errcode = '42501';
  end if;

  return query
  with confirmed_zero_net_bookings as (
    select
      b.id as booking_id,
      coalesce(
        (select max(ett.currency) from public.booking_items bi2 join public.event_ticket_types ett on ett.id = bi2.ticket_type_id where bi2.booking_id = b.id and ett.currency is not null),
        (select max(cs_ser.currency) from public.class_sessions cs2 join public.class_series cs_ser on cs_ser.id = cs2.class_series_id where cs2.id = b.class_session_id and cs_ser.currency is not null)
      ) as currency,
      coalesce((select sum(bi3.host_discount_cents) from public.booking_items bi3 where bi3.booking_id = b.id), 0)::bigint as host_disc,
      coalesce((select sum(bi3.platform_discount_cents) from public.booking_items bi3 where bi3.booking_id = b.id), 0)::bigint as plat_disc
    from public.bookings b
    where b.host_id = p_host_id
      and b.status = 'confirmed'
      and b.created_at between p_from and p_to
      and not exists (select 1 from public.payments p where p.booking_id = b.id and p.status = 'succeeded')
  ),
  currencies as (
    select distinct p.currency from public.payments p where p.host_id = p_host_id
    union
    select distinct f.currency from public.offline_platform_fee_records f where f.host_id = p_host_id
    union
    select distinct z.currency from confirmed_zero_net_bookings z where z.currency is not null and (z.host_disc > 0 or z.plat_disc > 0)
  )
  select
    c.currency,
    (select count(*) from public.bookings b where b.host_id = p_host_id and b.status = 'confirmed' and b.created_at between p_from and p_to)::bigint,
    coalesce((select sum(p.amount_captured_cents) from public.payments p where p.host_id = p_host_id and p.currency = c.currency and p.method = 'stripe_card' and p.status = 'succeeded' and p.created_at between p_from and p_to), 0)::bigint,
    coalesce((select sum(p.amount_captured_cents) from public.payments p where p.host_id = p_host_id and p.currency = c.currency and p.method in ('cash', 'payid') and p.status = 'succeeded' and p.created_at between p_from and p_to), 0)::bigint,
    (
      coalesce((select sum(p.host_discount_cents) from public.payments p where p.host_id = p_host_id and p.currency = c.currency and p.status = 'succeeded' and p.created_at between p_from and p_to), 0)
      + coalesce((select sum(z.host_disc) from confirmed_zero_net_bookings z where z.currency = c.currency), 0)
    )::bigint,
    (
      coalesce((select sum(p.platform_discount_cents) from public.payments p where p.host_id = p_host_id and p.currency = c.currency and p.status = 'succeeded' and p.created_at between p_from and p_to), 0)
      + coalesce((select sum(z.plat_disc) from confirmed_zero_net_bookings z where z.currency = c.currency), 0)
    )::bigint,
    coalesce((select sum(p.platform_fee_cents) from public.payments p where p.host_id = p_host_id and p.currency = c.currency and p.status = 'succeeded' and p.created_at between p_from and p_to), 0)::bigint,
    coalesce((select sum(f.fee_amount_cents) from public.offline_platform_fee_records f where f.host_id = p_host_id and f.currency = c.currency and f.status = 'accrued' and f.recorded_at between p_from and p_to), 0)::bigint,
    coalesce((select sum(f.fee_amount_cents) from public.offline_platform_fee_records f where f.host_id = p_host_id and f.currency = c.currency and f.status = 'settled' and f.recorded_at between p_from and p_to), 0)::bigint,
    coalesce((select sum(r.amount_cents) from public.refunds r where r.host_id = p_host_id and r.currency = c.currency and r.status = 'succeeded' and r.created_at between p_from and p_to), 0)::bigint
  from currencies c;
end;
$$;

-- Scoped participant viewer for awaiting manual Cash/PayID instructions (never leaks Stripe account IDs).
create or replace function public.get_booking_manual_payment_instructions(p_booking_id bigint)
returns table (
  booking_reference           text,
  amount_due_cents            integer,
  currency                    char(3),
  payment_method              public.payment_method,
  payid_identifier_type       public.payid_identifier_type,
  payid_identifier            text,
  payid_account_name          text,
  manual_payment_instructions text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
begin
  if v_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  return query
  select
    b.booking_reference,
    p.amount_due_cents,
    p.currency,
    p.method,
    case when p.method = 'payid' then hpa.payid_identifier_type else null end,
    case when p.method = 'payid' then hpa.payid_identifier else null end,
    case when p.method = 'payid' then hpa.payid_account_name else null end,
    hpa.manual_payment_instructions
  from public.bookings b
  join public.payments p on p.booking_id = b.id and p.status = 'awaiting_manual_confirmation'
  join public.host_payment_accounts hpa on hpa.host_id = b.host_id
  where b.id = p_booking_id
    and b.user_id = v_user_id
    and b.status = 'awaiting_manual_confirmation';
end;
$$;

-- 5.10 Host Profile, Settings, Invitation Lifecycle, Member Lifecycle, Cancellation, Pass & Refund RPCs
create or replace function public.update_host_profile(
  p_host_id      bigint,
  p_name         text default null,
  p_handle       text default null,
  p_description  text default null,
  p_city         text default null,
  p_suburb       text default null,
  p_street_addr  text default null,
  p_website      text default null,
  p_instagram    text default null,
  p_public_email text default null,
  p_logo_path    text default null,
  p_clear_logo   boolean default false,
  p_cover_path   text default null,
  p_clear_cover  boolean default false
)
returns public.public_hosts
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_host    public.hosts;
begin
  if v_user_id is null or not private.has_host_permission(p_host_id, 'profile.edit') then
    raise exception 'Permission denied.' using errcode = '42501';
  end if;

  update public.hosts
  set
    name               = coalesce(nullif(trim(p_name), ''), name),
    handle             = coalesce(nullif(lower(trim(p_handle)), ''), handle),
    description        = coalesce(trim(p_description), description),
    city               = coalesce(trim(p_city), city),
    suburb             = coalesce(trim(p_suburb), suburb),
    street_address     = coalesce(trim(p_street_addr), street_address),
    website            = coalesce(trim(p_website), website),
    instagram          = coalesce(trim(p_instagram), instagram),
    public_email       = coalesce(lower(trim(p_public_email)), public_email),
    logo_storage_path  = case when p_clear_logo then null else coalesce(p_logo_path, logo_storage_path) end,
    cover_storage_path = case when p_clear_cover then null else coalesce(p_cover_path, cover_storage_path) end
  where id = p_host_id
  returning * into v_host;

  if not found then
    raise exception 'Host not found.' using errcode = 'P0002';
  end if;

  insert into public.host_audit_logs (
    host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary
  )
  values (
    p_host_id, 'user', v_user_id, 'host.profile_updated', 'host',
    v_host.public_id::text, 'Updated public profile'
  );

  return (select ph from public.public_hosts ph where ph.id = p_host_id);
end;
$$;

create or replace function public.update_host_settings(
  p_host_id        bigint,
  p_host_type      public.host_type default null,
  p_activity_focus public.activity_focus default null,
  p_color          public.host_color default null,
  p_timezone       text default null
)
returns public.public_hosts
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_host    public.hosts;
begin
  if v_user_id is null or not private.has_host_permission(p_host_id, 'settings.edit') then
    raise exception 'Permission denied.' using errcode = '42501';
  end if;

  update public.hosts
  set
    host_type      = coalesce(p_host_type, host_type),
    activity_focus = coalesce(p_activity_focus, activity_focus),
    color          = coalesce(p_color, color),
    timezone       = coalesce(nullif(trim(p_timezone), ''), timezone)
  where id = p_host_id
  returning * into v_host;

  if not found then
    raise exception 'Host not found.' using errcode = 'P0002';
  end if;

  insert into public.host_audit_logs (
    host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary
  )
  values (
    p_host_id, 'user', v_user_id, 'host.settings_updated', 'host',
    v_host.public_id::text, 'Updated host settings'
  );

  return (select ph from public.public_hosts ph where ph.id = p_host_id);
end;
$$;

create or replace function public.revoke_invitation(
  p_host_id       bigint,
  p_invitation_id bigint
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_inv     public.host_invitations;
begin
  if v_user_id is null or not private.has_host_permission(p_host_id, 'team.invite') then
    raise exception 'Permission denied.' using errcode = '42501';
  end if;

  select * into v_inv
  from public.host_invitations
  where id = p_invitation_id and host_id = p_host_id
  for update;

  if not found then
    raise exception 'Invitation not found.' using errcode = 'P0002';
  end if;
  if v_inv.status <> 'pending' or v_inv.expires_at <= now() then
    raise exception 'Only pending invitations can be revoked.' using errcode = 'P0001';
  end if;

  update public.host_invitations
  set status = 'revoked', responded_at = now(), responded_by = v_user_id
  where id = v_inv.id;

  insert into public.host_audit_logs (
    host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary
  )
  values (
    p_host_id, 'user', v_user_id, 'invitation.revoked', 'host_invitation',
    v_inv.id::text, 'Revoked invitation for ' || v_inv.email
  );
end;
$$;

create or replace function public.review_invitation(p_token_hash text)
returns table (
  kind                text,
  masked_email        text,
  status              public.invitation_status,
  role                public.invitable_role,
  host_id             bigint,
  host_handle         text,
  host_name           text,
  invited_by_name     text,
  created_at          timestamptz,
  expires_at          timestamptz,
  existing_membership public.membership_status
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id  uuid := (select auth.uid());
  v_email    text := private.current_user_verified_email();
  v_inv      public.host_invitations;
  v_host     public.hosts;
  v_inviter  text;
  v_existing public.membership_status;
  v_local    text;
  v_domain   text;
  v_eff      public.invitation_status;
begin
  if v_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  select * into v_inv from public.host_invitations where token_hash = p_token_hash;
  if not found then
    raise exception 'This invitation link is not valid.' using errcode = 'P0002';
  end if;

  if v_email is null or lower(v_inv.email) <> v_email then
    v_local := split_part(v_inv.email, '@', 1);
    v_domain := split_part(v_inv.email, '@', 2);
    return query select
      'email_mismatch'::text,
      (left(v_local, 1) || '•••@' || v_domain),
      null::public.invitation_status, null::public.invitable_role,
      null::bigint, null::text, null::text, null::text,
      null::timestamptz, null::timestamptz, null::public.membership_status;
    return;
  end if;

  select * into v_host from public.hosts where id = v_inv.host_id;
  if not found then
    raise exception 'This invitation link is not valid.' using errcode = 'P0002';
  end if;

  select full_name into v_inviter from public.profiles where id = v_inv.invited_by;
  select m.status into v_existing
  from public.host_memberships m
  where m.host_id = v_inv.host_id and m.user_id = v_user_id and m.status <> 'removed';

  v_eff := case
    when v_inv.status = 'pending' and v_inv.expires_at <= now() then 'expired'::public.invitation_status
    else v_inv.status
  end;

  return query select
    'ok'::text, null::text, v_eff, v_inv.role,
    v_host.id, v_host.handle, v_host.name, coalesce(v_inviter, 'A Joinio member'),
    v_inv.created_at, v_inv.expires_at, v_existing;
end;
$$;

create or replace function public.decline_invitation(p_token_hash text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_email   text := private.current_user_verified_email();
  v_inv     public.host_invitations;
begin
  if v_user_id is null or v_email is null then
    raise exception 'Verified account required.' using errcode = '42501';
  end if;

  select * into v_inv from public.host_invitations where token_hash = p_token_hash for update;
  if not found then
    raise exception 'Invalid invitation link.' using errcode = 'P0002';
  end if;
  if lower(v_inv.email) <> v_email then
    raise exception 'This invitation was sent to a different email address.' using errcode = '42501';
  end if;
  if v_inv.status <> 'pending' or v_inv.expires_at <= now() then
    raise exception 'This invitation is no longer pending.' using errcode = 'P0001';
  end if;

  update public.host_invitations
  set status = 'declined', responded_at = now(), responded_by = v_user_id
  where id = v_inv.id;

  insert into public.host_audit_logs (
    host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary
  )
  values (
    v_inv.host_id, 'user', v_user_id, 'invitation.declined', 'host_invitation',
    v_inv.id::text, 'Declined invitation'
  );
end;
$$;

create or replace function public.set_member_status(
  p_host_id       bigint,
  p_membership_id bigint,
  p_status        public.membership_status
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id   uuid := (select auth.uid());
  v_target    public.host_memberships;
  v_owner_id  bigint;
  v_owner_uid uuid;
  v_name      text;
  v_owner_nm  text;
  v_held_pay  boolean := false;
begin
  if v_user_id is null or not private.has_host_permission(p_host_id, 'team.manage') then
    raise exception 'Permission denied.' using errcode = '42501';
  end if;

  -- Global lock order: hosts -> host_memberships (prevents deadlock with set_payment_settings_holder).
  perform 1 from public.hosts where id = p_host_id for update;

  select * into v_target
  from public.host_memberships
  where id = p_membership_id and host_id = p_host_id and status <> 'removed'
  for update;

  if not found then
    raise exception 'Team member not found.' using errcode = 'P0002';
  end if;
  if v_target.user_id = v_user_id or v_target.role = 'owner' then
    raise exception 'This membership status cannot be changed.' using errcode = '42501';
  end if;
  if v_target.status = p_status then
    return;
  end if;

  v_held_pay := v_target.is_payment_settings_holder;
  select full_name into v_name from public.profiles where id = v_target.user_id;

  if p_status = 'removed' and v_held_pay then
    select id, user_id into v_owner_id, v_owner_uid
    from public.host_memberships
    where host_id = p_host_id and role = 'owner' and status = 'active'
    for update;

    if not found then
      raise exception 'Active host Owner not found for payment settings fallback.' using errcode = 'P0002';
    end if;

    update public.host_memberships
    set status = 'removed', is_payment_settings_holder = false, removed_at = now()
    where id = v_target.id;

    update public.host_memberships
    set is_payment_settings_holder = true
    where id = v_owner_id;

    insert into public.host_audit_logs (
      host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary, metadata
    )
    values (
      p_host_id, 'user', v_user_id, 'member.removed', 'host_membership', v_target.id::text,
      coalesce(v_name, 'Member') || ' marked removed',
      jsonb_build_object('held_payment_settings', true, 'previous_status', v_target.status::text)
    );

    select full_name into v_owner_nm from public.profiles where id = v_owner_uid;
    insert into public.host_audit_logs (
      host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary, metadata
    )
    values (
      p_host_id, 'user', v_user_id, 'payments.holder_changed', 'host_membership',
      v_owner_id::text, 'Stripe settings returned to ' || coalesce(v_owner_nm, 'Owner'),
      jsonb_build_object(
        'previous_membership_id', v_target.id,
        'previous_user_id', v_target.user_id,
        'next_membership_id', v_owner_id,
        'next_user_id', v_owner_uid,
        'reason', 'member_removed_fallback'
      )
    );
  else
    update public.host_memberships
    set status = p_status,
        removed_at = case when p_status = 'removed' then now() else null end
    where id = v_target.id;

    insert into public.host_audit_logs (
      host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary, metadata
    )
    values (
      p_host_id, 'user', v_user_id,
      case p_status
        when 'suspended' then 'member.suspended'
        when 'active' then 'member.reactivated'
        else 'member.removed'
      end,
      'host_membership', v_target.id::text,
      coalesce(v_name, 'Member') || ' marked ' || p_status::text,
      case
        when v_held_pay and p_status = 'suspended' then
          jsonb_build_object('held_payment_settings', true, 'payment_settings_active', false)
        when v_held_pay and p_status = 'active' then
          jsonb_build_object('held_payment_settings', true, 'payment_settings_active', true)
        else '{}'::jsonb
      end
    );
  end if;
end;
$$;

create or replace function public.cancel_event(
  p_host_id  bigint,
  p_event_id bigint,
  p_reason   text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_event   public.events;
begin
  if v_user_id is null or not (
    private.has_host_permission(p_host_id, 'events.manage')
    or private.has_host_permission(p_host_id, 'schedule.manage')
  ) then
    raise exception 'Permission denied.' using errcode = '42501';
  end if;

  select * into v_event from public.events where id = p_event_id and host_id = p_host_id for update;
  if not found then
    raise exception 'Event not found.' using errcode = 'P0002';
  end if;
  if v_event.status = 'cancelled' then
    raise exception 'This event is already cancelled.' using errcode = 'P0001';
  end if;

  update public.events
  set status = 'cancelled', cancelled_at = now(), cancellation_reason = p_reason
  where id = v_event.id;

  insert into public.host_audit_logs (
    host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary
  )
  values (
    p_host_id, 'user', v_user_id, 'event.cancelled', 'event', v_event.public_id::text,
    'Cancelled event ' || v_event.title
  );
end;
$$;

create or replace function public.cancel_class_session(
  p_host_id    bigint,
  p_session_id bigint,
  p_reason     text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_cs      public.class_sessions;
  v_series  public.class_series;
begin
  if v_user_id is null or not (
    private.has_host_permission(p_host_id, 'classes.manage')
    or private.has_host_permission(p_host_id, 'schedule.manage')
  ) then
    raise exception 'Permission denied.' using errcode = '42501';
  end if;

  select * into v_cs from public.class_sessions where id = p_session_id and host_id = p_host_id for update;
  if not found then
    raise exception 'Class session not found.' using errcode = 'P0002';
  end if;
  if v_cs.status = 'cancelled' then
    raise exception 'This session is already cancelled.' using errcode = 'P0001';
  end if;
  if v_cs.starts_at <= now() then
    raise exception 'Cannot cancel a session that has already started.' using errcode = 'P0001';
  end if;

  select * into v_series from public.class_series where id = v_cs.class_series_id;

  update public.class_sessions
  set status = 'cancelled', cancelled_at = now(), cancellation_reason = p_reason
  where id = v_cs.id;

  insert into public.host_audit_logs (
    host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary
  )
  values (
    p_host_id, 'user', v_user_id, 'class_session.cancelled', 'class_session', v_cs.public_id::text,
    'Cancelled session for ' || coalesce(v_series.title, 'Class')
  );
end;
$$;

-- Cancel a booking (supports participant self-cancel or host 'bookings.manage' cancel, and host-configurable class credit restore/forfeit).
create or replace function public.cancel_booking(
  p_booking_id     bigint,
  p_reason         text default null,
  p_forfeit_credit boolean default false
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id         uuid := (select auth.uid());
  v_b               public.bookings;
  v_cs              public.class_sessions;
  v_series          public.class_series;
  v_is_host_mgr     boolean;
  v_qty             integer := 0;
  v_item            record;
  v_pass            public.participant_class_passes;
  v_new_bal         integer;
  v_forfeit_applied boolean := false;
begin
  if v_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  select * into v_b from public.bookings where id = p_booking_id;
  if not found then
    raise exception 'Booking not found.' using errcode = 'P0002';
  end if;

  v_is_host_mgr := private.has_host_permission(v_b.host_id, 'bookings.manage');
  if v_b.user_id <> v_user_id and not v_is_host_mgr then
    raise exception 'Booking not found.' using errcode = 'P0002';
  end if;

  -- Global lock order: events/event_ticket_types or class_sessions -> participant_class_passes -> bookings.
  if v_b.target_kind = 'event' then
    perform 1 from public.events where id = v_b.event_id for update;
    perform 1 from public.event_ticket_types tt
      where tt.id in (select ticket_type_id from public.booking_items where booking_id = v_b.id)
      order by tt.id asc
      for update;
  else
    select * into v_cs from public.class_sessions where id = v_b.class_session_id for update;
    select * into v_series from public.class_series where id = v_cs.class_series_id;
    perform 1 from public.participant_class_passes p
      where p.id in (
        select bi.class_pass_id from public.booking_items bi
        where bi.booking_id = v_b.id and bi.class_pass_id is not null
      )
      order by p.id asc
      for update;
  end if;

  select * into v_b from public.bookings where id = p_booking_id for update;
  if v_b.status in ('cancelled', 'expired') then
    raise exception 'Booking is already %.', v_b.status using errcode = 'P0001';
  end if;

  if v_b.target_kind = 'event' then
    if not v_is_host_mgr and exists (
      select 1 from public.events e where e.id = v_b.event_id and e.starts_at <= now()
    ) then
      raise exception 'Cannot cancel after the event has started.' using errcode = 'P0001';
    end if;
    select coalesce(sum(quantity), 0)::integer into v_qty from public.booking_items where booking_id = v_b.id;
    update public.event_ticket_types tt
    set quantity_allocated = greatest(0, tt.quantity_allocated - sub.q)
    from (select ticket_type_id, sum(quantity)::integer as q from public.booking_items where booking_id = v_b.id group by 1) sub
    where tt.id = sub.ticket_type_id;

    update public.events set total_allocated = greatest(0, total_allocated - v_qty) where id = v_b.event_id;
  else
    if not v_is_host_mgr and v_cs.starts_at <= now() then
      raise exception 'Cannot cancel after the class has started.' using errcode = 'P0001';
    end if;
    update public.class_sessions set spots_allocated = greatest(0, spots_allocated - 1) where id = v_b.class_session_id;
  end if;

  -- Issue 5: Participants cannot spoof p_forfeit_credit; evaluate host-configured series cutoff if set, or host override.
  if v_is_host_mgr then
    v_forfeit_applied := p_forfeit_credit;
  elsif v_series.id is not null
     and v_series.late_cancel_forfeits_credit
     and v_series.late_cancel_cutoff_minutes is not null
     and now() >= (v_cs.starts_at - make_interval(mins => v_series.late_cancel_cutoff_minutes)) then
    v_forfeit_applied := true;
  end if;

  for v_item in
    select * from public.booking_items where booking_id = v_b.id and settlement_method = 'class_credit'
  loop
    select * into v_pass from public.participant_class_passes where id = v_item.class_pass_id;
    if found and not v_forfeit_applied and v_pass.status in ('active', 'exhausted')
       and (v_pass.expires_at is null or v_pass.expires_at > now()) then
      v_new_bal := least(v_pass.credits_granted, v_pass.credits_remaining_cached + v_item.credit_cost_snapshot);
      update public.participant_class_passes
      set credits_remaining_cached = v_new_bal,
          status = 'active'
      where id = v_pass.id;

      insert into public.class_credit_ledger_entries (
        class_pass_id, host_id, user_id, entry_type, credits_delta, balance_after,
        booking_item_id, actor_user_id, idempotency_key, reason
      )
      values (
        v_pass.id, v_pass.host_id, v_pass.user_id,
        case when v_is_host_mgr and v_b.user_id <> v_user_id then 'restore_host_cancelled'::public.credit_ledger_entry_type else 'restore_cancellation'::public.credit_ledger_entry_type end,
        v_item.credit_cost_snapshot, v_new_bal, v_item.id, v_user_id,
        'restore_' || v_item.id::text, coalesce(p_reason, 'Booking cancelled')
      )
      on conflict (idempotency_key) do nothing;
    end if;
  end loop;

  update public.bookings
  set status = 'cancelled',
      hold_expires_at = null,
      cancelled_at = now(),
      cancelled_by_user_id = v_user_id,
      cancellation_reason = p_reason
  where id = v_b.id;

  update public.payments
  set status = 'cancelled'
  where booking_id = v_b.id
    and status in ('initiated', 'pending_customer_action', 'awaiting_manual_confirmation');

  update public.discount_codes dc
  set redemptions_count = greatest(0, dc.redemptions_count - 1)
  from public.discount_redemptions dr
  where dr.booking_id = v_b.id and dr.status = 'held' and dc.id = dr.discount_code_id;

  update public.discount_redemptions set status = 'reversed' where booking_id = v_b.id and status = 'held';
end;
$$;

create or replace function public.purchase_class_pass(
  p_pass_product_id bigint,
  p_payment_method  public.payment_method default null,
  p_expires_at      timestamptz default null,
  p_idempotency_key text default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id     uuid := (select auth.uid());
  v_prod        public.class_pass_products;
  v_host_status public.host_status;
  v_pass_id     bigint;
  v_acct        public.host_payment_accounts;
  v_expiry      timestamptz;
begin
  if v_user_id is null then
    raise exception 'Please sign in to purchase a pass.' using errcode = '42501';
  end if;

  if p_idempotency_key is not null then
    select p.class_pass_id into v_pass_id
    from public.payments p
    where p.idempotency_key = p_idempotency_key and p.user_id = v_user_id;
    if v_pass_id is not null then
      return v_pass_id;
    end if;
  end if;

  select * into v_prod from public.class_pass_products where id = p_pass_product_id and is_active;
  if not found then
    raise exception 'Class pass product not found.' using errcode = 'P0002';
  end if;

  select status into v_host_status from public.hosts where id = v_prod.host_id;
  if v_host_status <> 'active' then
    raise exception 'Host is not currently accepting pass purchases.' using errcode = 'P0001';
  end if;

  if exists (
    select 1
    from public.host_participant_restrictions r
    where r.host_id = v_prod.host_id
      and r.user_id = v_user_id
      and r.status = 'active'
      and (r.ends_at is null or r.ends_at > now())
      and (
        r.restriction_type = 'booking_blocked'
        or (r.restriction_type in ('manual_payment_blocked', 'prepayment_required') and p_payment_method in ('cash', 'payid'))
      )
  ) then
    raise exception 'Purchasing with this host is currently restricted.' using errcode = '42501';
  end if;

  v_expiry := coalesce(
    p_expires_at,
    case when v_prod.validity_days is not null then now() + make_interval(days => v_prod.validity_days) else null end
  );

  if v_prod.price_cents = 0 then
    insert into public.participant_class_passes (
      user_id, host_id, pass_product_id, pass_title_snapshot,
      credits_granted, credits_remaining_cached, status, activated_at, expires_at
    )
    values (
      v_user_id, v_prod.host_id, v_prod.id, v_prod.title,
      v_prod.credits_total, v_prod.credits_total, 'active', now(), v_expiry
    )
    returning id into v_pass_id;

    insert into public.class_credit_ledger_entries (
      class_pass_id, host_id, user_id, entry_type, credits_delta, balance_after,
      actor_user_id, idempotency_key, reason
    )
    values (
      v_pass_id, v_prod.host_id, v_user_id, 'grant_purchase',
      v_prod.credits_total, v_prod.credits_total, v_user_id,
      coalesce(p_idempotency_key, 'free_grant_' || v_pass_id::text),
      'Acquired ' || v_prod.title
    );
  else
    if p_payment_method is null then
      raise exception 'Payment method required for paid class passes.' using errcode = '22023';
    end if;

    select * into v_acct from public.host_payment_accounts where host_id = v_prod.host_id;
    if p_payment_method = 'stripe_card' and (v_acct.id is null or not v_acct.charges_enabled or v_acct.stripe_account_id is null) then
      raise exception 'Host Stripe Connect account is not ready.' using errcode = 'P0001';
    end if;
    if p_payment_method = 'cash' and not coalesce(v_acct.cash_enabled, false) then
      raise exception 'Cash payments are not enabled by this host.' using errcode = '22023';
    end if;
    if p_payment_method = 'payid' and not coalesce(v_acct.payid_enabled, false) then
      raise exception 'PayID payments are not enabled by this host.' using errcode = '22023';
    end if;

    insert into public.participant_class_passes (
      user_id, host_id, pass_product_id, pass_title_snapshot,
      credits_granted, credits_remaining_cached, status, expires_at
    )
    values (
      v_user_id, v_prod.host_id, v_prod.id, v_prod.title,
      v_prod.credits_total, 0, 'pending_payment', p_expires_at
    )
    returning id into v_pass_id;

    insert into public.payments (
      host_id, user_id, class_pass_id, method, status, currency,
      gross_subtotal_cents, amount_due_cents, platform_fee_cents,
      stripe_connected_account_id, idempotency_key
    )
    values (
      v_prod.host_id, v_user_id, v_pass_id, p_payment_method,
      case when p_payment_method = 'stripe_card' then 'initiated'::public.payment_status else 'awaiting_manual_confirmation'::public.payment_status end,
      v_prod.currency, v_prod.price_cents, v_prod.price_cents, 0,
      case when p_payment_method = 'stripe_card' then v_acct.stripe_account_id else null end,
      coalesce(p_idempotency_key, 'pass_pay_' || gen_random_uuid()::text)
    );
  end if;

  return v_pass_id;
end;
$$;

create or replace function public.adjust_class_credits(
  p_host_id         bigint,
  p_class_pass_id   bigint,
  p_delta           integer,
  p_reason          text,
  p_idempotency_key text default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_pass    public.participant_class_passes;
  v_next    integer;
begin
  if v_user_id is null or not private.has_host_permission(p_host_id, 'passes.manage') then
    raise exception 'Permission denied.' using errcode = '42501';
  end if;
  if p_delta = 0 then
    raise exception 'Credit adjustment cannot be zero.' using errcode = '22023';
  end if;

  select * into v_pass
  from public.participant_class_passes
  where id = p_class_pass_id and host_id = p_host_id
  for update;

  if not found then
    raise exception 'Class pass not found.' using errcode = 'P0002';
  end if;

  v_next := v_pass.credits_remaining_cached + p_delta;
  if v_next < 0 or v_next > v_pass.credits_granted then
    raise exception 'Adjusted balance must stay within [0, credits_granted].' using errcode = '23514';
  end if;

  update public.participant_class_passes
  set credits_remaining_cached = v_next,
      status = case when v_next = 0 then 'exhausted'::public.class_pass_status else 'active'::public.class_pass_status end
  where id = v_pass.id;

  insert into public.class_credit_ledger_entries (
    class_pass_id, host_id, user_id, entry_type, credits_delta, balance_after,
    actor_user_id, idempotency_key, reason
  )
  values (
    v_pass.id, p_host_id, v_pass.user_id, 'manual_adjustment',
    p_delta, v_next, v_user_id, p_idempotency_key, p_reason
  );

  insert into public.host_audit_logs (
    host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary, metadata
  )
  values (
    p_host_id, 'user', v_user_id, 'pass.credits_adjusted', 'participant_class_pass',
    v_pass.public_id::text, 'Adjusted pass balance by ' || p_delta::text,
    jsonb_build_object('delta', p_delta, 'balance_after', v_next, 'reason', p_reason)
  );

  return v_next;
end;
$$;

create or replace function public.record_refund_request(
  p_host_id             bigint,
  p_payment_id          bigint,
  p_amount_cents        integer,
  p_refund_method       public.refund_method,
  p_reason              public.refund_reason,
  p_reason_detail       text default null,
  p_fee_refund_cents    integer default 0,
  p_credits_to_clawback integer default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id         uuid := (select auth.uid());
  v_pay_meta        public.payments;
  v_pay             public.payments;
  v_pass            public.participant_class_passes;
  v_prod            public.class_pass_products;
  v_already         integer := 0;
  v_fee_already     integer := 0;
  v_refund_id       bigint;
  v_clawback_target integer;
  v_new_bal         integer;
begin
  if v_user_id is null or not private.has_host_permission(p_host_id, 'refunds.manage') then
    raise exception 'Permission denied.' using errcode = '42501';
  end if;

  -- Global lock order: lookup without locks, then lock participant_class_passes -> payments -> refunds.
  select * into v_pay_meta
  from public.payments
  where id = p_payment_id and host_id = p_host_id;

  if not found then
    raise exception 'Payment not found.' using errcode = 'P0002';
  end if;

  if v_pay_meta.class_pass_id is not null then
    select * into v_pass
    from public.participant_class_passes
    where id = v_pay_meta.class_pass_id and host_id = p_host_id
    for update;
    select * into v_prod from public.class_pass_products where id = v_pass.pass_product_id;
  end if;

  select * into v_pay
  from public.payments
  where id = p_payment_id and host_id = p_host_id
  for update;

  if v_pay.status <> 'succeeded' then
    raise exception 'Only succeeded payments can be refunded.' using errcode = 'P0001';
  end if;
  if p_refund_method = 'stripe_refund' and v_pay.method <> 'stripe_card' then
    raise exception 'Stripe refund method applies only to Stripe card payments.' using errcode = '22023';
  end if;
  if p_refund_method in ('manual_cash', 'manual_payid') and v_pay.method = 'stripe_card' then
    raise exception 'Stripe card payments must use Stripe refunds.' using errcode = '22023';
  end if;
  if p_amount_cents is null or p_amount_cents <= 0 then
    raise exception 'Refund amount must be positive.' using errcode = '22023';
  end if;
  if p_fee_refund_cents is null or p_fee_refund_cents < 0 then
    raise exception 'Fee refund amount cannot be negative.' using errcode = '22023';
  end if;

  select
    coalesce(sum(r.amount_cents), 0)::integer,
    coalesce(sum(r.platform_fee_refunded_cents), 0)::integer
  into v_already, v_fee_already
  from public.refunds r
  where r.payment_id = v_pay.id
    and r.status in ('requested', 'pending_provider', 'succeeded');

  if v_already + p_amount_cents > v_pay.amount_captured_cents then
    raise exception 'Refund exceeds captured payment amount.' using errcode = '23514';
  end if;
  if v_fee_already + p_fee_refund_cents > v_pay.platform_fee_cents then
    raise exception 'Fee refund exceeds collected platform fee.' using errcode = '23514';
  end if;

  if v_pay.class_pass_id is not null then
    if p_reason in ('customer_cancelled', 'goodwill') then
      if v_prod.allow_refunds = false then
        raise exception 'This host class-pass product does not allow discretionary refunds.' using errcode = '42501';
      end if;
      if v_pass.credits_remaining_cached < v_pass.credits_granted and v_prod.allow_partial_use_refund = false then
        raise exception 'Host policy prohibits partial-use refunds on this class pass.' using errcode = 'P0001';
      end if;
    end if;

    if p_credits_to_clawback is not null then
      if p_credits_to_clawback < 0 or p_credits_to_clawback > v_pass.credits_remaining_cached then
        raise exception 'Requested credit clawback must stay within [0, %].', v_pass.credits_remaining_cached using errcode = '23514';
      end if;
      v_clawback_target := p_credits_to_clawback;
    elsif v_already + p_amount_cents = v_pay.amount_captured_cents then
      v_clawback_target := v_pass.credits_remaining_cached;
    else
      -- Partial monetary refund without universal pro-rata math: do not auto-deduct credits unless host specifies p_credits_to_clawback.
      v_clawback_target := 0;
    end if;
  end if;

  insert into public.refunds (
    host_id, payment_id, booking_id, class_pass_id, requested_by_user_id,
    refund_method, status, amount_cents, platform_fee_refunded_cents,
    credits_clawback_requested, currency, reason, reason_detail, processed_at
  )
  values (
    p_host_id, v_pay.id, v_pay.booking_id, v_pay.class_pass_id, v_user_id,
    p_refund_method,
    case when p_refund_method = 'stripe_refund' then 'requested'::public.refund_status else 'succeeded'::public.refund_status end,
    p_amount_cents, p_fee_refund_cents,
    v_clawback_target, v_pay.currency, p_reason, p_reason_detail,
    case when p_refund_method <> 'stripe_refund' then now() else null end
  )
  returning id into v_refund_id;

  -- Manual Cash/PayID refund succeeds immediately: apply pass credit clawback & refunded status atomically.
  if v_pay.class_pass_id is not null and p_refund_method <> 'stripe_refund' then
    v_new_bal := greatest(0, v_pass.credits_remaining_cached - coalesce(v_clawback_target, 0));
    if coalesce(v_clawback_target, 0) > 0 then
      insert into public.class_credit_ledger_entries (
        class_pass_id, host_id, user_id, entry_type, credits_delta, balance_after,
        payment_id, actor_user_id, idempotency_key, reason
      )
      values (
        v_pass.id, p_host_id, v_pass.user_id, 'refund_clawback',
        -v_clawback_target, v_new_bal, v_pay.id, v_user_id,
        'clawback_' || v_refund_id::text, coalesce(p_reason_detail, 'Manual pass refund')
      )
      on conflict (idempotency_key) do nothing;
    end if;

    update public.participant_class_passes
    set credits_remaining_cached = v_new_bal,
        status = case
          when (v_already + p_amount_cents >= v_pay.amount_captured_cents) or v_new_bal = 0 then 'refunded'::public.class_pass_status
          else status
        end
    where id = v_pass.id;
  end if;

  insert into public.host_audit_logs (
    host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary, metadata
  )
  values (
    p_host_id, 'user', v_user_id, 'refund.recorded', 'refund',
    v_refund_id::text, 'Recorded refund of ' || p_amount_cents::text || ' ' || v_pay.currency,
    jsonb_build_object('payment_id', v_pay.id, 'method', p_refund_method::text, 'credits_clawback', coalesce(v_clawback_target, 0))
  );

  return v_refund_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. Strict RPC Execution Grants
-- -----------------------------------------------------------------------------

revoke execute on function public.create_host(text, text, public.host_type, public.activity_focus, text, text, text) from public, anon;
revoke execute on function public.update_host_profile(bigint, text, text, text, text, text, text, text, text, text, text, boolean, text, boolean) from public, anon;
revoke execute on function public.update_host_settings(bigint, public.host_type, public.activity_focus, public.host_color, text) from public, anon;
revoke execute on function public.get_host_workspace(text) from public, anon;
revoke execute on function public.follow_host(text) from public, anon;
revoke execute on function public.unfollow_host(text) from public, anon;
revoke execute on function public.get_host_members(bigint) from public, anon;
revoke execute on function public.change_member_access(bigint, bigint, public.invitable_role, text[]) from public, anon;
revoke execute on function public.set_member_status(bigint, bigint, public.membership_status) from public, anon;
revoke execute on function public.set_payment_settings_holder(bigint, bigint) from public, anon;
revoke execute on function public.create_invitation(bigint, text, public.invitable_role, text, interval) from public, anon;
revoke execute on function public.revoke_invitation(bigint, bigint) from public, anon;
revoke execute on function public.review_invitation(text) from public, anon;
revoke execute on function public.accept_invitation(text) from public, anon;
revoke execute on function public.decline_invitation(text) from public, anon;
revoke execute on function public.cancel_event(bigint, bigint, text) from public, anon;
revoke execute on function public.cancel_class_session(bigint, bigint, text) from public, anon;
revoke execute on function public.create_event_booking(bigint, jsonb, public.payment_method, text, timestamptz, text) from public, anon;
revoke execute on function public.create_class_booking(bigint, public.settlement_method, bigint, timestamptz, text) from public, anon;
revoke execute on function public.cancel_booking(bigint, text, boolean) from public, anon;
revoke execute on function public.confirm_manual_payment(bigint, bigint, text) from public, anon;
revoke execute on function public.purchase_class_pass(bigint, public.payment_method, timestamptz, text) from public, anon;
revoke execute on function public.adjust_class_credits(bigint, bigint, integer, text, text) from public, anon;
revoke execute on function public.record_refund_request(bigint, bigint, integer, public.refund_method, public.refund_reason, text, integer, integer) from public, anon;
revoke execute on function public.record_booking_attendance(bigint, bigint, public.attendance_status, integer) from public, anon;
revoke execute on function public.get_host_financial_summary(bigint, timestamptz, timestamptz) from public, anon;
revoke execute on function public.get_booking_manual_payment_instructions(bigint) from public, anon;

grant execute on function public.create_host(text, text, public.host_type, public.activity_focus, text, text, text) to authenticated, service_role;
grant execute on function public.update_host_profile(bigint, text, text, text, text, text, text, text, text, text, text, boolean, text, boolean) to authenticated, service_role;
grant execute on function public.update_host_settings(bigint, public.host_type, public.activity_focus, public.host_color, text) to authenticated, service_role;
grant execute on function public.get_host_workspace(text) to authenticated, service_role;
grant execute on function public.follow_host(text) to authenticated, service_role;
grant execute on function public.unfollow_host(text) to authenticated, service_role;
grant execute on function public.get_host_members(bigint) to authenticated, service_role;
grant execute on function public.change_member_access(bigint, bigint, public.invitable_role, text[]) to authenticated, service_role;
grant execute on function public.set_member_status(bigint, bigint, public.membership_status) to authenticated, service_role;
grant execute on function public.set_payment_settings_holder(bigint, bigint) to authenticated, service_role;
grant execute on function public.create_invitation(bigint, text, public.invitable_role, text, interval) to authenticated, service_role;
grant execute on function public.revoke_invitation(bigint, bigint) to authenticated, service_role;
grant execute on function public.review_invitation(text) to authenticated, service_role;
grant execute on function public.accept_invitation(text) to authenticated, service_role;
grant execute on function public.decline_invitation(text) to authenticated, service_role;
grant execute on function public.cancel_event(bigint, bigint, text) to authenticated, service_role;
grant execute on function public.cancel_class_session(bigint, bigint, text) to authenticated, service_role;
grant execute on function public.create_event_booking(bigint, jsonb, public.payment_method, text, timestamptz, text) to authenticated, service_role;
grant execute on function public.create_class_booking(bigint, public.settlement_method, bigint, timestamptz, text) to authenticated, service_role;
grant execute on function public.cancel_booking(bigint, text, boolean) to authenticated, service_role;
grant execute on function public.confirm_manual_payment(bigint, bigint, text) to authenticated, service_role;
grant execute on function public.purchase_class_pass(bigint, public.payment_method, timestamptz, text) to authenticated, service_role;
grant execute on function public.adjust_class_credits(bigint, bigint, integer, text, text) to authenticated, service_role;
grant execute on function public.record_refund_request(bigint, bigint, integer, public.refund_method, public.refund_reason, text, integer, integer) to authenticated, service_role;
grant execute on function public.record_booking_attendance(bigint, bigint, public.attendance_status, integer) to authenticated, service_role;
grant execute on function public.get_host_financial_summary(bigint, timestamptz, timestamptz) to authenticated, service_role;
grant execute on function public.get_booking_manual_payment_instructions(bigint) to authenticated, service_role;

-- System / Worker RPCs strictly locked to service_role only.
revoke execute on function public.apply_stripe_webhook_event(text, text, text, text, boolean, jsonb) from public, anon, authenticated;
revoke execute on function public.release_expired_booking_holds(integer) from public, anon, authenticated;
grant execute on function public.apply_stripe_webhook_event(text, text, text, text, boolean, jsonb) to service_role;
grant execute on function public.release_expired_booking_holds(integer) to service_role;

commit;

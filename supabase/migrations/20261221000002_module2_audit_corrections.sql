-- =============================================================================
-- Joinio Forward Migration 0006: Module 2 Audit Corrections & Missing RPCs
--
-- Targeted fixes against existing 35-table baseline (zero table redesign):
--   1. Prevent duplicate active ticket type names per Event (case-insensitive)
--   2. Restrict private.propagate_series_capacity() to status = 'scheduled'
--      so cancelled/completed historical sessions are never mutated
--   3. Revoke direct EXECUTE on Module 2 trigger helpers from authenticated too
--   4. Fix partial-update silent clobbering in upsert_event_ticket_type and
--      upsert_class_series (NULL defaults + explicit clear flags)
--   5. Add missing public.unpublish_event(p_host_id, p_event_id) (blocks if
--      allocations or active/pending bookings exist)
--   6. Harden public.cancel_event to reject 'completed' events
--   7. Add missing single-slot RPCs: upsert_class_recurrence_slot and
--      deactivate_class_recurrence_slot; block slot edits on archived series
--   8. Harden public.set_class_series_status (reject NULL, skip no-op audit)
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Duplicate Active Ticket Type Guard (case-insensitive trimmed name)
-- -----------------------------------------------------------------------------
create unique index if not exists event_ticket_types_active_name_uidx
  on public.event_ticket_types (event_id, lower(trim(name)))
  where is_active;

-- -----------------------------------------------------------------------------
-- 2. Historical Session Integrity: propagate_series_capacity Only Touches Scheduled
-- -----------------------------------------------------------------------------
create or replace function private.propagate_series_capacity()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.class_sessions
  set effective_capacity = new.default_capacity
  where class_series_id = new.id
    and capacity_override is null
    and status = 'scheduled'
    and starts_at > now();
  return new;
end;
$$;

-- Tighten direct EXECUTE on Module 2 private trigger helpers (triggers invoke internally)
revoke execute on function private.enforce_event_capacity_from_event() from public, anon, authenticated;
revoke execute on function private.enforce_event_ticket_capacity() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 3. Fix upsert_event_ticket_type Partial-Update Clobbering
-- -----------------------------------------------------------------------------
drop function if exists public.upsert_event_ticket_type(
  bigint, bigint, bigint, text, text, integer, char, integer, integer, integer,
  boolean, timestamptz, timestamptz, integer, boolean
);

create or replace function public.upsert_event_ticket_type(
  p_host_id              bigint,
  p_event_id             bigint,
  p_ticket_type_id       bigint default null,
  p_name                 text default null,
  p_description          text default null,
  p_price_cents          integer default null,
  p_currency             char(3) default null,
  p_capacity             integer default null,
  p_min_per_order        integer default null,
  p_max_per_order        integer default null,
  p_is_active            boolean default null,
  p_sales_start_at       timestamptz default null,
  p_sales_end_at         timestamptz default null,
  p_sort_order           integer default null,
  p_clear_capacity       boolean default false,
  p_clear_max_per_order  boolean default false,
  p_clear_sales_start_at boolean default false,
  p_clear_sales_end_at   boolean default false
)
returns public.event_ticket_types
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id    uuid := (select auth.uid());
  v_event      public.events;
  v_tier       public.event_ticket_types;
  v_next_price integer;
  v_currency   char(3);
  v_next_name  text;
  v_next_act   boolean;
begin
  if v_user_id is null or not private.has_host_permission(p_host_id, 'tickets.manage') then
    raise exception 'Permission denied.' using errcode = '42501';
  end if;

  select * into v_event
  from public.events
  where id = p_event_id and host_id = p_host_id
  for update;

  if not found then
    raise exception 'Event not found.' using errcode = 'P0002';
  end if;
  if v_event.status in ('cancelled', 'completed') then
    raise exception 'Ticket types cannot be changed on cancelled or completed events.' using errcode = 'P0001';
  end if;

  if p_ticket_type_id is null then
    if p_name is null or char_length(trim(p_name)) = 0 then
      raise exception 'Ticket name is required.' using errcode = 'P0001';
    end if;

    v_next_price := coalesce(p_price_cents, 0);
    v_currency := coalesce(nullif(upper(trim(p_currency)), ''), case when v_next_price > 0 then 'AUD' else null end);
    v_next_name := trim(p_name);
    v_next_act := coalesce(p_is_active, true);

    if v_next_act and exists (
      select 1
      from public.event_ticket_types t
      where t.event_id = p_event_id
        and t.is_active
        and lower(trim(t.name)) = lower(v_next_name)
    ) then
      raise exception 'An active ticket type named "%" already exists for this event.', v_next_name
        using errcode = '23505';
    end if;

    insert into public.event_ticket_types (
      event_id, name, description, sort_order, price_cents, currency,
      capacity, min_per_order, max_per_order, sales_start_at, sales_end_at, is_active
    )
    values (
      p_event_id, v_next_name, coalesce(p_description, ''), coalesce(p_sort_order, 0),
      v_next_price, v_currency, p_capacity, coalesce(p_min_per_order, 1), p_max_per_order,
      p_sales_start_at, p_sales_end_at, v_next_act
    )
    returning * into v_tier;
  else
    select * into v_tier
    from public.event_ticket_types
    where id = p_ticket_type_id and event_id = p_event_id
    for update;

    if not found then
      raise exception 'Ticket type not found.' using errcode = 'P0002';
    end if;

    v_next_name := coalesce(nullif(trim(p_name), ''), v_tier.name);
    v_next_act := coalesce(p_is_active, v_tier.is_active);
    v_next_price := coalesce(p_price_cents, v_tier.price_cents);
    v_currency := coalesce(nullif(upper(trim(p_currency)), ''), v_tier.currency, case when v_next_price > 0 then 'AUD' else null end);

    if v_next_act and exists (
      select 1
      from public.event_ticket_types t
      where t.event_id = p_event_id
        and t.id <> v_tier.id
        and t.is_active
        and lower(trim(t.name)) = lower(v_next_name)
    ) then
      raise exception 'An active ticket type named "%" already exists for this event.', v_next_name
        using errcode = '23505';
    end if;

    update public.event_ticket_types
    set
      name           = v_next_name,
      description    = coalesce(p_description, description),
      sort_order     = coalesce(p_sort_order, sort_order),
      price_cents    = v_next_price,
      currency       = v_currency,
      capacity       = case when p_clear_capacity then null else coalesce(p_capacity, capacity) end,
      min_per_order  = coalesce(p_min_per_order, min_per_order),
      max_per_order  = case when p_clear_max_per_order then null else coalesce(p_max_per_order, max_per_order) end,
      sales_start_at = case when p_clear_sales_start_at then null else coalesce(p_sales_start_at, sales_start_at) end,
      sales_end_at   = case when p_clear_sales_end_at then null else coalesce(p_sales_end_at, sales_end_at) end,
      is_active      = v_next_act
    where id = v_tier.id
    returning * into v_tier;
  end if;

  insert into public.host_audit_logs (
    host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary
  )
  values (
    p_host_id, 'user', v_user_id, 'ticket_type.upserted', 'event_ticket_type',
    v_tier.public_id::text, left('Saved ticket type ' || v_tier.name || ' for ' || v_event.title, 240)
  );

  return v_tier;
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. Add Missing public.unpublish_event & Harden public.cancel_event
-- -----------------------------------------------------------------------------
create or replace function public.unpublish_event(
  p_host_id  bigint,
  p_event_id bigint
)
returns public.events
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_event   public.events;
begin
  if v_user_id is null or not private.has_host_permission(p_host_id, 'events.manage') then
    raise exception 'Permission denied.' using errcode = '42501';
  end if;

  select * into v_event
  from public.events
  where id = p_event_id and host_id = p_host_id
  for update;

  if not found then
    raise exception 'Event not found.' using errcode = 'P0002';
  end if;
  if v_event.status <> 'published' then
    raise exception 'Only published events can be moved back to draft.' using errcode = 'P0001';
  end if;
  if v_event.total_allocated > 0 or exists (
    select 1
    from public.bookings b
    where b.event_id = v_event.id
      and b.status in ('pending_payment', 'awaiting_manual_confirmation', 'confirmed')
  ) then
    raise exception 'Cannot unpublish an event that has active or pending bookings. Cancel the event instead.'
      using errcode = 'P0001';
  end if;

  update public.events
  set status = 'draft'
  where id = v_event.id
  returning * into v_event;

  insert into public.host_audit_logs (
    host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary
  )
  values (
    p_host_id, 'user', v_user_id, 'event.unpublished', 'event',
    v_event.public_id::text, left('Unpublished event ' || v_event.title, 240)
  );

  return v_event;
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
  if v_event.status = 'completed' then
    raise exception 'Completed events cannot be cancelled.' using errcode = 'P0001';
  end if;
  if nullif(trim(p_reason), '') is null then
    raise exception 'Cancellation reason is required.' using errcode = '22023';
  end if;

  update public.events
  set status = 'cancelled', cancelled_at = now(), cancellation_reason = trim(p_reason)
  where id = v_event.id;

  insert into public.host_audit_logs (
    host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary
  )
  values (
    p_host_id, 'user', v_user_id, 'event.cancelled', 'event', v_event.public_id::text,
    left('Cancelled event ' || v_event.title, 240)
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. Fix upsert_class_series Partial-Update Clobbering
-- -----------------------------------------------------------------------------
drop function if exists public.upsert_class_series(
  bigint, bigint, smallint, text, text, text, text, integer, integer, text, text,
  text, text, boolean, public.recurrence_frequency, integer, date, date, integer,
  char, boolean, boolean
);

create or replace function public.upsert_class_series(
  p_host_id                  bigint,
  p_series_id                bigint default null,
  p_category_id              smallint default null,
  p_title                    text default null,
  p_description              text default null,
  p_image_storage_path       text default null,
  p_timezone                 text default null,
  p_default_duration_minutes integer default null,
  p_default_capacity         integer default null,
  p_default_location         text default null,
  p_default_leader           text default null,
  p_city                     text default null,
  p_suburb                   text default null,
  p_is_recurring             boolean default null,
  p_recurrence_frequency     public.recurrence_frequency default null,
  p_recurrence_interval      integer default null,
  p_series_starts_on         date default null,
  p_series_ends_on           date default null,
  p_drop_in_price_cents      integer default null,
  p_currency                 char(3) default null,
  p_clear_image              boolean default false,
  p_clear_capacity           boolean default false,
  p_clear_series_starts_on   boolean default false,
  p_clear_series_ends_on     boolean default false
)
returns public.class_series
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id     uuid := (select auth.uid());
  v_host        public.hosts;
  v_cat         public.categories;
  v_series      public.class_series;
  v_tz          text;
  v_next_price  integer;
  v_currency    char(3);
  v_is_rec      boolean;
  v_freq        public.recurrence_frequency;
  v_interval    integer;
begin
  if v_user_id is null or not private.has_host_permission(p_host_id, 'classes.manage') then
    raise exception 'Permission denied.' using errcode = '42501';
  end if;

  if p_image_storage_path is not null and p_image_storage_path ~* '^data:' then
    raise exception 'Use a Storage path instead of an inline base64 data payload.' using errcode = '22023';
  end if;

  select * into v_host from public.hosts where id = p_host_id;
  if not found or v_host.status <> 'active' then
    raise exception 'Active host not found.' using errcode = 'P0002';
  end if;

  if p_category_id is not null then
    select * into v_cat
    from public.categories
    where id = p_category_id and is_active and kind_scope in ('class', 'both');
    if not found then
      raise exception 'Select an active class category.' using errcode = 'P0001';
    end if;
  end if;

  if p_series_id is null then
    if p_category_id is null or p_title is null then
      raise exception 'Category and title are required for a class offering.' using errcode = 'P0001';
    end if;

    v_tz         := coalesce(nullif(trim(p_timezone), ''), v_host.timezone);
    v_is_rec     := coalesce(p_is_recurring, true);
    v_freq       := case when v_is_rec then coalesce(p_recurrence_frequency, 'weekly'::public.recurrence_frequency) else null end;
    v_interval   := case when v_is_rec then coalesce(p_recurrence_interval, 1) else null end;
    v_next_price := coalesce(p_drop_in_price_cents, 0);
    v_currency   := coalesce(nullif(upper(trim(p_currency)), ''), case when v_next_price > 0 then 'AUD' else null end);

    insert into public.class_series (
      host_id, category_id, title, description, image_storage_path,
      timezone, default_duration_minutes, default_capacity, default_location, default_leader,
      city, suburb, is_recurring, recurrence_frequency, recurrence_interval,
      series_starts_on, series_ends_on, drop_in_price_cents, currency, status, created_by
    )
    values (
      p_host_id, p_category_id, trim(p_title), coalesce(p_description, ''),
      case when p_clear_image then null else nullif(trim(p_image_storage_path), '') end,
      v_tz, coalesce(p_default_duration_minutes, 60), p_default_capacity,
      coalesce(trim(p_default_location), ''), coalesce(trim(p_default_leader), ''),
      coalesce(trim(p_city), ''), coalesce(trim(p_suburb), ''),
      v_is_rec, v_freq, v_interval,
      p_series_starts_on, p_series_ends_on, v_next_price, v_currency,
      'active', v_user_id
    )
    returning * into v_series;

    insert into public.host_audit_logs (
      host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary
    )
    values (
      p_host_id, 'user', v_user_id, 'class_series.created', 'class_series',
      v_series.public_id::text, left('Created class offering ' || v_series.title, 240)
    );

    return v_series;
  end if;

  select * into v_series
  from public.class_series
  where id = p_series_id and host_id = p_host_id
  for update;

  if not found then
    raise exception 'Class offering not found.' using errcode = 'P0002';
  end if;
  if v_series.status = 'archived' then
    raise exception 'Archived class offerings cannot be edited.' using errcode = 'P0001';
  end if;

  v_is_rec     := coalesce(p_is_recurring, v_series.is_recurring);
  v_next_price := coalesce(p_drop_in_price_cents, v_series.drop_in_price_cents);
  v_currency   := coalesce(nullif(upper(trim(p_currency)), ''), v_series.currency, case when v_next_price > 0 then 'AUD' else null end);

  update public.class_series
  set
    category_id              = coalesce(p_category_id, category_id),
    title                    = coalesce(nullif(trim(p_title), ''), title),
    description              = coalesce(p_description, description),
    image_storage_path       = case when p_clear_image then null else coalesce(nullif(trim(p_image_storage_path), ''), image_storage_path) end,
    timezone                 = coalesce(nullif(trim(p_timezone), ''), timezone),
    default_duration_minutes = coalesce(p_default_duration_minutes, default_duration_minutes),
    default_capacity         = case when p_clear_capacity then null else coalesce(p_default_capacity, default_capacity) end,
    default_location         = case when p_default_location is not null then trim(p_default_location) else default_location end,
    default_leader           = case when p_default_leader is not null then trim(p_default_leader) else default_leader end,
    city                     = case when p_city is not null then trim(p_city) else city end,
    suburb                   = case when p_suburb is not null then trim(p_suburb) else suburb end,
    is_recurring             = v_is_rec,
    recurrence_frequency     = case when v_is_rec then coalesce(p_recurrence_frequency, recurrence_frequency, 'weekly'::public.recurrence_frequency) else null end,
    recurrence_interval      = case when v_is_rec then coalesce(p_recurrence_interval, recurrence_interval, 1) else null end,
    series_starts_on         = case when p_clear_series_starts_on then null else coalesce(p_series_starts_on, series_starts_on) end,
    series_ends_on           = case when p_clear_series_ends_on then null else coalesce(p_series_ends_on, series_ends_on) end,
    drop_in_price_cents      = v_next_price,
    currency                 = v_currency
  where id = v_series.id
  returning * into v_series;

  insert into public.host_audit_logs (
    host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary
  )
  values (
    p_host_id, 'user', v_user_id, 'class_series.updated', 'class_series',
    v_series.public_id::text, left('Updated class offering ' || v_series.title, 240)
  );

  return v_series;
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. Harden set_class_series_status & replace_class_recurrence_slots;
--    Add Individual Slot RPCs (upsert_class_recurrence_slot, deactivate_class_recurrence_slot)
-- -----------------------------------------------------------------------------
create or replace function public.set_class_series_status(
  p_host_id   bigint,
  p_series_id bigint,
  p_status    public.class_series_status
)
returns public.class_series
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_series  public.class_series;
begin
  if v_user_id is null or not private.has_host_permission(p_host_id, 'classes.manage') then
    raise exception 'Permission denied.' using errcode = '42501';
  end if;
  if p_status is null then
    raise exception 'Class status is required.' using errcode = '22023';
  end if;

  select * into v_series
  from public.class_series
  where id = p_series_id and host_id = p_host_id
  for update;

  if not found then
    raise exception 'Class offering not found.' using errcode = 'P0002';
  end if;
  if v_series.status = p_status then
    return v_series;
  end if;

  update public.class_series
  set status = p_status
  where id = v_series.id
  returning * into v_series;

  insert into public.host_audit_logs (
    host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary
  )
  values (
    p_host_id, 'user', v_user_id, 'class_series.status_changed', 'class_series',
    v_series.public_id::text, left('Set class ' || v_series.title || ' status to ' || p_status::text, 240)
  );

  return v_series;
end;
$$;

create or replace function public.replace_class_recurrence_slots(
  p_host_id   bigint,
  p_series_id bigint,
  p_slots     jsonb
)
returns setof public.class_recurrence_slots
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_series  public.class_series;
  v_elem    jsonb;
  v_row     public.class_recurrence_slots;
begin
  if v_user_id is null or not private.has_host_permission(p_host_id, 'classes.manage') then
    raise exception 'Permission denied.' using errcode = '42501';
  end if;

  if p_slots is null or jsonb_typeof(p_slots) <> 'array' then
    raise exception 'Recurrence slots must be provided as a JSON array.' using errcode = '22023';
  end if;

  select * into v_series
  from public.class_series
  where id = p_series_id and host_id = p_host_id
  for update;

  if not found then
    raise exception 'Class offering not found.' using errcode = 'P0002';
  end if;
  if v_series.status = 'archived' then
    raise exception 'Archived class offerings cannot modify recurrence slots.' using errcode = 'P0001';
  end if;
  if not v_series.is_recurring and jsonb_array_length(p_slots) > 0 then
    raise exception 'Enable recurring schedule on the class before adding weekday slots.' using errcode = 'P0001';
  end if;

  -- Preserve historical slot IDs referenced by existing sessions; deactivate old active slots.
  update public.class_recurrence_slots
  set is_active = false
  where class_series_id = p_series_id
    and is_active;

  for v_elem in select value from jsonb_array_elements(p_slots)
  loop
    insert into public.class_recurrence_slots (
      class_series_id, day_of_week, local_start_time,
      duration_minutes_override, location_override, leader_override, is_active
    )
    values (
      p_series_id,
      (v_elem ->> 'day_of_week')::smallint,
      (v_elem ->> 'local_start_time')::time,
      nullif(v_elem ->> 'duration_minutes_override', '')::integer,
      nullif(trim(v_elem ->> 'location_override'), ''),
      nullif(trim(v_elem ->> 'leader_override'), ''),
      true
    )
    returning * into v_row;

    return next v_row;
  end loop;

  insert into public.host_audit_logs (
    host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary
  )
  values (
    p_host_id, 'user', v_user_id, 'class_slots.updated', 'class_series',
    v_series.public_id::text, left('Updated recurring slots for ' || v_series.title, 240)
  );
end;
$$;

create or replace function public.upsert_class_recurrence_slot(
  p_host_id                   bigint,
  p_series_id                 bigint,
  p_slot_id                   bigint default null,
  p_day_of_week               smallint default null,
  p_local_start_time          time default null,
  p_duration_minutes_override integer default null,
  p_location_override         text default null,
  p_leader_override           text default null,
  p_clear_duration_override   boolean default false,
  p_clear_location_override   boolean default false,
  p_clear_leader_override     boolean default false
)
returns public.class_recurrence_slots
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_series  public.class_series;
  v_slot    public.class_recurrence_slots;
begin
  if v_user_id is null or not private.has_host_permission(p_host_id, 'classes.manage') then
    raise exception 'Permission denied.' using errcode = '42501';
  end if;

  select * into v_series
  from public.class_series
  where id = p_series_id and host_id = p_host_id
  for update;

  if not found then
    raise exception 'Class offering not found.' using errcode = 'P0002';
  end if;
  if v_series.status = 'archived' then
    raise exception 'Archived class offerings cannot modify recurrence slots.' using errcode = 'P0001';
  end if;
  if not v_series.is_recurring then
    raise exception 'Enable recurring schedule on the class before adding or editing weekday slots.' using errcode = 'P0001';
  end if;

  if p_slot_id is null then
    if p_day_of_week is null or p_local_start_time is null then
      raise exception 'Weekday and local start time are required.' using errcode = 'P0001';
    end if;

    insert into public.class_recurrence_slots (
      class_series_id, day_of_week, local_start_time,
      duration_minutes_override, location_override, leader_override, is_active
    )
    values (
      p_series_id, p_day_of_week, p_local_start_time,
      p_duration_minutes_override,
      nullif(trim(p_location_override), ''),
      nullif(trim(p_leader_override), ''),
      true
    )
    returning * into v_slot;
  else
    select * into v_slot
    from public.class_recurrence_slots
    where id = p_slot_id and class_series_id = p_series_id
    for update;

    if not found then
      raise exception 'Recurrence slot not found.' using errcode = 'P0002';
    end if;
    if not v_slot.is_active then
      raise exception 'Inactive recurrence slots cannot be edited; add a new active slot instead.' using errcode = 'P0001';
    end if;

    update public.class_recurrence_slots
    set
      day_of_week               = coalesce(p_day_of_week, day_of_week),
      local_start_time          = coalesce(p_local_start_time, local_start_time),
      duration_minutes_override = case when p_clear_duration_override then null else coalesce(p_duration_minutes_override, duration_minutes_override) end,
      location_override         = case when p_clear_location_override then null else coalesce(nullif(trim(p_location_override), ''), location_override) end,
      leader_override           = case when p_clear_leader_override then null else coalesce(nullif(trim(p_leader_override), ''), leader_override) end
    where id = v_slot.id
    returning * into v_slot;
  end if;

  insert into public.host_audit_logs (
    host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary
  )
  values (
    p_host_id, 'user', v_user_id, 'class_slot.upserted', 'class_recurrence_slot',
    v_slot.id::text, left('Saved recurrence slot for ' || v_series.title, 240)
  );

  return v_slot;
end;
$$;

create or replace function public.deactivate_class_recurrence_slot(
  p_host_id   bigint,
  p_series_id bigint,
  p_slot_id   bigint
)
returns public.class_recurrence_slots
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_series  public.class_series;
  v_slot    public.class_recurrence_slots;
begin
  if v_user_id is null or not private.has_host_permission(p_host_id, 'classes.manage') then
    raise exception 'Permission denied.' using errcode = '42501';
  end if;

  select * into v_series
  from public.class_series
  where id = p_series_id and host_id = p_host_id
  for update;

  if not found then
    raise exception 'Class offering not found.' using errcode = 'P0002';
  end if;
  if v_series.status = 'archived' then
    raise exception 'Archived class offerings cannot modify recurrence slots.' using errcode = 'P0001';
  end if;

  select * into v_slot
  from public.class_recurrence_slots
  where id = p_slot_id and class_series_id = p_series_id
  for update;

  if not found then
    raise exception 'Recurrence slot not found.' using errcode = 'P0002';
  end if;
  if not v_slot.is_active then
    return v_slot;
  end if;

  update public.class_recurrence_slots
  set is_active = false
  where id = v_slot.id
  returning * into v_slot;

  insert into public.host_audit_logs (
    host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary
  )
  values (
    p_host_id, 'user', v_user_id, 'class_slot.deactivated', 'class_recurrence_slot',
    v_slot.id::text, left('Deactivated recurrence slot for ' || v_series.title, 240)
  );

  return v_slot;
end;
$$;

-- -----------------------------------------------------------------------------
-- 7. Explicit Execute Privileges (Fail-Closed to authenticated & service_role)
-- -----------------------------------------------------------------------------
revoke execute on function public.upsert_event_ticket_type(bigint, bigint, bigint, text, text, integer, char, integer, integer, integer, boolean, timestamptz, timestamptz, integer, boolean, boolean, boolean, boolean) from public, anon;
revoke execute on function public.unpublish_event(bigint, bigint) from public, anon;
revoke execute on function public.cancel_event(bigint, bigint, text) from public, anon;
revoke execute on function public.upsert_class_series(bigint, bigint, smallint, text, text, text, text, integer, integer, text, text, text, text, boolean, public.recurrence_frequency, integer, date, date, integer, char, boolean, boolean, boolean, boolean) from public, anon;
revoke execute on function public.set_class_series_status(bigint, bigint, public.class_series_status) from public, anon;
revoke execute on function public.replace_class_recurrence_slots(bigint, bigint, jsonb) from public, anon;
revoke execute on function public.upsert_class_recurrence_slot(bigint, bigint, bigint, smallint, time, integer, text, text, boolean, boolean, boolean) from public, anon;
revoke execute on function public.deactivate_class_recurrence_slot(bigint, bigint, bigint) from public, anon;

grant execute on function public.upsert_event_ticket_type(bigint, bigint, bigint, text, text, integer, char, integer, integer, integer, boolean, timestamptz, timestamptz, integer, boolean, boolean, boolean, boolean) to authenticated, service_role;
grant execute on function public.unpublish_event(bigint, bigint) to authenticated, service_role;
grant execute on function public.cancel_event(bigint, bigint, text) to authenticated, service_role;
grant execute on function public.upsert_class_series(bigint, bigint, smallint, text, text, text, text, integer, integer, text, text, text, text, boolean, public.recurrence_frequency, integer, date, date, integer, char, boolean, boolean, boolean, boolean) to authenticated, service_role;
grant execute on function public.set_class_series_status(bigint, bigint, public.class_series_status) to authenticated, service_role;
grant execute on function public.replace_class_recurrence_slots(bigint, bigint, jsonb) to authenticated, service_role;
grant execute on function public.upsert_class_recurrence_slot(bigint, bigint, bigint, smallint, time, integer, text, text, boolean, boolean, boolean) to authenticated, service_role;
grant execute on function public.deactivate_class_recurrence_slot(bigint, bigint, bigint) to authenticated, service_role;

commit;

-- =============================================================================
-- Joinio Forward Migration 0005: Module 2 — Events, Ticket Types, Class Series,
-- Recurrence Slots, Idempotent DST-Aware Session Generation & Host RPCs
--
-- Scope: Module 2 ONLY (no Module 3 discovery/booking, no Module 4 checkout/
-- Early Bird calculation/Stripe Connect, no Module 5 attendance/no-show actions).
-- Preserves fail-closed RBAC, integer minor units, and Supabase Storage paths.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Seed Confirmed Active Activity Categories (idempotent)
-- -----------------------------------------------------------------------------
insert into public.categories (slug, name, kind_scope, sort_order, is_active) values
  ('pilates-reformer',      'Pilates & Reformer',      'class', 10,  true),
  ('yoga-breathwork',       'Yoga & Breathwork',       'class', 20,  true),
  ('running-trail',         'Running & Trail',         'both',  30,  true),
  ('strength-conditioning', 'Strength & Conditioning', 'class', 40,  true),
  ('ceramics-craft',        'Ceramics & Craft',        'both',  50,  true),
  ('workshops-talks',       'Workshops & Talks',       'event', 60,  true),
  ('art-design',            'Art & Design',            'both',  70,  true),
  ('community-gatherings',  'Community Gatherings',    'event', 80,  true),
  ('outdoors-nature',       'Outdoors & Nature',       'both',  90,  true),
  ('music-performance',     'Music & Performance',     'event', 100, true),
  ('general',               'General',                 'both',  999, true)
on conflict (slug) do nothing;

-- -----------------------------------------------------------------------------
-- 2. Storage Path & Public Cancelled Session Exposure Hardening
-- -----------------------------------------------------------------------------
alter table public.events
  drop constraint if exists events_image_no_data_url_chk,
  add constraint events_image_no_data_url_chk check (
    image_storage_path is null or image_storage_path !~* '^data:'
  );

alter table public.class_series
  drop constraint if exists class_series_image_no_data_url_chk,
  add constraint class_series_image_no_data_url_chk check (
    image_storage_path is null or image_storage_path !~* '^data:'
  );

-- Public SELECT policies on class_sessions must not expose cancelled sessions publicly.
drop policy if exists class_sessions_select_upcoming_anon on public.class_sessions;
create policy class_sessions_select_upcoming_anon
  on public.class_sessions for select
  to anon
  using (
    status = 'scheduled'
    and ends_at > now()
    and exists (
      select 1
      from public.class_series s
      join public.hosts h on h.id = s.host_id
      where s.id = class_sessions.class_series_id
        and s.status = 'active'
        and h.status = 'active'
    )
  );

drop policy if exists class_sessions_select_upcoming_or_workspace_auth on public.class_sessions;
create policy class_sessions_select_upcoming_or_workspace_auth
  on public.class_sessions for select
  to authenticated
  using (
    (
      status = 'scheduled'
      and ends_at > now()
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

-- -----------------------------------------------------------------------------
-- 3. Ticket Type Capacity vs Event Overall Capacity Triggers
-- -----------------------------------------------------------------------------
create or replace function private.enforce_event_capacity_from_event()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.overall_capacity is not null then
    if exists (
      select 1
      from public.event_ticket_types t
      where t.event_id = new.id
        and t.is_active
        and t.capacity is not null
        and t.capacity > new.overall_capacity
    ) then
      raise exception 'An active ticket type exceeds the event overall capacity (%).', new.overall_capacity
        using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists events_enforce_tier_capacity on public.events;
create trigger events_enforce_tier_capacity
  before update of overall_capacity on public.events
  for each row execute function private.enforce_event_capacity_from_event();

create or replace function private.enforce_event_ticket_capacity()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_event      public.events;
  v_other_act  boolean;
begin
  select * into v_event
  from public.events
  where id = new.event_id
  for update;

  if not found then
    raise exception 'Event not found.' using errcode = 'P0002';
  end if;

  if v_event.overall_capacity is not null and new.is_active then
    if new.capacity is not null and new.capacity > v_event.overall_capacity then
      raise exception 'Ticket type capacity (%) exceeds event overall capacity (%).', new.capacity, v_event.overall_capacity
        using errcode = 'P0001';
    end if;
  end if;

  if tg_op = 'UPDATE' and v_event.status = 'published' and old.is_active and not new.is_active then
    select exists (
      select 1
      from public.event_ticket_types t
      where t.event_id = new.event_id
        and t.id <> new.id
        and t.is_active
    ) into v_other_act;

    if not v_other_act then
      raise exception 'Published events must keep at least one active ticket type.' using errcode = 'P0001';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists event_ticket_types_enforce_capacity on public.event_ticket_types;
create trigger event_ticket_types_enforce_capacity
  before insert or update of capacity, is_active, event_id on public.event_ticket_types
  for each row execute function private.enforce_event_ticket_capacity();

-- -----------------------------------------------------------------------------
-- 4. Event & Ticket Configuration RPCs
-- -----------------------------------------------------------------------------
create or replace function public.upsert_event(
  p_host_id            bigint,
  p_event_id           bigint default null,
  p_category_id        smallint default null,
  p_title              text default null,
  p_description        text default null,
  p_image_storage_path text default null,
  p_starts_at          timestamptz default null,
  p_ends_at            timestamptz default null,
  p_timezone           text default null,
  p_city               text default null,
  p_suburb             text default null,
  p_venue_name         text default null,
  p_street_address     text default null,
  p_organizer_name     text default null,
  p_overall_capacity   integer default null,
  p_clear_image        boolean default false,
  p_clear_capacity     boolean default false
)
returns public.events
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_host    public.hosts;
  v_cat     public.categories;
  v_event   public.events;
  v_tz      text;
begin
  if v_user_id is null or not private.has_host_permission(p_host_id, 'events.manage') then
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
    where id = p_category_id and is_active and kind_scope in ('event', 'both');
    if not found then
      raise exception 'Select an active event category.' using errcode = 'P0001';
    end if;
  end if;

  if p_event_id is null then
    if p_category_id is null or p_title is null or p_starts_at is null or p_ends_at is null then
      raise exception 'Category, title, start time, and end time are required.' using errcode = 'P0001';
    end if;

    v_tz := coalesce(nullif(trim(p_timezone), ''), v_host.timezone);

    insert into public.events (
      host_id, category_id, title, description, image_storage_path,
      starts_at, ends_at, timezone, city, suburb, venue_name, street_address,
      organizer_name, overall_capacity, status, created_by
    )
    values (
      p_host_id, p_category_id, trim(p_title), coalesce(p_description, ''),
      case when p_clear_image then null else nullif(trim(p_image_storage_path), '') end,
      p_starts_at, p_ends_at, v_tz,
      coalesce(trim(p_city), ''), coalesce(trim(p_suburb), ''),
      coalesce(trim(p_venue_name), ''), coalesce(trim(p_street_address), ''),
      coalesce(trim(p_organizer_name), ''), p_overall_capacity, 'draft', v_user_id
    )
    returning * into v_event;

    insert into public.host_audit_logs (
      host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary
    )
    values (
      p_host_id, 'user', v_user_id, 'event.created', 'event',
      v_event.public_id::text, left('Created event draft ' || v_event.title, 240)
    );

    return v_event;
  end if;

  select * into v_event
  from public.events
  where id = p_event_id and host_id = p_host_id
  for update;

  if not found then
    raise exception 'Event not found.' using errcode = 'P0002';
  end if;
  if v_event.status in ('cancelled', 'completed') then
    raise exception 'Cancelled or completed events cannot be edited.' using errcode = 'P0001';
  end if;

  update public.events
  set
    category_id        = coalesce(p_category_id, category_id),
    title              = coalesce(nullif(trim(p_title), ''), title),
    description        = coalesce(p_description, description),
    image_storage_path = case when p_clear_image then null else coalesce(nullif(trim(p_image_storage_path), ''), image_storage_path) end,
    starts_at          = coalesce(p_starts_at, starts_at),
    ends_at            = coalesce(p_ends_at, ends_at),
    timezone           = coalesce(nullif(trim(p_timezone), ''), timezone),
    city               = case when p_city is not null then trim(p_city) else city end,
    suburb             = case when p_suburb is not null then trim(p_suburb) else suburb end,
    venue_name         = case when p_venue_name is not null then trim(p_venue_name) else venue_name end,
    street_address     = case when p_street_address is not null then trim(p_street_address) else street_address end,
    organizer_name     = case when p_organizer_name is not null then trim(p_organizer_name) else organizer_name end,
    overall_capacity   = case when p_clear_capacity then null else coalesce(p_overall_capacity, overall_capacity) end
  where id = v_event.id
  returning * into v_event;

  insert into public.host_audit_logs (
    host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary
  )
  values (
    p_host_id, 'user', v_user_id, 'event.updated', 'event',
    v_event.public_id::text, left('Updated event ' || v_event.title, 240)
  );

  return v_event;
end;
$$;

create or replace function public.upsert_event_ticket_type(
  p_host_id        bigint,
  p_event_id       bigint,
  p_ticket_type_id bigint default null,
  p_name           text default null,
  p_description    text default '',
  p_price_cents    integer default 0,
  p_currency       char(3) default 'AUD',
  p_capacity       integer default null,
  p_min_per_order  integer default 1,
  p_max_per_order  integer default null,
  p_is_active      boolean default true,
  p_sales_start_at timestamptz default null,
  p_sales_end_at   timestamptz default null,
  p_sort_order     integer default 0,
  p_clear_capacity boolean default false
)
returns public.event_ticket_types
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id  uuid := (select auth.uid());
  v_event    public.events;
  v_tier     public.event_ticket_types;
  v_currency char(3);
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

  v_currency := coalesce(nullif(upper(trim(p_currency)), ''), case when coalesce(p_price_cents, 0) > 0 then 'AUD' else null end);

  if p_ticket_type_id is null then
    if p_name is null or char_length(trim(p_name)) = 0 then
      raise exception 'Ticket name is required.' using errcode = 'P0001';
    end if;

    insert into public.event_ticket_types (
      event_id, name, description, sort_order, price_cents, currency,
      capacity, min_per_order, max_per_order, sales_start_at, sales_end_at, is_active
    )
    values (
      p_event_id, trim(p_name), coalesce(p_description, ''), coalesce(p_sort_order, 0),
      p_price_cents, v_currency, p_capacity, coalesce(p_min_per_order, 1), p_max_per_order,
      p_sales_start_at, p_sales_end_at, coalesce(p_is_active, true)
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

    update public.event_ticket_types
    set
      name           = coalesce(nullif(trim(p_name), ''), name),
      description    = coalesce(p_description, description),
      sort_order     = coalesce(p_sort_order, sort_order),
      price_cents    = coalesce(p_price_cents, price_cents),
      currency       = coalesce(v_currency, currency),
      capacity       = case when p_clear_capacity then null else coalesce(p_capacity, capacity) end,
      min_per_order  = coalesce(p_min_per_order, min_per_order),
      max_per_order  = p_max_per_order,
      sales_start_at = p_sales_start_at,
      sales_end_at   = p_sales_end_at,
      is_active      = coalesce(p_is_active, is_active)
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

create or replace function public.delete_event_ticket_type(
  p_host_id        bigint,
  p_event_id       bigint,
  p_ticket_type_id bigint
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_event   public.events;
  v_tier    public.event_ticket_types;
begin
  if v_user_id is null or not private.has_host_permission(p_host_id, 'tickets.manage') then
    raise exception 'Permission denied.' using errcode = '42501';
  end if;

  select * into v_event from public.events where id = p_event_id and host_id = p_host_id for update;
  if not found then
    raise exception 'Event not found.' using errcode = 'P0002';
  end if;
  if v_event.status <> 'draft' then
    raise exception 'Ticket types can only be deleted while an event is in draft.' using errcode = 'P0001';
  end if;

  select * into v_tier from public.event_ticket_types where id = p_ticket_type_id and event_id = p_event_id for update;
  if not found then
    raise exception 'Ticket type not found.' using errcode = 'P0002';
  end if;
  if v_tier.quantity_allocated > 0 then
    raise exception 'Ticket types with existing allocations cannot be deleted.' using errcode = 'P0001';
  end if;

  delete from public.event_ticket_types where id = v_tier.id;

  insert into public.host_audit_logs (
    host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary
  )
  values (
    p_host_id, 'user', v_user_id, 'ticket_type.deleted', 'event_ticket_type',
    v_tier.public_id::text, left('Removed draft ticket type ' || v_tier.name, 240)
  );
end;
$$;

create or replace function public.publish_event(
  p_host_id  bigint,
  p_event_id bigint
)
returns public.events
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id      uuid := (select auth.uid());
  v_event        public.events;
  v_active_count integer;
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
  if v_event.status <> 'draft' then
    raise exception 'Only draft events can be published.' using errcode = 'P0001';
  end if;

  if char_length(trim(v_event.title)) < 2 then
    raise exception 'Event title is required before publishing.' using errcode = 'P0001';
  end if;
  if char_length(trim(v_event.city)) = 0 then
    raise exception 'City is required before publishing an event.' using errcode = 'P0001';
  end if;
  if char_length(trim(v_event.venue_name)) = 0 and char_length(trim(v_event.street_address)) = 0 then
    raise exception 'Venue or street address is required before publishing an event.' using errcode = 'P0001';
  end if;
  if v_event.ends_at <= v_event.starts_at then
    raise exception 'End time must be later than start time.' using errcode = 'P0001';
  end if;

  select count(*) into v_active_count
  from public.event_ticket_types t
  where t.event_id = v_event.id and t.is_active;

  if v_active_count < 1 then
    raise exception 'Configure at least one active ticket type before publishing.' using errcode = 'P0001';
  end if;

  update public.events
  set status = 'published'
  where id = v_event.id
  returning * into v_event;

  insert into public.host_audit_logs (
    host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary
  )
  values (
    p_host_id, 'user', v_user_id, 'event.published', 'event',
    v_event.public_id::text, left('Published event ' || v_event.title, 240)
  );

  return v_event;
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. Class Series, Recurrence Slots, Idempotent DST-Aware Sessions & Session Edits
-- -----------------------------------------------------------------------------
create or replace function public.upsert_class_series(
  p_host_id                  bigint,
  p_series_id                bigint default null,
  p_category_id              smallint default null,
  p_title                    text default null,
  p_description              text default '',
  p_image_storage_path       text default null,
  p_timezone                 text default null,
  p_default_duration_minutes integer default 60,
  p_default_capacity         integer default null,
  p_default_location         text default '',
  p_default_leader           text default '',
  p_city                     text default '',
  p_suburb                   text default '',
  p_is_recurring             boolean default true,
  p_recurrence_frequency     public.recurrence_frequency default 'weekly',
  p_recurrence_interval      integer default 1,
  p_series_starts_on         date default null,
  p_series_ends_on           date default null,
  p_drop_in_price_cents      integer default 0,
  p_currency                 char(3) default 'AUD',
  p_clear_image              boolean default false,
  p_clear_capacity           boolean default false
)
returns public.class_series
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id  uuid := (select auth.uid());
  v_host     public.hosts;
  v_cat      public.categories;
  v_series   public.class_series;
  v_tz       text;
  v_currency char(3);
  v_freq     public.recurrence_frequency;
  v_interval integer;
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

  v_currency := coalesce(nullif(upper(trim(p_currency)), ''), case when coalesce(p_drop_in_price_cents, 0) > 0 then 'AUD' else null end);
  v_freq := case when coalesce(p_is_recurring, false) then coalesce(p_recurrence_frequency, 'weekly'::public.recurrence_frequency) else null end;
  v_interval := case when coalesce(p_is_recurring, false) then coalesce(p_recurrence_interval, 1) else null end;

  if p_series_id is null then
    if p_category_id is null or p_title is null then
      raise exception 'Category and title are required for a class offering.' using errcode = 'P0001';
    end if;

    v_tz := coalesce(nullif(trim(p_timezone), ''), v_host.timezone);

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
      coalesce(p_is_recurring, false), v_freq, v_interval,
      p_series_starts_on, p_series_ends_on, coalesce(p_drop_in_price_cents, 0), v_currency,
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

  update public.class_series
  set
    category_id              = coalesce(p_category_id, category_id),
    title                    = coalesce(nullif(trim(p_title), ''), title),
    description              = coalesce(p_description, description),
    image_storage_path       = case when p_clear_image then null else coalesce(nullif(trim(p_image_storage_path), ''), image_storage_path) end,
    timezone                 = coalesce(nullif(trim(p_timezone), ''), timezone),
    default_duration_minutes = coalesce(p_default_duration_minutes, default_duration_minutes),
    default_capacity         = case when p_clear_capacity then null else coalesce(p_default_capacity, default_capacity) end,
    default_location         = coalesce(trim(p_default_location), default_location),
    default_leader           = coalesce(trim(p_default_leader), default_leader),
    city                     = coalesce(trim(p_city), city),
    suburb                   = coalesce(trim(p_suburb), suburb),
    is_recurring             = coalesce(p_is_recurring, is_recurring),
    recurrence_frequency     = case when coalesce(p_is_recurring, is_recurring) then coalesce(p_recurrence_frequency, recurrence_frequency, 'weekly'::public.recurrence_frequency) else null end,
    recurrence_interval      = case when coalesce(p_is_recurring, is_recurring) then coalesce(p_recurrence_interval, recurrence_interval, 1) else null end,
    series_starts_on         = p_series_starts_on,
    series_ends_on           = p_series_ends_on,
    drop_in_price_cents      = coalesce(p_drop_in_price_cents, drop_in_price_cents),
    currency                 = coalesce(v_currency, currency)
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

  select * into v_series
  from public.class_series
  where id = p_series_id and host_id = p_host_id
  for update;

  if not found then
    raise exception 'Class offering not found.' using errcode = 'P0002';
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

create or replace function public.generate_class_sessions(
  p_host_id    bigint,
  p_series_id  bigint,
  p_from_date  date,
  p_until_date date
)
returns setof public.class_sessions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id      uuid := (select auth.uid());
  v_series       public.class_series;
  v_start_d      date;
  v_end_d        date;
  v_anchor_d     date;
  v_d            date;
  v_slot         public.class_recurrence_slots;
  v_interval     integer;
  v_week_idx     integer;
  v_months_diff  integer;
  v_match_cadence boolean;
  v_starts_at    timestamptz;
  v_duration     integer;
  v_created      public.class_sessions;
  v_created_cnt  integer := 0;
begin
  if v_user_id is null or not (
    private.has_host_permission(p_host_id, 'classes.manage')
    or private.has_host_permission(p_host_id, 'schedule.manage')
  ) then
    raise exception 'Permission denied.' using errcode = '42501';
  end if;

  if p_from_date is null or p_until_date is null or p_until_date < p_from_date then
    raise exception 'End date must be on or after start date.' using errcode = 'P0001';
  end if;
  if (p_until_date - p_from_date) > 366 then
    raise exception 'Generate at most 366 days of sessions per run.' using errcode = 'P0001';
  end if;

  select * into v_series
  from public.class_series
  where id = p_series_id and host_id = p_host_id
  for update;

  if not found then
    raise exception 'Class offering not found.' using errcode = 'P0002';
  end if;
  if v_series.status <> 'active' then
    raise exception 'Only active class series can generate sessions.' using errcode = 'P0001';
  end if;
  if not v_series.is_recurring then
    raise exception 'Class offering is not configured as recurring.' using errcode = 'P0001';
  end if;

  v_start_d := greatest(p_from_date, coalesce(v_series.series_starts_on, p_from_date));
  v_end_d   := least(p_until_date, coalesce(v_series.series_ends_on, p_until_date));
  if v_end_d < v_start_d then
    return;
  end if;

  v_anchor_d := coalesce(v_series.series_starts_on, p_from_date);
  v_interval := greatest(1, coalesce(v_series.recurrence_interval, 1));
  if v_series.recurrence_frequency = 'biweekly' then
    v_interval := 2 * v_interval;
  end if;

  v_d := v_start_d;
  while v_d <= v_end_d loop
    v_match_cadence := false;

    if v_series.recurrence_frequency in ('weekly', 'biweekly') then
      v_week_idx := floor((v_d - v_anchor_d) / 7.0)::integer;
      v_match_cadence := (v_week_idx >= 0 and mod(v_week_idx, v_interval) = 0);
    elsif v_series.recurrence_frequency = 'monthly' then
      v_months_diff := (extract(year from v_d)::integer - extract(year from v_anchor_d)::integer) * 12
        + (extract(month from v_d)::integer - extract(month from v_anchor_d)::integer);
      v_match_cadence := (
        v_months_diff >= 0
        and mod(v_months_diff, v_interval) = 0
        and ((extract(day from v_d)::integer - 1) / 7) = ((extract(day from v_anchor_d)::integer - 1) / 7)
      );
    end if;

    if v_match_cadence then
      for v_slot in
        select *
        from public.class_recurrence_slots
        where class_series_id = p_series_id
          and is_active
          and day_of_week = extract(dow from v_d)::smallint
        order by local_start_time, id
      loop
        v_starts_at := (v_d + v_slot.local_start_time) at time zone v_series.timezone;
        v_duration  := coalesce(v_slot.duration_minutes_override, v_series.default_duration_minutes);

        insert into public.class_sessions (
          class_series_id, host_id, recurrence_slot_id,
          starts_at, duration_minutes, ends_at,
          location_override, leader_override, status, created_by
        )
        values (
          p_series_id, p_host_id, v_slot.id,
          v_starts_at, v_duration, v_starts_at + make_interval(mins => v_duration),
          v_slot.location_override, v_slot.leader_override, 'scheduled', v_user_id
        )
        on conflict (class_series_id, starts_at) do nothing
        returning * into v_created;

        if v_created.id is not null then
          v_created_cnt := v_created_cnt + 1;
          return next v_created;
        end if;
      end loop;
    end if;

    v_d := v_d + 1;
  end loop;

  if v_created_cnt > 0 then
    insert into public.host_audit_logs (
      host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary
    )
    values (
      p_host_id, 'user', v_user_id, 'class_sessions.generated', 'class_series',
      v_series.public_id::text, left('Generated ' || v_created_cnt || ' sessions for ' || v_series.title, 240)
    );
  end if;
end;
$$;

create or replace function public.create_class_session(
  p_host_id                      bigint,
  p_series_id                    bigint,
  p_starts_at                    timestamptz,
  p_duration_minutes             integer default null,
  p_capacity_override            integer default null,
  p_location_override            text default null,
  p_leader_override              text default null,
  p_drop_in_price_override_cents integer default null
)
returns public.class_sessions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id  uuid := (select auth.uid());
  v_series   public.class_series;
  v_duration integer;
  v_session  public.class_sessions;
begin
  if v_user_id is null or not (
    private.has_host_permission(p_host_id, 'classes.manage')
    or private.has_host_permission(p_host_id, 'schedule.manage')
  ) then
    raise exception 'Permission denied.' using errcode = '42501';
  end if;

  select * into v_series
  from public.class_series
  where id = p_series_id and host_id = p_host_id
  for update;

  if not found then
    raise exception 'Class offering not found.' using errcode = 'P0002';
  end if;
  if v_series.status <> 'active' then
    raise exception 'Only active class series can schedule new sessions.' using errcode = 'P0001';
  end if;

  v_duration := coalesce(p_duration_minutes, v_series.default_duration_minutes);

  insert into public.class_sessions (
    class_series_id, host_id, recurrence_slot_id,
    starts_at, duration_minutes, ends_at,
    capacity_override, location_override, leader_override,
    drop_in_price_override_cents, status, created_by
  )
  values (
    p_series_id, p_host_id, null,
    p_starts_at, v_duration, p_starts_at + make_interval(mins => v_duration),
    p_capacity_override, nullif(trim(p_location_override), ''), nullif(trim(p_leader_override), ''),
    p_drop_in_price_override_cents, 'scheduled', v_user_id
  )
  returning * into v_session;

  insert into public.host_audit_logs (
    host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary
  )
  values (
    p_host_id, 'user', v_user_id, 'class_session.created', 'class_session',
    v_session.public_id::text, left('Added session for ' || v_series.title, 240)
  );

  return v_session;
end;
$$;

create or replace function public.update_class_session(
  p_host_id                      bigint,
  p_session_id                   bigint,
  p_starts_at                    timestamptz default null,
  p_duration_minutes             integer default null,
  p_capacity_override            integer default null,
  p_location_override            text default null,
  p_leader_override              text default null,
  p_drop_in_price_override_cents integer default null,
  p_clear_capacity_override      boolean default false,
  p_clear_price_override         boolean default false
)
returns public.class_sessions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_session public.class_sessions;
  v_series  public.class_series;
begin
  if v_user_id is null or not (
    private.has_host_permission(p_host_id, 'classes.manage')
    or private.has_host_permission(p_host_id, 'schedule.manage')
  ) then
    raise exception 'Permission denied.' using errcode = '42501';
  end if;

  select * into v_session
  from public.class_sessions
  where id = p_session_id and host_id = p_host_id
  for update;

  if not found then
    raise exception 'Class session not found.' using errcode = 'P0002';
  end if;
  if v_session.status in ('cancelled', 'completed') then
    raise exception 'Cancelled or completed sessions cannot be edited.' using errcode = 'P0001';
  end if;

  update public.class_sessions
  set
    starts_at                    = coalesce(p_starts_at, starts_at),
    duration_minutes             = coalesce(p_duration_minutes, duration_minutes),
    capacity_override            = case when p_clear_capacity_override then null else coalesce(p_capacity_override, capacity_override) end,
    location_override            = case when p_location_override is not null then nullif(trim(p_location_override), '') else location_override end,
    leader_override              = case when p_leader_override is not null then nullif(trim(p_leader_override), '') else leader_override end,
    drop_in_price_override_cents = case when p_clear_price_override then null else coalesce(p_drop_in_price_override_cents, drop_in_price_override_cents) end
  where id = v_session.id
  returning * into v_session;

  select * into v_series from public.class_series where id = v_session.class_series_id;

  insert into public.host_audit_logs (
    host_id, actor_type, actor_user_id, action, entity_type, entity_id, summary
  )
  values (
    p_host_id, 'user', v_user_id, 'class_session.updated', 'class_session',
    v_session.public_id::text, left('Updated individual session for ' || coalesce(v_series.title, 'Class'), 240)
  );

  return v_session;
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. Function Execute Privileges (Fail-Closed to authenticated & service_role)
-- -----------------------------------------------------------------------------
revoke execute on function private.enforce_event_capacity_from_event() from public, anon;
revoke execute on function private.enforce_event_ticket_capacity() from public, anon;
revoke execute on function public.upsert_event(bigint, bigint, smallint, text, text, text, timestamptz, timestamptz, text, text, text, text, text, text, integer, boolean, boolean) from public, anon;
revoke execute on function public.upsert_event_ticket_type(bigint, bigint, bigint, text, text, integer, char, integer, integer, integer, boolean, timestamptz, timestamptz, integer, boolean) from public, anon;
revoke execute on function public.delete_event_ticket_type(bigint, bigint, bigint) from public, anon;
revoke execute on function public.publish_event(bigint, bigint) from public, anon;
revoke execute on function public.upsert_class_series(bigint, bigint, smallint, text, text, text, text, integer, integer, text, text, text, text, boolean, public.recurrence_frequency, integer, date, date, integer, char, boolean, boolean) from public, anon;
revoke execute on function public.set_class_series_status(bigint, bigint, public.class_series_status) from public, anon;
revoke execute on function public.replace_class_recurrence_slots(bigint, bigint, jsonb) from public, anon;
revoke execute on function public.generate_class_sessions(bigint, bigint, date, date) from public, anon;
revoke execute on function public.create_class_session(bigint, bigint, timestamptz, integer, integer, text, text, integer) from public, anon;
revoke execute on function public.update_class_session(bigint, bigint, timestamptz, integer, integer, text, text, integer, boolean, boolean) from public, anon;

grant execute on function public.upsert_event(bigint, bigint, smallint, text, text, text, timestamptz, timestamptz, text, text, text, text, text, text, integer, boolean, boolean) to authenticated, service_role;
grant execute on function public.upsert_event_ticket_type(bigint, bigint, bigint, text, text, integer, char, integer, integer, integer, boolean, timestamptz, timestamptz, integer, boolean) to authenticated, service_role;
grant execute on function public.delete_event_ticket_type(bigint, bigint, bigint) to authenticated, service_role;
grant execute on function public.publish_event(bigint, bigint) to authenticated, service_role;
grant execute on function public.upsert_class_series(bigint, bigint, smallint, text, text, text, text, integer, integer, text, text, text, text, boolean, public.recurrence_frequency, integer, date, date, integer, char, boolean, boolean) to authenticated, service_role;
grant execute on function public.set_class_series_status(bigint, bigint, public.class_series_status) to authenticated, service_role;
grant execute on function public.replace_class_recurrence_slots(bigint, bigint, jsonb) to authenticated, service_role;
grant execute on function public.generate_class_sessions(bigint, bigint, date, date) to authenticated, service_role;
grant execute on function public.create_class_session(bigint, bigint, timestamptz, integer, integer, text, text, integer) to authenticated, service_role;
grant execute on function public.update_class_session(bigint, bigint, timestamptz, integer, integer, text, text, integer, boolean, boolean) to authenticated, service_role;

commit;

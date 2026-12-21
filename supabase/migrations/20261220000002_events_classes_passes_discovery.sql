-- =============================================================================
-- Joinio Migration 0002: Events, Ticket Types, External Community Listings,
-- Classes, Recurring Slots, Sessions, Class Passes & Auditable Credit Ledger
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Domain Enums
-- -----------------------------------------------------------------------------

create type public.stripe_onboarding_status as enum (
  'not_connected',
  'onboarding',
  'restricted',
  'enabled'
);

create type public.payid_identifier_type as enum ('email', 'phone', 'abn');

create type public.attendance_tracking_mode as enum (
  'disabled',
  'optional'
);

create type public.event_status as enum (
  'draft',
  'published',
  'cancelled',
  'completed'
);

create type public.external_moderation_status as enum (
  'pending_review',
  'approved',
  'rejected',
  'expired'
);

create type public.recurrence_frequency as enum (
  'weekly',
  'biweekly',
  'monthly'
);

create type public.class_series_status as enum ('active', 'paused', 'archived');

create type public.class_session_status as enum (
  'scheduled',
  'cancelled',
  'completed'
);

create type public.class_pass_status as enum (
  'pending_payment',
  'active',
  'exhausted',
  'expired',
  'refunded',
  'voided'
);

create type public.credit_ledger_entry_type as enum (
  'grant_purchase',
  'redeem_booking',
  'restore_cancellation',
  'restore_host_cancelled',
  'forfeit_late_cancel',
  'forfeit_no_show',
  'expire',
  'refund_clawback',
  'manual_adjustment'
);

create or replace function private.validate_timezone_column()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not private.is_valid_timezone(new.timezone) then
    raise exception 'Invalid timezone: %', new.timezone using errcode = '22023';
  end if;
  return new;
end;
$$;

create or replace function private.sync_class_session_ends_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.ends_at := new.starts_at + make_interval(mins => new.duration_minutes);
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- 2. Sensitive Host Payment Settings (Isolated from public.hosts)
-- -----------------------------------------------------------------------------

create table public.host_payment_accounts (
  id                                 bigint generated always as identity primary key,
  host_id                            bigint not null references public.hosts (id) on delete cascade,
  stripe_account_id                  text,
  stripe_onboarding_status           public.stripe_onboarding_status not null default 'not_connected',
  charges_enabled                    boolean not null default false,
  payouts_enabled                    boolean not null default false,
  details_submitted                  boolean not null default false,
  cash_enabled                       boolean not null default false,
  payid_enabled                      boolean not null default false,
  payid_identifier_type              public.payid_identifier_type,
  payid_identifier                   text,
  payid_account_name                 text,
  manual_payment_instructions        text not null default '',
  -- Configurable manual payment hold expiry; stays NULL/disabled until PO approves a duration.
  manual_payment_auto_expire_enabled boolean not null default false,
  manual_payment_hold_minutes        integer,
  default_currency                   char(3),
  updated_by                         uuid references public.profiles (id) on delete set null,
  created_at                         timestamptz not null default now(),
  updated_at                         timestamptz not null default now(),

  constraint host_payment_accounts_host_unique unique (host_id),
  constraint host_payment_accounts_stripe_acct_unique unique (stripe_account_id),
  constraint host_payment_accounts_stripe_format_chk check (
    stripe_account_id is null or stripe_account_id ~ '^acct_[A-Za-z0-9]+$'
  ),
  constraint host_payment_accounts_payid_chk check (
    not payid_enabled
    or (
      payid_identifier_type is not null
      and payid_identifier is not null and char_length(trim(payid_identifier)) > 0
      and payid_account_name is not null and char_length(trim(payid_account_name)) > 0
    )
  ),
  constraint host_payment_accounts_manual_hold_mins_chk check (
    manual_payment_hold_minutes is null or manual_payment_hold_minutes > 0
  ),
  constraint host_payment_accounts_manual_expiry_cfg_chk check (
    not manual_payment_auto_expire_enabled or manual_payment_hold_minutes is not null
  ),
  constraint host_payment_accounts_currency_chk check (
    default_currency is null or default_currency ~ '^[A-Z]{3}$'
  ),
  constraint host_payment_accounts_manual_instr_len_chk check (
    char_length(manual_payment_instructions) <= 1000
  )
);

create trigger host_payment_accounts_set_updated_at
  before update on public.host_payment_accounts
  for each row execute function private.set_updated_at();

create index host_payment_accounts_updated_by_idx
  on public.host_payment_accounts (updated_by)
  where updated_by is not null;

-- -----------------------------------------------------------------------------
-- 3. Events, Ticket Types & External Community Event Listings
-- -----------------------------------------------------------------------------

create table public.events (
  id                       bigint generated always as identity primary key,
  public_id                uuid not null default gen_random_uuid(),
  host_id                  bigint not null references public.hosts (id) on delete cascade,
  category_id              smallint not null references public.categories (id) on delete restrict,
  title                    text not null,
  description              text not null default '',
  image_storage_path       text,
  starts_at                timestamptz not null,
  ends_at                  timestamptz not null,
  timezone                 text not null default 'UTC',
  city                     text not null default '',
  suburb                   text not null default '',
  venue_name               text not null default '',
  street_address           text not null default '',
  organizer_name           text not null default '',
  overall_capacity         integer,
  total_allocated          integer not null default 0,
  accepts_stripe           boolean not null default false,
  accepts_manual_payment   boolean not null default false,
  attendance_tracking_mode public.attendance_tracking_mode not null default 'optional',
  status                   public.event_status not null default 'draft',
  cancellation_reason      text,
  cancelled_at             timestamptz,
  created_by               uuid not null references public.profiles (id) on delete restrict,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),

  constraint events_public_id_unique unique (public_id),
  constraint events_id_host_uidx unique (id, host_id),
  constraint events_title_len_chk check (char_length(trim(title)) between 2 and 120),
  constraint events_description_len_chk check (char_length(description) <= 4000),
  constraint events_ends_after_starts_chk check (ends_at > starts_at),
  constraint events_city_len_chk check (char_length(city) <= 60),
  constraint events_suburb_len_chk check (char_length(suburb) <= 60),
  constraint events_venue_len_chk check (char_length(venue_name) <= 120),
  constraint events_street_address_len_chk check (char_length(street_address) <= 160),
  constraint events_organizer_len_chk check (char_length(organizer_name) <= 80),
  constraint events_image_path_len_chk check (
    image_storage_path is null or char_length(image_storage_path) between 1 and 1024
  ),
  constraint events_capacity_chk check (
    overall_capacity is null or overall_capacity > 0
  ),
  constraint events_allocated_chk check (
    total_allocated >= 0
    and (overall_capacity is null or total_allocated <= overall_capacity)
  ),
  constraint events_cancel_consistency_chk check (
    (status = 'cancelled' and cancelled_at is not null)
    or (status <> 'cancelled' and cancelled_at is null)
  )
);

create trigger events_validate_timezone
  before insert or update of timezone on public.events
  for each row execute function private.validate_timezone_column();

create trigger events_set_updated_at
  before update on public.events
  for each row execute function private.set_updated_at();

create index events_host_starts_idx on public.events (host_id, starts_at);
create index events_category_idx on public.events (category_id);
create index events_created_by_idx on public.events (created_by);
create index events_discovery_published_idx
  on public.events (starts_at, category_id, lower(city), lower(suburb))
  where status = 'published';

create table public.event_ticket_types (
  id                       bigint generated always as identity primary key,
  public_id                uuid not null default gen_random_uuid(),
  event_id                 bigint not null references public.events (id) on delete cascade,
  name                     text not null,
  description              text not null default '',
  sort_order               integer not null default 0,
  price_cents              integer not null,
  currency                 char(3),
  early_bird_price_cents   integer,
  early_bird_starts_at     timestamptz,
  early_bird_ends_at       timestamptz,
  early_bird_max_quantity  integer,
  capacity                 integer,
  quantity_allocated       integer not null default 0,
  min_per_order            integer not null default 1,
  max_per_order            integer,
  sales_start_at           timestamptz,
  sales_end_at             timestamptz,
  is_active                boolean not null default true,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),

  constraint event_ticket_types_public_id_unique unique (public_id),
  constraint event_ticket_types_id_event_uidx unique (id, event_id),
  constraint event_ticket_types_name_len_chk check (char_length(trim(name)) between 1 and 80),
  constraint event_ticket_types_description_len_chk check (char_length(description) <= 500),
  constraint event_ticket_types_price_chk check (price_cents >= 0),
  constraint event_ticket_types_currency_chk check (
    (currency is null or currency ~ '^[A-Z]{3}$')
    and (price_cents = 0 or currency is not null)
  ),
  constraint event_ticket_types_early_bird_chk check (
    (
      early_bird_price_cents is null
      and early_bird_starts_at is null
      and early_bird_ends_at is null
      and early_bird_max_quantity is null
    )
    or (
      early_bird_price_cents is not null
      and early_bird_price_cents >= 0
      and early_bird_price_cents <= price_cents
      and (early_bird_starts_at is null or early_bird_ends_at is null or early_bird_ends_at > early_bird_starts_at)
      and (early_bird_max_quantity is null or early_bird_max_quantity > 0)
    )
  ),
  constraint event_ticket_types_capacity_chk check (capacity is null or capacity > 0),
  constraint event_ticket_types_allocated_chk check (
    quantity_allocated >= 0 and (capacity is null or quantity_allocated <= capacity)
  ),
  constraint event_ticket_types_order_qty_chk check (
    min_per_order >= 1 and (max_per_order is null or max_per_order >= min_per_order)
  ),
  constraint event_ticket_types_sales_window_chk check (
    sales_start_at is null or sales_end_at is null or sales_end_at > sales_start_at
  )
);

create trigger event_ticket_types_set_updated_at
  before update on public.event_ticket_types
  for each row execute function private.set_updated_at();

create index event_ticket_types_event_sort_idx
  on public.event_ticket_types (event_id, sort_order, id);

create table public.external_event_listings (
  id                       bigint generated always as identity primary key,
  public_id                uuid not null default gen_random_uuid(),
  host_id                  bigint references public.hosts (id) on delete set null,
  submitted_by_user_id     uuid not null references public.profiles (id) on delete restrict,
  category_id              smallint not null references public.categories (id) on delete restrict,
  title                    text not null,
  description              text not null default '',
  organizer_name           text not null,
  external_url             text not null,
  image_storage_path       text,
  starts_at                timestamptz not null,
  ends_at                  timestamptz not null,
  timezone                 text not null default 'UTC',
  city                     text not null,
  suburb                   text not null default '',
  venue_name               text not null default '',
  is_free                  boolean,
  price_summary            text not null default '',
  moderation_status        public.external_moderation_status not null default 'pending_review',
  reviewed_by_operator_id  bigint references public.platform_operators (id) on delete set null,
  reviewed_at              timestamptz,
  rejection_reason         text,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),

  constraint external_event_listings_public_id_unique unique (public_id),
  constraint external_event_listings_title_len_chk check (char_length(trim(title)) between 2 and 120),
  constraint external_event_listings_org_len_chk check (char_length(trim(organizer_name)) between 2 and 80),
  constraint external_event_listings_url_chk check (external_url ~* '^https://'),
  constraint external_event_listings_ends_chk check (ends_at > starts_at),
  constraint external_event_listings_city_len_chk check (char_length(trim(city)) between 1 and 60),
  constraint external_event_listings_suburb_len_chk check (char_length(suburb) <= 60),
  constraint external_event_listings_price_summary_len_chk check (char_length(price_summary) <= 80),
  constraint external_event_listings_image_len_chk check (
    image_storage_path is null or char_length(image_storage_path) between 1 and 1024
  )
);

create trigger external_event_listings_validate_timezone
  before insert or update of timezone on public.external_event_listings
  for each row execute function private.validate_timezone_column();

create trigger external_event_listings_set_updated_at
  before update on public.external_event_listings
  for each row execute function private.set_updated_at();

create index external_event_listings_host_idx
  on public.external_event_listings (host_id)
  where host_id is not null;
create index external_event_listings_submitter_idx
  on public.external_event_listings (submitted_by_user_id);
create index external_event_listings_category_idx
  on public.external_event_listings (category_id);
create index external_event_listings_reviewer_idx
  on public.external_event_listings (reviewed_by_operator_id)
  where reviewed_by_operator_id is not null;
create index external_event_listings_approved_idx
  on public.external_event_listings (starts_at, category_id, lower(city), lower(suburb))
  where moderation_status = 'approved';

-- -----------------------------------------------------------------------------
-- 4. Classes, Atomic Recurrence Slots, Sessions, Passes & Credit Ledger
-- -----------------------------------------------------------------------------

create table public.class_series (
  id                        bigint generated always as identity primary key,
  public_id                 uuid not null default gen_random_uuid(),
  host_id                   bigint not null references public.hosts (id) on delete cascade,
  category_id               smallint not null references public.categories (id) on delete restrict,
  title                     text not null,
  description               text not null default '',
  image_storage_path        text,
  timezone                  text not null default 'UTC',
  default_duration_minutes  integer not null,
  default_capacity          integer,
  default_location          text not null default '',
  default_leader            text not null default '',
  city                      text not null default '',
  suburb                    text not null default '',
  is_recurring              boolean not null default false,
  recurrence_frequency      public.recurrence_frequency,
  recurrence_interval       integer,
  series_starts_on          date,
  series_ends_on            date,
  drop_in_price_cents       integer not null default 0,
  currency                  char(3),
  accepts_class_pass        boolean not null default false,
  credits_required          integer,
  accepts_stripe              boolean not null default false,
  accepts_manual_payment      boolean not null default false,
  attendance_tracking_mode    public.attendance_tracking_mode not null default 'optional',
  -- Host-configurable cancellation policy; null until configured (never invents global cutoff).
  late_cancel_cutoff_minutes  integer,
  late_cancel_forfeits_credit boolean not null default false,
  cancellation_policy_summary text not null default '',
  status                      public.class_series_status not null default 'active',
  created_by                uuid not null references public.profiles (id) on delete restrict,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),

  constraint class_series_public_id_unique unique (public_id),
  constraint class_series_id_host_uidx unique (id, host_id),
  constraint class_series_title_len_chk check (char_length(trim(title)) between 2 and 80),
  constraint class_series_description_len_chk check (char_length(description) <= 4000),
  constraint class_series_duration_chk check (default_duration_minutes between 15 and 600),
  constraint class_series_capacity_chk check (
    default_capacity is null or default_capacity between 1 and 1000
  ),
  constraint class_series_location_len_chk check (char_length(default_location) <= 80),
  constraint class_series_leader_len_chk check (char_length(default_leader) <= 80),
  constraint class_series_city_len_chk check (char_length(city) <= 60),
  constraint class_series_suburb_len_chk check (char_length(suburb) <= 60),
  constraint class_series_image_len_chk check (
    image_storage_path is null or char_length(image_storage_path) between 1 and 1024
  ),
  constraint class_series_recurrence_chk check (
    (not is_recurring and recurrence_frequency is null and recurrence_interval is null)
    or (is_recurring and recurrence_frequency is not null and coalesce(recurrence_interval, 1) >= 1)
  ),
  constraint class_series_dates_chk check (
    series_starts_on is null or series_ends_on is null or series_ends_on >= series_starts_on
  ),
  constraint class_series_drop_in_chk check (
    drop_in_price_cents >= 0
    and (currency is null or currency ~ '^[A-Z]{3}$')
    and (drop_in_price_cents = 0 or currency is not null)
  ),
  constraint class_series_credits_chk check (
    (not accepts_class_pass and credits_required is null)
    or (accepts_class_pass and credits_required is not null and credits_required > 0)
  ),
  constraint class_series_late_cancel_cutoff_chk check (
    late_cancel_cutoff_minutes is null or late_cancel_cutoff_minutes >= 0
  ),
  constraint class_series_forfeit_requires_cutoff_chk check (
    not late_cancel_forfeits_credit or late_cancel_cutoff_minutes is not null
  ),
  constraint class_series_cancel_summary_len_chk check (
    char_length(cancellation_policy_summary) <= 500
  )
);

create trigger class_series_validate_timezone
  before insert or update of timezone on public.class_series
  for each row execute function private.validate_timezone_column();

create trigger class_series_set_updated_at
  before update on public.class_series
  for each row execute function private.set_updated_at();

create index class_series_host_status_idx on public.class_series (host_id, status);
create index class_series_category_idx on public.class_series (category_id);
create index class_series_created_by_idx on public.class_series (created_by);
create index class_series_discovery_idx
  on public.class_series (category_id, lower(city), lower(suburb))
  where status = 'active';

create table public.class_recurrence_slots (
  id                        bigint generated always as identity primary key,
  class_series_id           bigint not null references public.class_series (id) on delete cascade,
  day_of_week               smallint not null,
  local_start_time          time not null,
  duration_minutes_override integer,
  location_override         text,
  leader_override           text,
  is_active                 boolean not null default true,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),

  constraint class_recurrence_slots_dow_chk check (day_of_week between 0 and 6),
  constraint class_recurrence_slots_duration_chk check (
    duration_minutes_override is null or duration_minutes_override between 15 and 600
  ),
  constraint class_recurrence_slots_location_chk check (
    location_override is null or char_length(location_override) <= 80
  ),
  constraint class_recurrence_slots_leader_chk check (
    leader_override is null or char_length(leader_override) <= 80
  )
);

create trigger class_recurrence_slots_set_updated_at
  before update on public.class_recurrence_slots
  for each row execute function private.set_updated_at();

create unique index class_recurrence_slots_active_uidx
  on public.class_recurrence_slots (class_series_id, day_of_week, local_start_time)
  where is_active;

create table public.class_sessions (
  id                           bigint generated always as identity primary key,
  public_id                    uuid not null default gen_random_uuid(),
  class_series_id              bigint not null,
  host_id                      bigint not null,
  recurrence_slot_id           bigint references public.class_recurrence_slots (id) on delete set null,
  starts_at                    timestamptz not null,
  duration_minutes             integer not null,
  ends_at                      timestamptz not null,
  capacity_override            integer,
  effective_capacity           integer,
  spots_allocated              integer not null default 0,
  location_override            text,
  leader_override              text,
  drop_in_price_override_cents integer,
  status                       public.class_session_status not null default 'scheduled',
  cancellation_reason          text,
  cancelled_at                 timestamptz,
  created_by                   uuid references public.profiles (id) on delete set null,
  created_at                   timestamptz not null default now(),
  updated_at                   timestamptz not null default now(),

  constraint class_sessions_public_id_unique unique (public_id),
  constraint class_sessions_id_host_uidx unique (id, host_id),
  constraint class_sessions_series_host_fk
    foreign key (class_series_id, host_id)
    references public.class_series (id, host_id) on delete cascade,
  constraint class_sessions_series_starts_uidx unique (class_series_id, starts_at),
  constraint class_sessions_duration_chk check (duration_minutes between 15 and 600),
  constraint class_sessions_ends_after_starts_chk check (ends_at > starts_at),
  constraint class_sessions_cap_override_chk check (
    capacity_override is null or capacity_override between 1 and 1000
  ),
  constraint class_sessions_effective_cap_chk check (
    effective_capacity is null or effective_capacity between 1 and 1000
  ),
  constraint class_sessions_spots_chk check (
    spots_allocated >= 0 and (effective_capacity is null or spots_allocated <= effective_capacity)
  ),
  constraint class_sessions_price_override_chk check (
    drop_in_price_override_cents is null or drop_in_price_override_cents >= 0
  ),
  constraint class_sessions_location_chk check (
    location_override is null or char_length(location_override) <= 80
  ),
  constraint class_sessions_leader_chk check (
    leader_override is null or char_length(leader_override) <= 80
  ),
  constraint class_sessions_cancel_consistency_chk check (
    (status = 'cancelled' and cancelled_at is not null)
    or (status <> 'cancelled' and cancelled_at is null)
  )
);

create trigger class_sessions_sync_ends_at
  before insert or update of starts_at, duration_minutes on public.class_sessions
  for each row execute function private.sync_class_session_ends_at();

create or replace function private.sync_class_session_capacity()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_default_cap integer;
begin
  if new.capacity_override is not null then
    new.effective_capacity := new.capacity_override;
  else
    select s.default_capacity into v_default_cap
    from public.class_series s
    where s.id = new.class_series_id;
    new.effective_capacity := v_default_cap;
  end if;
  return new;
end;
$$;

create trigger class_sessions_sync_capacity
  before insert or update of capacity_override on public.class_sessions
  for each row execute function private.sync_class_session_capacity();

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
    and starts_at > now();
  return new;
end;
$$;

create trigger class_series_propagate_capacity
  after update of default_capacity on public.class_series
  for each row execute function private.propagate_series_capacity();

create trigger class_sessions_set_updated_at
  before update on public.class_sessions
  for each row execute function private.set_updated_at();

create or replace function private.validate_class_session_price_currency()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_currency char(3);
begin
  if new.drop_in_price_override_cents is not null and new.drop_in_price_override_cents > 0 then
    select s.currency into v_currency
    from public.class_series s
    where s.id = new.class_series_id;

    if v_currency is null then
      raise exception 'Parent class series must define a currency before setting a positive session override price.'
        using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;

create trigger class_sessions_validate_price_currency
  before insert or update of drop_in_price_override_cents on public.class_sessions
  for each row execute function private.validate_class_session_price_currency();

create index class_sessions_upcoming_ends_idx on public.class_sessions (ends_at, starts_at);
create index class_sessions_host_starts_idx on public.class_sessions (host_id, starts_at);
create index class_sessions_series_starts_idx on public.class_sessions (class_series_id, starts_at);
create index class_sessions_slot_idx
  on public.class_sessions (recurrence_slot_id)
  where recurrence_slot_id is not null;
create index class_sessions_created_by_idx
  on public.class_sessions (created_by)
  where created_by is not null;

-- Class Pass Products & Optional Series Eligibility (Host-configurable policies; zero universal math)
create table public.class_pass_products (
  id                          bigint generated always as identity primary key,
  public_id                   uuid not null default gen_random_uuid(),
  host_id                     bigint not null references public.hosts (id) on delete cascade,
  title                       text not null,
  description                 text not null default '',
  credits_total               integer not null,
  price_cents                 integer not null,
  currency                    char(3),
  validity_days               integer,
  applies_to_all_series       boolean not null default true,
  allow_refunds               boolean,
  allow_partial_use_refund    boolean,
  refund_policy_summary       text not null default '',
  cancellation_policy_summary text not null default '',
  is_active                   boolean not null default true,
  created_by                  uuid not null references public.profiles (id) on delete restrict,
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now(),

  constraint class_pass_products_public_id_unique unique (public_id),
  constraint class_pass_products_id_host_uidx unique (id, host_id),
  constraint class_pass_products_title_len_chk check (char_length(trim(title)) between 2 and 80),
  constraint class_pass_products_description_len_chk check (char_length(description) <= 500),
  constraint class_pass_products_credits_chk check (credits_total > 0),
  constraint class_pass_products_price_chk check (price_cents >= 0),
  constraint class_pass_products_currency_chk check (
    (currency is null or currency ~ '^[A-Z]{3}$')
    and (price_cents = 0 or currency is not null)
  ),
  constraint class_pass_products_validity_chk check (
    validity_days is null or validity_days > 0
  ),
  constraint class_pass_products_partial_refund_chk check (
    allow_partial_use_refund is null
    or allow_refunds is null
    or not allow_partial_use_refund
    or allow_refunds
  ),
  constraint class_pass_products_refund_summary_chk check (
    char_length(refund_policy_summary) <= 500
  ),
  constraint class_pass_products_cancel_summary_chk check (
    char_length(cancellation_policy_summary) <= 500
  )
);

create trigger class_pass_products_set_updated_at
  before update on public.class_pass_products
  for each row execute function private.set_updated_at();

create index class_pass_products_host_active_idx
  on public.class_pass_products (host_id, is_active);
create index class_pass_products_created_by_idx
  on public.class_pass_products (created_by);

create table public.class_pass_eligible_series (
  pass_product_id bigint not null,
  class_series_id bigint not null,
  host_id         bigint not null,

  primary key (pass_product_id, class_series_id),
  constraint class_pass_eligible_product_host_fk
    foreign key (pass_product_id, host_id)
    references public.class_pass_products (id, host_id) on delete cascade,
  constraint class_pass_eligible_series_host_fk
    foreign key (class_series_id, host_id)
    references public.class_series (id, host_id) on delete cascade
);

create index class_pass_eligible_series_series_idx
  on public.class_pass_eligible_series (class_series_id);

-- Participant Class Passes & Immutable Credit Ledger
create table public.participant_class_passes (
  id                       bigint generated always as identity primary key,
  public_id                uuid not null default gen_random_uuid(),
  user_id                  uuid not null references public.profiles (id) on delete restrict,
  host_id                  bigint not null references public.hosts (id) on delete restrict,
  pass_product_id          bigint not null,
  pass_title_snapshot      text not null,
  credits_granted          integer not null,
  credits_remaining_cached integer not null,
  status                   public.class_pass_status not null,
  purchased_at             timestamptz not null default now(),
  activated_at             timestamptz,
  expires_at               timestamptz,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),

  constraint participant_class_passes_public_id_unique unique (public_id),
  constraint participant_class_passes_id_host_uidx unique (id, host_id),
  constraint participant_class_passes_product_host_fk
    foreign key (pass_product_id, host_id)
    references public.class_pass_products (id, host_id) on delete restrict,
  constraint participant_class_passes_credits_chk check (
    credits_granted > 0
    and credits_remaining_cached >= 0
    and credits_remaining_cached <= credits_granted
  ),
  constraint participant_class_passes_expiry_chk check (
    expires_at is null or expires_at > coalesce(activated_at, purchased_at)
  )
);

create trigger participant_class_passes_set_updated_at
  before update on public.participant_class_passes
  for each row execute function private.set_updated_at();

create index participant_class_passes_user_host_idx
  on public.participant_class_passes (user_id, host_id, status);
create index participant_class_passes_product_idx
  on public.participant_class_passes (pass_product_id);
create index participant_class_passes_host_expiry_idx
  on public.participant_class_passes (host_id, expires_at)
  where status = 'active' and expires_at is not null;

-- booking_item_id and payment_id FK constraints are attached in Migration 0003 after those tables exist.
create table public.class_credit_ledger_entries (
  id              bigint generated always as identity primary key,
  class_pass_id   bigint not null,
  host_id         bigint not null,
  user_id         uuid not null references public.profiles (id) on delete restrict,
  entry_type      public.credit_ledger_entry_type not null,
  credits_delta   integer not null,
  balance_after   integer not null,
  booking_item_id bigint,
  payment_id      bigint,
  actor_user_id   uuid references public.profiles (id) on delete restrict,
  idempotency_key text,
  reason          text,
  created_at      timestamptz not null default now(),

  constraint class_credit_ledger_pass_host_fk
    foreign key (class_pass_id, host_id)
    references public.participant_class_passes (id, host_id) on delete restrict,
  constraint class_credit_ledger_delta_nonzero_chk check (credits_delta <> 0),
  constraint class_credit_ledger_balance_nonneg_chk check (balance_after >= 0),
  constraint class_credit_ledger_idempotency_unique unique (idempotency_key)
);

create trigger class_credit_ledger_immutable
  before update or delete on public.class_credit_ledger_entries
  for each row execute function private.forbid_row_mutation();

create index class_credit_ledger_pass_created_idx
  on public.class_credit_ledger_entries (class_pass_id, created_at desc, id desc);
create index class_credit_ledger_user_created_idx
  on public.class_credit_ledger_entries (user_id, created_at desc);
create index class_credit_ledger_host_created_idx
  on public.class_credit_ledger_entries (host_id, created_at desc);
create index class_credit_ledger_actor_idx
  on public.class_credit_ledger_entries (actor_user_id)
  where actor_user_id is not null;

commit;

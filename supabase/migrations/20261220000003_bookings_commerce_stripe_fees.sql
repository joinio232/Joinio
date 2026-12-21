-- =============================================================================
-- Joinio Migration 0003: Platform Fee Rules, Discount Codes & Redemptions,
-- Bookings, Booking Items, Payments (Stripe Connect + Cash/PayID), Refunds,
-- Offline Platform Fee Ledger & Verified Stripe Webhook Inbox
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Commerce, Fee & Payment Enums
-- -----------------------------------------------------------------------------

create type public.fee_applies_to as enum ('event', 'class', 'class_pass');
create type public.fee_basis as enum ('per_ticket', 'per_booking');
create type public.zero_net_discount_fee_policy as enum (
  'pending_po_decision',
  'waive_fee',
  'charge_pre_discount_fee'
);

create type public.discount_funding_source as enum ('host', 'platform');
create type public.discount_type as enum ('percent', 'fixed_amount');
create type public.discount_scope_type as enum (
  'all_eligible',
  'events_only',
  'classes_only',
  'class_passes_only',
  'specific_event',
  'specific_class_series'
);
create type public.discount_redemption_status as enum ('held', 'applied', 'reversed');

create type public.booking_target_kind as enum ('event', 'class');
create type public.booking_status as enum (
  'pending_payment',
  'awaiting_manual_confirmation',
  'confirmed',
  'cancelled',
  'expired'
);
create type public.attendance_status as enum (
  'not_applicable',
  'unrecorded',
  'checked_in',
  'no_show',
  'excused'
);

create type public.booking_item_kind as enum ('event_ticket', 'class_spot');
create type public.settlement_method as enum (
  'stripe_card',
  'cash',
  'payid',
  'class_credit',
  'free'
);
create type public.pricing_tier_snapshot as enum (
  'early_bird',
  'standard',
  'free',
  'class_pass'
);

create type public.payment_method as enum ('stripe_card', 'cash', 'payid');
create type public.payment_status as enum (
  'initiated',
  'pending_customer_action',
  'awaiting_manual_confirmation',
  'succeeded',
  'failed',
  'expired',
  'cancelled'
);

create type public.refund_method as enum (
  'stripe_refund',
  'manual_cash',
  'manual_payid'
);
create type public.refund_status as enum (
  'requested',
  'pending_provider',
  'succeeded',
  'failed',
  'cancelled'
);
create type public.refund_reason as enum (
  'customer_cancelled',
  'host_cancelled',
  'duplicate',
  'dispute',
  'goodwill',
  'other'
);

create type public.offline_fee_status as enum (
  'accrued',
  'invoiced',
  'settled',
  'waived',
  'voided_refund'
);

create type public.webhook_processing_status as enum (
  'received',
  'processing',
  'processed',
  'ignored',
  'failed'
);

-- -----------------------------------------------------------------------------
-- 2. Historical Fixed Platform Fee Rules (Tiered Per-Ticket Confirmed Schedule)
-- -----------------------------------------------------------------------------
-- Confirmed Event platform fees (fixed per-ticket, never percentage-based):
--   - Free events / $0.00 tickets:          $0.00 (0 cents)
--   - Paid tickets <= $5.00 (1..500 cents): $0.15 per ticket (15 cents)
--   - Paid tickets > $5.00 (>= 501 cents):  $0.50 per ticket (50 cents)
-- Unresolved fee details kept explicit & configurable rather than hardcoded:
--   non-AUD settlement currencies, discount-threshold interactions (pre- vs post-discount),
--   refund retention rules, and offline fee billing/collection cadence.
-- -----------------------------------------------------------------------------

create table public.event_platform_fee_rules (
  id                       bigint generated always as identity primary key,
  applies_to               public.fee_applies_to not null,
  currency                 char(3) not null,
  fee_basis                public.fee_basis not null,
  min_unit_price_cents     integer not null default 0,
  max_unit_price_cents     integer,
  fixed_fee_cents          integer not null,
  applies_to_free_bookings boolean not null default false,
  zero_net_discount_policy public.zero_net_discount_fee_policy not null default 'pending_po_decision',
  effective_from           timestamptz not null,
  effective_to             timestamptz,
  is_active                boolean not null default true,
  created_by_operator_id   bigint references public.platform_operators (id) on delete restrict,
  created_at               timestamptz not null default now(),

  constraint event_platform_fee_rules_currency_chk check (currency ~ '^[A-Z]{3}$'),
  constraint event_platform_fee_rules_min_price_chk check (min_unit_price_cents >= 0),
  constraint event_platform_fee_rules_price_range_chk check (
    max_unit_price_cents is null or max_unit_price_cents >= min_unit_price_cents
  ),
  constraint event_platform_fee_rules_fee_chk check (fixed_fee_cents >= 0),
  constraint event_platform_fee_rules_window_chk check (
    effective_to is null or effective_to > effective_from
  )
);

-- Prevents overlapping active fee schedules across (applies_to, currency, price range, time window)
-- without requiring btree_gist extension.
create or replace function private.validate_fee_rule_window()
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
    from public.event_platform_fee_rules r
    where r.is_active
      and r.applies_to = new.applies_to
      and r.currency = new.currency
      and (tg_op = 'INSERT' or r.id <> new.id)
      and tstzrange(r.effective_from, coalesce(r.effective_to, 'infinity'::timestamptz), '[)')
          && tstzrange(new.effective_from, coalesce(new.effective_to, 'infinity'::timestamptz), '[)')
      and int8range(
            r.min_unit_price_cents::bigint,
            case when r.max_unit_price_cents is null then null else r.max_unit_price_cents::bigint + 1 end,
            '[)'
          )
          && int8range(
            new.min_unit_price_cents::bigint,
            case when new.max_unit_price_cents is null then null else new.max_unit_price_cents::bigint + 1 end,
            '[)'
          )
  ) then
    raise exception 'Active fee rule window and price bracket overlaps an existing rule for (%, %).',
      new.applies_to, new.currency
      using errcode = '23P01';
  end if;

  return new;
end;
$$;

create trigger event_platform_fee_rules_no_overlap
  before insert or update on public.event_platform_fee_rules
  for each row execute function private.validate_fee_rule_window();

create unique index event_platform_fee_rules_open_bracket_uidx
  on public.event_platform_fee_rules (applies_to, currency, min_unit_price_cents, coalesce(max_unit_price_cents, -1))
  where is_active and effective_to is null;
create index event_platform_fee_rules_lookup_idx
  on public.event_platform_fee_rules (applies_to, currency, min_unit_price_cents, effective_from desc)
  where is_active;
create index event_platform_fee_rules_operator_idx
  on public.event_platform_fee_rules (created_by_operator_id)
  where created_by_operator_id is not null;

-- Seed confirmed Event platform fee schedule (AUD baseline: $0 free, $0.15 <= $5, $0.50 > $5).
-- Paid tiers leave zero_net_discount_policy = 'pending_po_decision' until PO confirms whether
-- 100%-discounted paid tickets incur or waive the fixed Event fee.
insert into public.event_platform_fee_rules (
  applies_to, currency, fee_basis, min_unit_price_cents, max_unit_price_cents,
  fixed_fee_cents, applies_to_free_bookings, zero_net_discount_policy, effective_from, is_active, created_by_operator_id
) values
  ('event', 'AUD', 'per_ticket', 0,   0,    0,  false, 'waive_fee',           '2026-01-01T00:00:00Z', true, null),
  ('event', 'AUD', 'per_ticket', 1,   500,  15, false, 'pending_po_decision', '2026-01-01T00:00:00Z', true, null),
  ('event', 'AUD', 'per_ticket', 501, null, 50, false, 'pending_po_decision', '2026-01-01T00:00:00Z', true, null);

-- -----------------------------------------------------------------------------
-- 3. Discount Codes (Host-Funded vs. Platform-Funded)
-- -----------------------------------------------------------------------------

create table public.discount_codes (
  id                       bigint generated always as identity primary key,
  funding_source           public.discount_funding_source not null,
  owner_host_id            bigint references public.hosts (id) on delete cascade,
  code                     text not null,
  discount_type            public.discount_type not null,
  percent_bps              integer,
  amount_off_cents         integer,
  currency                 char(3),
  scope_type               public.discount_scope_type not null default 'all_eligible',
  target_host_id           bigint references public.hosts (id) on delete cascade,
  target_event_id          bigint references public.events (id) on delete cascade,
  target_class_series_id   bigint references public.class_series (id) on delete cascade,
  max_redemptions          integer,
  redemptions_count        integer not null default 0,
  max_redemptions_per_user integer,
  starts_at                timestamptz,
  expires_at               timestamptz,
  is_active                boolean not null default true,
  created_by_user_id       uuid not null references public.profiles (id) on delete restrict,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),

  constraint discount_codes_owner_source_chk check (
    (funding_source = 'host' and owner_host_id is not null)
    or (funding_source = 'platform' and owner_host_id is null)
  ),
  constraint discount_codes_code_format_chk check (
    code = upper(trim(code)) and code ~ '^[A-Z0-9][A-Z0-9_-]{1,31}$'
  ),
  constraint discount_codes_value_chk check (
    (discount_type = 'percent' and percent_bps between 1 and 10000 and amount_off_cents is null)
    or (discount_type = 'fixed_amount' and amount_off_cents is not null and amount_off_cents > 0 and currency ~ '^[A-Z]{3}$' and percent_bps is null)
  ),
  constraint discount_codes_scope_targets_chk check (
    (scope_type = 'specific_event' and target_event_id is not null and target_class_series_id is null)
    or (scope_type = 'specific_class_series' and target_class_series_id is not null and target_event_id is null)
    or (scope_type not in ('specific_event', 'specific_class_series') and target_event_id is null and target_class_series_id is null)
  ),
  constraint discount_codes_redemptions_chk check (
    redemptions_count >= 0
    and (max_redemptions is null or (max_redemptions > 0 and redemptions_count <= max_redemptions))
    and (max_redemptions_per_user is null or max_redemptions_per_user > 0)
  ),
  constraint discount_codes_window_chk check (
    starts_at is null or expires_at is null or expires_at > starts_at
  )
);

-- Guarantees host-funded discount targets always stay inside owner_host_id.
create or replace function private.validate_discount_code_scope()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_event_host  bigint;
  v_series_host bigint;
begin
  if new.target_event_id is not null then
    select host_id into v_event_host from public.events where id = new.target_event_id;
    if v_event_host is null then
      raise exception 'Target event not found.' using errcode = '23503';
    end if;
    if new.funding_source = 'host' and v_event_host <> new.owner_host_id then
      raise exception 'Host discount cannot target another host event.' using errcode = '42501';
    end if;
  end if;

  if new.target_class_series_id is not null then
    select host_id into v_series_host from public.class_series where id = new.target_class_series_id;
    if v_series_host is null then
      raise exception 'Target class series not found.' using errcode = '23503';
    end if;
    if new.funding_source = 'host' and v_series_host <> new.owner_host_id then
      raise exception 'Host discount cannot target another host class.' using errcode = '42501';
    end if;
  end if;

  if new.funding_source = 'host' and new.target_host_id is not null and new.target_host_id <> new.owner_host_id then
    raise exception 'Host discount cannot target another host.' using errcode = '42501';
  end if;

  return new;
end;
$$;

create trigger discount_codes_validate_scope
  before insert or update on public.discount_codes
  for each row execute function private.validate_discount_code_scope();

create trigger discount_codes_set_updated_at
  before update on public.discount_codes
  for each row execute function private.set_updated_at();

create unique index discount_codes_owner_code_uidx
  on public.discount_codes (coalesce(owner_host_id, 0::bigint), upper(code));
create index discount_codes_owner_active_idx
  on public.discount_codes (owner_host_id, is_active)
  where owner_host_id is not null;
create index discount_codes_target_host_idx
  on public.discount_codes (target_host_id)
  where target_host_id is not null;
create index discount_codes_target_event_idx
  on public.discount_codes (target_event_id)
  where target_event_id is not null;
create index discount_codes_target_series_idx
  on public.discount_codes (target_class_series_id)
  where target_class_series_id is not null;
create index discount_codes_created_by_idx on public.discount_codes (created_by_user_id);

-- -----------------------------------------------------------------------------
-- 4. Bookings & Itemized Snapshot Line Items
-- -----------------------------------------------------------------------------

create table public.bookings (
  id                     bigint generated always as identity primary key,
  public_id              uuid not null default gen_random_uuid(),
  booking_reference      text not null,
  host_id                bigint not null references public.hosts (id) on delete restrict,
  user_id                uuid not null references public.profiles (id) on delete restrict,
  target_kind            public.booking_target_kind not null,
  event_id               bigint,
  class_session_id       bigint,
  status                 public.booking_status not null,
  hold_expires_at        timestamptz,
  attendance_status      public.attendance_status not null default 'unrecorded',
  checked_in_count       integer not null default 0,
  attendance_recorded_at timestamptz,
  attendance_recorded_by uuid references public.profiles (id) on delete set null,
  cancelled_at           timestamptz,
  cancelled_by_user_id   uuid references public.profiles (id) on delete set null,
  cancellation_reason    text,
  idempotency_key        text,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),

  constraint bookings_public_id_unique unique (public_id),
  constraint bookings_reference_unique unique (booking_reference),
  constraint bookings_idempotency_unique unique (idempotency_key),
  constraint bookings_id_host_uidx unique (id, host_id),
  constraint bookings_id_event_uidx unique (id, event_id),
  constraint bookings_id_class_session_uidx unique (id, class_session_id),
  constraint bookings_target_arc_chk check (
    (target_kind = 'event' and event_id is not null and class_session_id is null)
    or (target_kind = 'class' and class_session_id is not null and event_id is null)
  ),
  constraint bookings_event_host_fk
    foreign key (event_id, host_id)
    references public.events (id, host_id) on delete restrict,
  constraint bookings_class_session_host_fk
    foreign key (class_session_id, host_id)
    references public.class_sessions (id, host_id) on delete restrict,
  constraint bookings_hold_expiry_chk check (
    status <> 'pending_payment' or (hold_expires_at is not null and hold_expires_at > created_at)
  ),
  constraint bookings_cancel_consistency_chk check (
    (status = 'cancelled' and cancelled_at is not null)
    or (status <> 'cancelled' and cancelled_at is null)
  ),
  constraint bookings_checked_in_nonneg_chk check (checked_in_count >= 0)
);

create trigger bookings_set_updated_at
  before update on public.bookings
  for each row execute function private.set_updated_at();

create unique index bookings_one_live_class_per_user_uidx
  on public.bookings (class_session_id, user_id)
  where class_session_id is not null
    and status in ('pending_payment', 'awaiting_manual_confirmation', 'confirmed');

create index bookings_user_created_idx on public.bookings (user_id, created_at desc);
create index bookings_host_created_idx on public.bookings (host_id, created_at desc);
create index bookings_event_status_idx
  on public.bookings (event_id, status)
  where event_id is not null;
create index bookings_session_status_idx
  on public.bookings (class_session_id, status)
  where class_session_id is not null;
create index bookings_expiring_holds_idx
  on public.bookings (hold_expires_at)
  where status in ('pending_payment', 'awaiting_manual_confirmation') and hold_expires_at is not null;
create index bookings_attendance_recorded_by_idx
  on public.bookings (attendance_recorded_by)
  where attendance_recorded_by is not null;
create index bookings_cancelled_by_idx
  on public.bookings (cancelled_by_user_id)
  where cancelled_by_user_id is not null;

create table public.booking_items (
  id                               bigint generated always as identity primary key,
  booking_id                       bigint not null,
  host_id                          bigint not null,
  item_kind                        public.booking_item_kind not null,
  event_id                         bigint,
  ticket_type_id                   bigint,
  class_session_id                 bigint,
  settlement_method                public.settlement_method not null,
  quantity                         integer not null default 1,
  pricing_tier_snapshot            public.pricing_tier_snapshot not null,
  unit_price_cents_snapshot        integer not null,
  line_gross_cents                 integer not null,
  host_discount_cents              integer not null default 0,
  platform_discount_cents          integer not null default 0,
  line_net_due_cents               integer not null,
  fee_rule_id                      bigint references public.event_platform_fee_rules (id) on delete restrict,
  unit_platform_fee_cents_snapshot integer not null default 0,
  line_platform_fee_cents_snapshot integer not null default 0,
  credit_cost_snapshot             integer,
  class_pass_id                    bigint,
  created_at                       timestamptz not null default now(),

  constraint booking_items_booking_host_fk
    foreign key (booking_id, host_id)
    references public.bookings (id, host_id) on delete cascade,
  constraint booking_items_booking_event_fk
    foreign key (booking_id, event_id)
    references public.bookings (id, event_id) on delete cascade,
  constraint booking_items_booking_session_fk
    foreign key (booking_id, class_session_id)
    references public.bookings (id, class_session_id) on delete cascade,
  constraint booking_items_ticket_event_fk
    foreign key (ticket_type_id, event_id)
    references public.event_ticket_types (id, event_id) on delete restrict,
  constraint booking_items_session_host_fk
    foreign key (class_session_id, host_id)
    references public.class_sessions (id, host_id) on delete restrict,
  constraint booking_items_pass_host_fk
    foreign key (class_pass_id, host_id)
    references public.participant_class_passes (id, host_id) on delete restrict,
  constraint booking_items_kind_arc_chk check (
    (item_kind = 'event_ticket' and event_id is not null and ticket_type_id is not null and class_session_id is null)
    or (item_kind = 'class_spot' and class_session_id is not null and event_id is null and ticket_type_id is null)
  ),
  constraint booking_items_credit_chk check (
    (settlement_method = 'class_credit' and class_pass_id is not null and credit_cost_snapshot is not null and credit_cost_snapshot > 0)
    or (settlement_method <> 'class_credit' and credit_cost_snapshot is null)
  ),
  constraint booking_items_qty_chk check (quantity > 0),
  constraint booking_items_money_chk check (
    unit_price_cents_snapshot >= 0
    and line_gross_cents = unit_price_cents_snapshot * quantity
    and host_discount_cents >= 0
    and platform_discount_cents >= 0
    and host_discount_cents + platform_discount_cents <= line_gross_cents
    and line_net_due_cents = line_gross_cents - host_discount_cents - platform_discount_cents
    and unit_platform_fee_cents_snapshot >= 0
    and line_platform_fee_cents_snapshot >= 0
  )
);

create index booking_items_booking_idx on public.booking_items (booking_id);
create index booking_items_host_idx on public.booking_items (host_id);
create index booking_items_ticket_event_idx
  on public.booking_items (ticket_type_id, event_id)
  where ticket_type_id is not null;
create index booking_items_session_idx
  on public.booking_items (class_session_id)
  where class_session_id is not null;
create index booking_items_pass_idx
  on public.booking_items (class_pass_id)
  where class_pass_id is not null;
create index booking_items_fee_rule_idx
  on public.booking_items (fee_rule_id)
  where fee_rule_id is not null;

-- Discount Redemptions
create table public.discount_redemptions (
  id                      bigint generated always as identity primary key,
  discount_code_id        bigint not null references public.discount_codes (id) on delete restrict,
  user_id                 uuid not null references public.profiles (id) on delete restrict,
  booking_id              bigint references public.bookings (id) on delete cascade,
  class_pass_id           bigint references public.participant_class_passes (id) on delete cascade,
  funding_source_snapshot public.discount_funding_source not null,
  code_snapshot           text not null,
  discount_applied_cents  integer not null,
  status                  public.discount_redemption_status not null default 'held',
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),

  constraint discount_redemptions_target_arc_chk check (
    ((booking_id is not null)::int + (class_pass_id is not null)::int) = 1
  ),
  constraint discount_redemptions_amount_chk check (discount_applied_cents >= 0)
);

create trigger discount_redemptions_set_updated_at
  before update on public.discount_redemptions
  for each row execute function private.set_updated_at();

create unique index discount_redemptions_booking_uidx
  on public.discount_redemptions (discount_code_id, booking_id)
  where booking_id is not null and status in ('held', 'applied');
create unique index discount_redemptions_pass_uidx
  on public.discount_redemptions (discount_code_id, class_pass_id)
  where class_pass_id is not null and status in ('held', 'applied');
create index discount_redemptions_code_user_idx
  on public.discount_redemptions (discount_code_id, user_id, status);
create index discount_redemptions_user_idx on public.discount_redemptions (user_id);
create index discount_redemptions_booking_idx
  on public.discount_redemptions (booking_id)
  where booking_id is not null;
create index discount_redemptions_pass_idx
  on public.discount_redemptions (class_pass_id)
  where class_pass_id is not null;

-- -----------------------------------------------------------------------------
-- 5. Payments (Stripe Connect + Manual Cash/PayID), Refunds, Offline Fees, Webhooks
-- -----------------------------------------------------------------------------

create table public.payments (
  id                           bigint generated always as identity primary key,
  public_id                    uuid not null default gen_random_uuid(),
  host_id                      bigint not null references public.hosts (id) on delete restrict,
  user_id                      uuid not null references public.profiles (id) on delete restrict,
  booking_id                   bigint,
  class_pass_id                bigint,
  method                       public.payment_method not null,
  status                       public.payment_status not null,
  currency                     char(3) not null,
  gross_subtotal_cents         integer not null,
  host_discount_cents          integer not null default 0,
  platform_discount_cents      integer not null default 0,
  amount_due_cents             integer not null,
  platform_fee_cents           integer not null default 0,
  stripe_application_fee_cents integer,
  amount_captured_cents        integer not null default 0,
  stripe_connected_account_id  text,
  stripe_checkout_session_id   text,
  stripe_payment_intent_id     text,
  stripe_charge_id             text,
  idempotency_key              text not null,
  manual_reference_note        text,
  confirmed_at                 timestamptz,
  confirmed_by_user_id         uuid references public.profiles (id) on delete set null,
  expires_at                   timestamptz,
  failure_reason               text,
  created_at                   timestamptz not null default now(),
  updated_at                   timestamptz not null default now(),

  constraint payments_public_id_unique unique (public_id),
  constraint payments_id_host_uidx unique (id, host_id),
  constraint payments_idempotency_unique unique (idempotency_key),
  constraint payments_stripe_session_unique unique (stripe_checkout_session_id),
  constraint payments_stripe_pi_unique unique (stripe_payment_intent_id),
  constraint payments_stripe_charge_unique unique (stripe_charge_id),
  constraint payments_target_arc_chk check (
    ((booking_id is not null)::int + (class_pass_id is not null)::int) = 1
  ),
  constraint payments_booking_host_fk
    foreign key (booking_id, host_id)
    references public.bookings (id, host_id) on delete restrict,
  constraint payments_pass_host_fk
    foreign key (class_pass_id, host_id)
    references public.participant_class_passes (id, host_id) on delete restrict,
  constraint payments_currency_chk check (currency ~ '^[A-Z]{3}$'),
  constraint payments_money_chk check (
    gross_subtotal_cents >= 0
    and host_discount_cents >= 0
    and platform_discount_cents >= 0
    and host_discount_cents + platform_discount_cents <= gross_subtotal_cents
    and amount_due_cents = gross_subtotal_cents - host_discount_cents - platform_discount_cents
    and platform_fee_cents >= 0
    and (stripe_application_fee_cents is null or stripe_application_fee_cents >= 0)
    and amount_captured_cents >= 0
    and amount_captured_cents <= amount_due_cents
  )
);

create trigger payments_set_updated_at
  before update on public.payments
  for each row execute function private.set_updated_at();

create unique index payments_one_succeeded_booking_uidx
  on public.payments (booking_id)
  where booking_id is not null and status = 'succeeded';
create unique index payments_one_succeeded_pass_uidx
  on public.payments (class_pass_id)
  where class_pass_id is not null and status = 'succeeded';

create index payments_host_created_idx on public.payments (host_id, created_at desc);
create index payments_user_created_idx on public.payments (user_id, created_at desc);
create index payments_booking_idx
  on public.payments (booking_id)
  where booking_id is not null;
create index payments_pass_idx
  on public.payments (class_pass_id)
  where class_pass_id is not null;
create index payments_confirmed_by_idx
  on public.payments (confirmed_by_user_id)
  where confirmed_by_user_id is not null;

create table public.refunds (
  id                          bigint generated always as identity primary key,
  public_id                   uuid not null default gen_random_uuid(),
  host_id                     bigint not null,
  payment_id                  bigint not null,
  booking_id                  bigint references public.bookings (id) on delete restrict,
  class_pass_id               bigint references public.participant_class_passes (id) on delete restrict,
  requested_by_user_id        uuid not null references public.profiles (id) on delete restrict,
  refund_method               public.refund_method not null,
  status                      public.refund_status not null,
  amount_cents                integer not null,
  platform_fee_refunded_cents integer not null default 0,
  credits_clawback_requested  integer,
  currency                    char(3) not null,
  reason                      public.refund_reason not null,
  reason_detail               text,
  stripe_refund_id            text,
  failure_reason              text,
  processed_at                timestamptz,
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now(),

  constraint refunds_public_id_unique unique (public_id),
  constraint refunds_stripe_refund_unique unique (stripe_refund_id),
  constraint refunds_payment_host_fk
    foreign key (payment_id, host_id)
    references public.payments (id, host_id) on delete restrict,
  constraint refunds_amount_chk check (
    amount_cents > 0
    and platform_fee_refunded_cents >= 0
    and (credits_clawback_requested is null or credits_clawback_requested >= 0)
  ),
  constraint refunds_currency_chk check (currency ~ '^[A-Z]{3}$'),
  constraint refunds_target_arc_chk check (
    (booking_id is null and class_pass_id is null)
    or ((booking_id is not null)::int + (class_pass_id is not null)::int) = 1
  )
);

create trigger refunds_set_updated_at
  before update on public.refunds
  for each row execute function private.set_updated_at();

create index refunds_payment_status_idx on public.refunds (payment_id, status);
create index refunds_host_created_idx on public.refunds (host_id, created_at desc);
create index refunds_booking_idx
  on public.refunds (booking_id)
  where booking_id is not null;
create index refunds_pass_idx
  on public.refunds (class_pass_id)
  where class_pass_id is not null;
create index refunds_requested_by_idx on public.refunds (requested_by_user_id);

-- Offline Event Platform Fee Ledger (Cash/PayID confirmations & explicit zero-net discount accruals if PO enables)
create table public.offline_platform_fee_records (
  id                   bigint generated always as identity primary key,
  host_id              bigint not null,
  booking_id           bigint not null,
  payment_id           bigint,
  fee_source           text not null default 'manual_payment',
  fee_rule_id          bigint references public.event_platform_fee_rules (id) on delete restrict,
  fee_amount_cents     integer not null,
  currency             char(3) not null,
  status               public.offline_fee_status not null default 'accrued',
  settlement_reference text,
  notes                text,
  recorded_at          timestamptz not null default now(),
  settled_at           timestamptz,
  updated_by_user_id   uuid references public.profiles (id) on delete set null,

  constraint offline_platform_fee_payment_unique unique (payment_id),
  constraint offline_platform_fee_source_chk check (
    (fee_source = 'manual_payment' and payment_id is not null)
    or (fee_source = 'zero_net_discount' and payment_id is null)
  ),
  constraint offline_platform_fee_booking_host_fk
    foreign key (booking_id, host_id)
    references public.bookings (id, host_id) on delete restrict,
  constraint offline_platform_fee_payment_host_fk
    foreign key (payment_id, host_id)
    references public.payments (id, host_id) on delete restrict,
  constraint offline_platform_fee_amount_chk check (fee_amount_cents >= 0),
  constraint offline_platform_fee_currency_chk check (currency ~ '^[A-Z]{3}$'),
  constraint offline_platform_fee_settled_chk check (
    (status = 'settled' and settled_at is not null)
    or status <> 'settled'
  )
);

create unique index offline_platform_fee_zero_net_booking_uidx
  on public.offline_platform_fee_records (booking_id)
  where fee_source = 'zero_net_discount';

create index offline_platform_fee_host_status_idx
  on public.offline_platform_fee_records (host_id, status, recorded_at desc);
create index offline_platform_fee_booking_idx
  on public.offline_platform_fee_records (booking_id);
create index offline_platform_fee_rule_idx
  on public.offline_platform_fee_records (fee_rule_id)
  where fee_rule_id is not null;
create index offline_platform_fee_updated_by_idx
  on public.offline_platform_fee_records (updated_by_user_id)
  where updated_by_user_id is not null;

-- Verified Stripe Webhook Event Inbox (service_role only)
create table public.stripe_webhook_events (
  id                bigint generated always as identity primary key,
  stripe_event_id   text not null,
  event_type        text not null,
  stripe_account_id text,
  api_version       text,
  livemode          boolean not null,
  payload           jsonb not null,
  processing_status public.webhook_processing_status not null default 'received',
  attempts          integer not null default 1,
  last_error        text,
  received_at       timestamptz not null default now(),
  processed_at      timestamptz,

  constraint stripe_webhook_events_eid_unique unique (stripe_event_id),
  constraint stripe_webhook_events_attempts_chk check (attempts >= 1)
);

create or replace function private.forbid_webhook_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Deleting rows from public.stripe_webhook_events is forbidden.'
    using errcode = '42501';
end;
$$;

create trigger stripe_webhook_events_no_delete
  before delete on public.stripe_webhook_events
  for each row execute function private.forbid_webhook_delete();

create index stripe_webhook_events_status_idx
  on public.stripe_webhook_events (processing_status, received_at)
  where processing_status in ('received', 'processing', 'failed');

-- -----------------------------------------------------------------------------
-- 6. Attach Deferred Foreign Keys on class_credit_ledger_entries
-- -----------------------------------------------------------------------------

alter table public.class_credit_ledger_entries
  add constraint class_credit_ledger_booking_item_fk
    foreign key (booking_item_id) references public.booking_items (id) on delete restrict,
  add constraint class_credit_ledger_payment_fk
    foreign key (payment_id) references public.payments (id) on delete restrict;

create index class_credit_ledger_booking_item_idx
  on public.class_credit_ledger_entries (booking_item_id)
  where booking_item_id is not null;
create index class_credit_ledger_payment_idx
  on public.class_credit_ledger_entries (payment_id)
  where payment_id is not null;

commit;

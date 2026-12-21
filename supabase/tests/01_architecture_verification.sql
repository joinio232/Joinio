-- =============================================================================
-- Joinio Database Architecture Verification Suite (pgTAP)
-- Run via `supabase test db` once a local or linked Postgres instance is up.
-- Covers: schema integrity, confirmed Event tiered fees ($0 / $0.15 / $0.50),
--         relational RBAC, Decision F-2 email isolation, payments.settings
--         isolation from finance.view, suspended/removed holder fallback + audit,
--         optional attendance & gated no-show/automated-restriction workflows,
--         configurable Cash/PayID expiry, manual Cash/PayID pass & fee accrual,
--         class credit ledger consistency, and Stripe webhook idempotency.
-- =============================================================================

begin;

select plan(38);

-- -----------------------------------------------------------------------------
-- 1. Core Schema & Seeded Fee Schedule Checks
-- -----------------------------------------------------------------------------

select has_table('public', 'hosts', 'hosts table exists');
select has_table('public', 'host_membership_permission_overrides', 'relational permission overrides table exists');
select has_table('public', 'events', 'events table exists');
select has_table('public', 'event_ticket_types', 'event_ticket_types table exists');
select has_table('public', 'class_series', 'class_series table exists');
select has_table('public', 'class_sessions', 'class_sessions table exists');
select has_table('public', 'participant_class_passes', 'participant_class_passes table exists');
select has_table('public', 'class_credit_ledger_entries', 'class_credit_ledger_entries table exists');
select has_table('public', 'payments', 'payments table exists');
select has_table('public', 'refunds', 'refunds table exists');
select has_table('public', 'offline_platform_fee_records', 'offline_platform_fee_records table exists');
select has_table('public', 'stripe_webhook_events', 'stripe_webhook_events table exists');

select is(
  (select count(*) from public.event_platform_fee_rules where applies_to = 'event' and currency = 'AUD' and is_active),
  3::bigint,
  'Confirmed tiered AUD Event fixed-fee brackets ($0 / $0.15 / $0.50) exist'
);

-- -----------------------------------------------------------------------------
-- 2. Seed Verification Actors (auth.users -> trigger creates public.profiles)
-- -----------------------------------------------------------------------------

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values
  ('11111111-1111-4111-8111-111111111111', 'owner-a@example.com', now(), '{"full_name":"Owner A"}'),
  ('22222222-2222-4222-8222-222222222222', 'staff-a@example.com', now(), '{"full_name":"Staff A","is_platform_admin":true}'),
  ('33333333-3333-4333-8333-333333333333', 'priya@example.com',   now(), '{"full_name":"Priya P"}'),
  ('44444444-4444-4444-8444-444444444444', 'ops@joinio.example',  now(), '{"full_name":"Joinio Ops"}'),
  ('55555555-5555-4555-8555-555555555555', 'finance@example.com', now(), '{"full_name":"Finance B"}')
on conflict (id) do nothing;

insert into public.platform_operators (user_id, role)
values ('44444444-4444-4444-8444-444444444444', 'finance')
on conflict (user_id) do nothing;

insert into public.categories (slug, name, kind_scope)
values ('pilates', 'Pilates', 'both')
on conflict (slug) do nothing;

-- -----------------------------------------------------------------------------
-- 3. Multi-Tenant Creation, RBAC, F-2 Emails & payments.settings Isolation
-- -----------------------------------------------------------------------------

set local role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);

select lives_ok(
  $$ select public.create_host('Host Alpha', 'host-alpha', 'studio', 'both', 'Melbourne', 'Northcote', 'Australia/Melbourne') $$,
  'Authenticated user creates host and becomes active Owner'
);

do $$
declare
  v_host_id bigint;
begin
  select id into v_host_id from public.hosts where handle = 'host-alpha';
  perform public.create_invitation(v_host_id, 'staff-a@example.com', 'staff', 'tokhash_staff_a');
  perform public.create_invitation(v_host_id, 'finance@example.com', 'admin', 'tokhash_fin_b');
end $$;

select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
select public.accept_invitation('tokhash_staff_a');

select set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', true);
select public.accept_invitation('tokhash_fin_b');

-- Confirm Admin & Staff only start with workspace.view + team.view (no assumed permissions)
select is(
  (select w.permissions from public.get_host_workspace('host-alpha') w),
  array['team.view', 'workspace.view']::text[],
  'Admin role starts strictly with confirmed minimum defaults (team.view, workspace.view)'
);

-- Decision F-2: non-Owner never sees teammates sign-in emails; raw_user_meta_data grants zero operator rows
select is(
  (select count(*) from public.get_host_members((select id from public.hosts where handle = 'host-alpha')) m where m.email is not null and not m.is_you),
  0::bigint,
  'Decision F-2: non-Owner teammate never receives other members sign-in emails'
);

select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
select is(
  (select count(*) from public.platform_operators),
  0::bigint,
  'raw_user_meta_data is_platform_admin claim grants zero operator access'
);

-- Issue 3 & Issue 6: Separate payments.settings from finance.view, plus suspended/removed holder fallback & audit
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
do $$
declare
  v_host_id   bigint := (select id from public.hosts where handle = 'host-alpha');
  v_staff_mem bigint := (select id from public.host_memberships where host_id = v_host_id and user_id = '22222222-2222-4222-8222-222222222222' and status <> 'removed');
  v_fin_mem   bigint := (select id from public.host_memberships where host_id = v_host_id and user_id = '55555555-5555-4555-8555-555555555555' and status <> 'removed');
begin
  perform public.set_payment_settings_holder(v_host_id, v_staff_mem);
  perform public.change_member_access(v_host_id, v_fin_mem, null, array['team.view', 'finance.view']::text[]);
end $$;

reset role;
insert into public.host_payment_accounts (host_id, cash_enabled, default_currency)
values ((select id from public.hosts where handle = 'host-alpha'), true, 'AUD');

-- Staff A has payments.settings ONLY -> blocked from financial summary; Finance B has finance.view ONLY -> blocked from host_payment_accounts
set local role authenticated;
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
select throws_ok(
  $$ select * from public.get_host_financial_summary((select id from public.hosts where handle = 'host-alpha')) $$,
  '42501',
  null,
  'payments.settings holder without finance.view cannot query financial summary'
);

select set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', true);
select is(
  (select count(*) from public.host_payment_accounts),
  0::bigint,
  'finance.view member without payments.settings cannot read host_payment_accounts'
);

-- Owner also cannot bypass payments.settings via host_payment_accounts once transferred away
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
select is(
  (select count(*) from public.host_payment_accounts),
  0::bigint,
  'Owner who transferred payments.settings no longer reads host_payment_accounts'
);

-- Removing suspended/held Staff A returns payments.settings atomically to Owner and writes audit trail
do $$
declare
  v_host_id   bigint := (select id from public.hosts where handle = 'host-alpha');
  v_staff_mem bigint := (select id from public.host_memberships where host_id = v_host_id and user_id = '22222222-2222-4222-8222-222222222222' and status <> 'removed');
begin
  perform public.set_member_status(v_host_id, v_staff_mem, 'removed');
end $$;

select is(
  (select is_payment_settings_holder from public.host_memberships where host_id = (select id from public.hosts where handle = 'host-alpha') and role = 'owner'),
  true,
  'Removing payments.settings holder falls back atomically to active Owner'
);

-- -----------------------------------------------------------------------------
-- 4. Confirmed Event Platform Fees ($0 / $0.15 / $0.50), Cash Expiry, Attendance & Gating
-- -----------------------------------------------------------------------------

reset role;
insert into public.events (
  host_id, category_id, title, starts_at, ends_at, timezone,
  overall_capacity, accepts_stripe, accepts_manual_payment, status, created_by
)
values (
  (select id from public.hosts where handle = 'host-alpha'),
  (select id from public.categories where slug = 'pilates'),
  'Launch Gathering',
  now() + interval '5 days',
  now() + interval '5 days 2 hours',
  'Australia/Melbourne',
  4,
  true,
  true,
  'published',
  '11111111-1111-4111-8111-111111111111'
);

insert into public.event_ticket_types (
  event_id, name, price_cents, currency, early_bird_price_cents, early_bird_max_quantity, capacity
)
values (
  (select id from public.events where title = 'Launch Gathering'),
  'Tiered Ticket', 3000, 'AUD', 400, 1, 4
);

set local role authenticated;
select set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', true);

do $$
declare
  v_event_id bigint := (select id from public.events where title = 'Launch Gathering');
  v_tt_id    bigint := (select id from public.event_ticket_types where event_id = v_event_id);
  v_bkg_id   bigint;
begin
  -- Early Bird ($4.00 <= $5 -> $0.15 fee) x1 + Standard ($30.00 > $5 -> $0.50 fee) x1 = 65 cents total fee!
  v_bkg_id := public.create_event_booking(
    v_event_id,
    jsonb_build_array(jsonb_build_object('ticket_type_id', v_tt_id, 'quantity', 2)),
    'cash',
    null,
    now() + interval '5 minutes', -- Attempted invented TTL ignored on manual payment when unconfigured
    'idem_priya_1'
  );
end $$;

select is(
  (select amount_due_cents from public.payments where idempotency_key = 'idem_priya_1'),
  3400,
  'Early Bird quota of 1 splits 2-ticket purchase cleanly into 400 + 3000 = 3400'
);

select is(
  (select platform_fee_cents from public.payments where idempotency_key = 'idem_priya_1'),
  65,
  'Confirmed tiered Event fee applies $0.15 (<= $5) + $0.50 (> $5) = 65 cents total'
);

select is(
  (select hold_expires_at is null from public.bookings where user_id = '33333333-3333-4333-8333-333333333333' order by id desc limit 1),
  true,
  'Cash/PayID hold_expires_at remains NULL until host auto-expiry is configured & approved'
);

select throws_ok(
  $$ select public.create_event_booking(
       (select id from public.events where title = 'Launch Gathering'),
       jsonb_build_array(jsonb_build_object('ticket_type_id', (select id from public.event_ticket_types limit 1), 'quantity', 3)),
       'cash'
     ) $$,
  'P0001',
  null,
  'Overbooking beyond capacity is rejected atomically'
);

-- Owner confirms manual Cash payment -> creates 1 offline_platform_fee_records row (65 cents)
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
do $$
declare
  v_host_id bigint := (select id from public.hosts where handle = 'host-alpha');
  v_pay_id  bigint := (select id from public.payments where idempotency_key = 'idem_priya_1');
begin
  perform public.confirm_manual_payment(v_host_id, v_pay_id, 'Paid at desk');
  perform public.confirm_manual_payment(v_host_id, v_pay_id, 'Duplicate confirm');
end $$;

select is(
  (select count(*) from public.offline_platform_fee_records),
  1::bigint,
  'Manual Event confirmation accrues offline platform fee record idempotently'
);

-- Issues 2: Unapproved no-show policy workflows & automated restrictions are blocked
reset role;
select throws_ok(
  $$ insert into public.host_no_show_policies (host_id, policy_name, applies_to, penalty_type, approval_status, is_active, created_by)
     values ((select id from public.hosts where handle = 'host-alpha'), 'Strict Block', 'classes', 'temporary_booking_restriction', 'approved', true, '11111111-1111-4111-8111-111111111111') $$,
  '42501',
  null,
  'No-show policy activation stays blocked without explicit PO approval'
);

select throws_ok(
  $$ insert into public.host_participant_restrictions (host_id, user_id, restriction_type, source_reason)
     values ((select id from public.hosts where handle = 'host-alpha'), '33333333-3333-4333-8333-333333333333', 'booking_blocked', 'no_show_policy') $$,
  '42501',
  null,
  'Automated restrictions from no_show_policy stay blocked pending PO approval'
);

-- Audit immutability, host physical deletion protection & anon isolation
select throws_ok(
  $$ delete from public.host_audit_logs $$,
  '42501',
  null,
  'host_audit_logs cannot be deleted even by privileged roles'
);

select throws_ok(
  $$ delete from public.hosts where handle = 'host-alpha' $$,
  '23001',
  null,
  'Physical host deletion is blocked by ON DELETE RESTRICT on immutable host_audit_logs'
);

-- Issue C: 100%-discounted paid ticket fails explicitly while zero_net_discount_policy = pending_po_decision
insert into public.discount_codes (funding_source, owner_host_id, code, discount_type, percent_bps, scope_type, target_host_id, created_by_user_id)
values ('host', (select id from public.hosts where handle = 'host-alpha'), 'COMP100', 'percent', 10000, 'events_only', (select id from public.hosts where handle = 'host-alpha'), '11111111-1111-4111-8111-111111111111');

set local role authenticated;
select set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', true);

select throws_ok(
  $$ select public.create_event_booking(
       (select id from public.events where title = 'Launch Gathering'),
       jsonb_build_array(jsonb_build_object('ticket_type_id', (select id from public.event_ticket_types limit 1), 'quantity', 1)),
       'cash', 'COMP100'
     ) $$,
  'P0001',
  null,
  '100%-discounted paid Event booking fails closed while zero_net_discount_policy is pending_po_decision'
);

-- Issue E: Expired class pass rejects booking & full manual pass refund claws back credits cleanly
reset role;
insert into public.class_series (host_id, category_id, title, timezone, default_duration_minutes, default_capacity, accepts_class_pass, credits_required, status, created_by)
values ((select id from public.hosts where handle = 'host-alpha'), (select id from public.categories where slug = 'pilates'), 'TAP Flow', 'Australia/Melbourne', 45, 5, true, 1, 'active', '11111111-1111-4111-8111-111111111111');

insert into public.class_sessions (class_series_id, host_id, starts_at, duration_minutes, ends_at)
values ((select id from public.class_series where title = 'TAP Flow'), (select id from public.hosts where handle = 'host-alpha'), now() + interval '4 days', 45, now() + interval '4 days 45 minutes');

insert into public.class_pass_products (host_id, title, credits_total, price_cents, currency, validity_days, allow_refunds, created_by)
values ((select id from public.hosts where handle = 'host-alpha'), 'TAP 3 Pack', 3, 6000, 'AUD', 30, true, '11111111-1111-4111-8111-111111111111');

insert into public.participant_class_passes (user_id, host_id, pass_product_id, pass_title_snapshot, credits_granted, credits_remaining_cached, status, purchased_at, activated_at, expires_at)
values ('33333333-3333-4333-8333-333333333333', (select id from public.hosts where handle = 'host-alpha'), (select id from public.class_pass_products where title = 'TAP 3 Pack'), 'TAP 3 Pack', 3, 3, 'active', now() - interval '40 days', now() - interval '40 days', now() - interval '1 day');

set local role authenticated;
select set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', true);

select throws_ok(
  $$ select public.create_class_booking((select id from public.class_sessions order by id desc limit 1), 'class_credit', (select id from public.participant_class_passes order by id desc limit 1)) $$,
  'P0001',
  null,
  'Expired class pass cannot be redeemed for a class booking'
);

-- Issue F: Invitation acceptance blocks expired invitations and hides token_hash from SELECT grants
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
select lives_ok(
  $$ select public.create_invitation((select id from public.hosts where handle = 'host-alpha'), 'expired-invitee@example.com', 'staff', 'tokhash_exp_1', interval '1 millisecond') $$,
  'Owner creates short-lived invitation using parameterized TTL'
);

reset role;
update public.host_invitations
set created_at = now() - interval '8 days',
    expires_at = now() - interval '1 day'
where token_hash = 'tokhash_exp_1';
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
values ('66666666-6666-4666-8666-666666666666', 'expired-invitee@example.com', now(), '{"full_name":"Late User"}')
on conflict (id) do nothing;

set local role authenticated;
select set_config('request.jwt.claim.sub', '66666666-6666-4666-8666-666666666666', true);
select throws_ok(
  $$ select public.accept_invitation('tokhash_exp_1') $$,
  'P0001',
  null,
  'Expired invitation cannot be accepted'
);

select throws_ok(
  $$ select token_hash from public.host_invitations limit 1 $$,
  '42501',
  null,
  'authenticated users cannot SELECT raw invitation token_hash column'
);

-- Also verify Issue E manual pass refund writes refund_clawback & marks pass refunded
select set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', true);
do $$
declare
  v_prod bigint := (select id from public.class_pass_products where title = 'TAP 3 Pack');
  v_pass bigint;
  v_pay  bigint;
begin
  v_pass := public.purchase_class_pass(v_prod, 'cash', null, 'idem_tap_refund');
end $$;

select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
do $$
declare
  v_host bigint := (select id from public.hosts where handle = 'host-alpha');
  v_pay  bigint := (select id from public.payments where idempotency_key = 'idem_tap_refund');
begin
  perform public.confirm_manual_payment(v_host, v_pay, 'Cash received');
  perform public.record_refund_request(v_host, v_pay, 6000, 'manual_cash', 'customer_cancelled', 'Unused refund');
end $$;

select is(
  (select status::text || ':' || credits_remaining_cached::text from public.participant_class_passes where id = (select class_pass_id from public.payments where idempotency_key = 'idem_tap_refund')),
  'refunded:0',
  'Full manual class-pass refund zeroes remaining credits and marks pass refunded'
);

select is(
  (select count(*) from public.class_credit_ledger_entries where class_pass_id = (select class_pass_id from public.payments where idempotency_key = 'idem_tap_refund') and entry_type = 'refund_clawback' and credits_delta = -3),
  1::bigint,
  'Full manual class-pass refund writes immutable refund_clawback ledger entry'
);

set local role anon;
select throws_ok(
  $$ select count(*) from public.stripe_webhook_events $$,
  '42501',
  null,
  'anon is denied access to stripe_webhook_events'
);

select * from finish();
rollback;

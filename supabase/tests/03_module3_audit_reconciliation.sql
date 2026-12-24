-- =============================================================================
-- Joinio Module 3 Audit Reconciliation PostgreSQL Verification Suite
-- Verifies forward migration 20261224000001_module3_audit_reconciliation.sql:
--   1. cancel_booking() fails closed on class-pass credits: does NOT emit
--      restore_cancellation / restore_host_cancelled or alter credit balances
--      (neither participant self-cancel nor host cancel with default false).
--   2. Manual host credit adjustment remains explicit via adjust_class_credits().
--   3. host_participant_restrictions checks r.starts_at <= now() and
--      (r.ends_at IS NULL OR r.ends_at > now()) consistently in
--      create_event_booking(), create_class_booking(), and purchase_class_pass().
--   4. Restricted participants receive only the approved generic error message
--      and cannot read internal_note, participant_reason, source_reason,
--      policy_id, or triggering_booking_id via direct SELECT under RLS.
--
-- Note: Written as pure PL/pgSQL assertions (matching 02_module2_events_classes.sql)
-- so it runs via either `supabase test db` or standalone PostgreSQL once available.
-- =============================================================================

begin;

do $$
declare
  v_owner_id      uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  v_participant   uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  v_host_id       bigint;
  v_event_cat     smallint;
  v_class_cat     smallint;
  v_event_id      bigint;
  v_tt_id         bigint;
  v_series_id     bigint;
  v_session_id    bigint;
  v_pass_prod_id  bigint;
  v_pass_id       bigint;
  v_booking_id    bigint;
  v_booking_host  bigint;
  v_bal_before    integer;
  v_bal_after     integer;
  v_restore_cnt   bigint;
  v_seen_rows     bigint;
  v_err_msg       text;
  v_err_code      text;
begin
  insert into auth.users (id, email, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, aud, role)
  values
    (v_owner_id,    'm3-owner@example.com',       now(), now(), now(), '{}', '{"full_name":"M3 Owner"}',       'authenticated', 'authenticated'),
    (v_participant, 'm3-participant@example.com', now(), now(), now(), '{}', '{"full_name":"M3 Participant"}', 'authenticated', 'authenticated')
  on conflict (id) do nothing;

  insert into public.profiles (id, full_name)
  values
    (v_owner_id, 'M3 Owner'),
    (v_participant, 'M3 Participant')
  on conflict (id) do nothing;

  select id into v_event_cat from public.categories where is_active and kind_scope in ('event', 'both') limit 1;
  select id into v_class_cat from public.categories where is_active and kind_scope in ('class', 'both') limit 1;

  perform set_config('request.jwt.claim.sub', v_owner_id::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);

  select ph.id into v_host_id
  from public.create_host('M3 Audit Studio', 'm3-audit-studio', 'studio', 'both', 'Melbourne', 'Northcote', 'Australia/Melbourne') ph;

  insert into public.events (
    host_id, category_id, title, starts_at, ends_at, timezone,
    city, venue_name, overall_capacity, status, created_by
  )
  values (
    v_host_id, v_event_cat, 'M3 Free Event',
    now() + interval '5 days', now() + interval '5 days 2 hours',
    'Australia/Melbourne', 'Melbourne', 'Studio Hall', 10, 'published', v_owner_id
  )
  returning id into v_event_id;

  insert into public.event_ticket_types (event_id, name, price_cents, currency, capacity, is_active)
  values (v_event_id, 'Free Spot', 0, 'AUD', 10, true)
  returning id into v_tt_id;

  insert into public.class_series (
    host_id, category_id, title, timezone, default_duration_minutes,
    default_capacity, drop_in_price_cents, currency,
    accepts_class_pass, credits_required, status, created_by
  )
  values (
    v_host_id, v_class_cat, 'M3 Credit Class', 'Australia/Melbourne', 50,
    10, 2500, 'AUD', true, 1, 'active', v_owner_id
  )
  returning id into v_series_id;

  insert into public.class_sessions (class_series_id, host_id, starts_at, duration_minutes, ends_at)
  values (v_series_id, v_host_id, now() + interval '5 days', 50, now() + interval '5 days 50 minutes')
  returning id into v_session_id;

  insert into public.class_pass_products (
    host_id, title, credits_total, price_cents, currency, validity_days,
    applies_to_all_series, is_active, created_by
  )
  values (v_host_id, 'M3 5 Pack', 5, 0, 'AUD', 90, true, true, v_owner_id)
  returning id into v_pass_prod_id;

  -- Switch to participant to redeem a free class pass and verify fail-closed cancellation.
  perform set_config('request.jwt.claim.sub', v_participant::text, true);

  v_pass_id := public.purchase_class_pass(v_pass_prod_id, null, null, 'm3_pass_1');
  v_booking_id := public.create_class_booking(v_session_id, 'class_credit', v_pass_id, null, 'm3_cls_1');

  select credits_remaining_cached into v_bal_before
  from public.participant_class_passes
  where id = v_pass_id;
  assert v_bal_before = 4, format('Expected balance 4 after redemption, got %s', v_bal_before);

  -- 1a. Participant self-cancel must NOT restore credits or insert restore_cancellation.
  perform public.cancel_booking(v_booking_id, 'Early cancel', false);

  select credits_remaining_cached into v_bal_after
  from public.participant_class_passes
  where id = v_pass_id;
  assert v_bal_after = 4, format('Participant cancel must fail closed (stay 4), got %s', v_bal_after);

  -- 1b. Host manager cancel with default p_forfeit_credit=false must ALSO fail closed.
  v_booking_host := public.create_class_booking(v_session_id, 'class_credit', v_pass_id, null, 'm3_cls_2');
  perform set_config('request.jwt.claim.sub', v_owner_id::text, true);
  perform public.cancel_booking(v_booking_host, 'Host cancel', false);

  select credits_remaining_cached into v_bal_after
  from public.participant_class_passes
  where id = v_pass_id;
  assert v_bal_after = 3, format('Host cancel must fail closed without automatic restore (stay 3), got %s', v_bal_after);

  select count(*) into v_restore_cnt
  from public.class_credit_ledger_entries
  where class_pass_id = v_pass_id
    and entry_type in ('restore_cancellation', 'restore_host_cancelled', 'forfeit_late_cancel');
  assert v_restore_cnt = 0, format('Expected 0 auto restore/forfeit ledger entries, got %s', v_restore_cnt);

  -- 2. Explicit manual adjustment by passes.manage holder still works.
  perform public.adjust_class_credits(v_host_id, v_pass_id, 1, 'Manual host credit return', 'm3_manual_1');
  select credits_remaining_cached into v_bal_after
  from public.participant_class_passes
  where id = v_pass_id;
  assert v_bal_after = 4, format('Expected explicit manual adjust_class_credits to set balance to 4, got %s', v_bal_after);

  -- 3a. Future-scheduled restriction (starts_at > now()) must NOT block booking or pass purchase.
  insert into public.host_participant_restrictions (
    host_id, user_id, restriction_type, source_reason, status,
    starts_at, ends_at, participant_reason, internal_note, created_by_user_id
  )
  values (
    v_host_id, v_participant, 'booking_blocked', 'manual', 'active',
    now() + interval '2 days', now() + interval '10 days',
    'SENSITIVE_PARTICIPANT_REASON', 'TOP_SECRET_INTERNAL_NOTE', v_owner_id
  );

  perform set_config('request.jwt.claim.sub', v_participant::text, true);
  perform public.create_event_booking(
    v_event_id,
    jsonb_build_array(jsonb_build_object('ticket_type_id', v_tt_id, 'quantity', 1)),
    null, null, null, 'm3_evt_future_ok'
  );
  perform public.purchase_class_pass(v_pass_prod_id, null, null, 'm3_pass_future_ok');

  -- 3b. Active restriction (starts_at <= now()) blocks event, class & pass purchase with generic message.
  update public.host_participant_restrictions
  set starts_at = now() - interval '1 minute'
  where host_id = v_host_id and user_id = v_participant;

  v_err_code := null; v_err_msg := null;
  begin
    perform public.create_event_booking(
      v_event_id,
      jsonb_build_array(jsonb_build_object('ticket_type_id', v_tt_id, 'quantity', 1)),
      null, null, null, 'm3_evt_blocked'
    );
  exception when sqlstate '42501' then
    v_err_code := sqlstate;
    v_err_msg := sqlerrm;
  end;
  assert v_err_code = '42501', 'Active restriction must block event booking with 42501.';
  assert v_err_msg = 'Booking with this host is currently restricted.', format('Unexpected event error message: %s', v_err_msg);

  v_err_code := null; v_err_msg := null;
  begin
    perform public.create_class_booking(v_session_id, 'class_credit', v_pass_id, null, 'm3_cls_blocked');
  exception when sqlstate '42501' then
    v_err_code := sqlstate;
    v_err_msg := sqlerrm;
  end;
  assert v_err_code = '42501', 'Active restriction must block class booking with 42501.';
  assert v_err_msg = 'Booking with this host is currently restricted.', format('Unexpected class error message: %s', v_err_msg);

  v_err_code := null; v_err_msg := null;
  begin
    perform public.purchase_class_pass(v_pass_prod_id, null, null, 'm3_pass_blocked');
  exception when sqlstate '42501' then
    v_err_code := sqlstate;
    v_err_msg := sqlerrm;
  end;
  assert v_err_code = '42501', 'Active restriction must block pass purchase with 42501.';
  assert v_err_msg = 'Purchasing with this host is currently restricted.', format('Unexpected pass error message: %s', v_err_msg);

  -- 4. Restricted participant must NOT read restriction rows/reasons directly under RLS.
  select count(*) into v_seen_rows
  from public.host_participant_restrictions
  where host_id = v_host_id and user_id = v_participant;
  assert v_seen_rows = 0, format('Participant must see 0 restriction rows via direct SELECT, saw %s', v_seen_rows);

  -- 3c. Expired restriction (ends_at <= now()) must NOT block booking.
  update public.host_participant_restrictions
  set starts_at = now() - interval '2 days',
      ends_at = now() - interval '1 minute'
  where host_id = v_host_id and user_id = v_participant;

  perform public.create_event_booking(
    v_event_id,
    jsonb_build_array(jsonb_build_object('ticket_type_id', v_tt_id, 'quantity', 1)),
    null, null, null, 'm3_evt_expired_ok'
  );
end $$;

rollback;

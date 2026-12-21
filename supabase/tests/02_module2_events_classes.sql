-- =============================================================================
-- Joinio Module 2 (Events & Classes) PostgreSQL Verification Suite
-- Verifies forward migrations 20261221000001 + 20261221000002:
--   - Active categories catalog
--   - Event draft creation, editing, ticket configuration, capacity rules,
--     duplicate active ticket name rejection, publish, unpublish (blocked when
--     bookings exist), cancel (blocked on completed)
--   - Non-clobbering partial updates on upsert_event_ticket_type and
--     upsert_class_series
--   - Integer minor units & ^data: image storage path guard
--   - Class series, single-slot add/edit/deactivate + bulk replace, archived guard,
--     idempotent + DST-accurate session generation (spring-forward & fall-back),
--     individual session overrides, series pause/resume, cancellation traceability,
--     and propagate_series_capacity preserving cancelled historical sessions
--   - Fail-closed RBAC, cross-host isolation & private trigger execute revokes
-- =============================================================================

begin;

do $$
declare
  v_owner_id    uuid := '11111111-1111-4111-8111-111111111111';
  v_staff_id    uuid := '22222222-2222-4222-8222-222222222222';
  v_outsider_id uuid := '33333333-3333-4333-8333-333333333333';

  v_host_id     bigint;
  v_staff_mem   bigint;
  v_event_cat   smallint;
  v_class_cat   smallint;

  v_event       public.events;
  v_ticket_1    public.event_ticket_types;
  v_ticket_chk  public.event_ticket_types;
  v_series      public.class_series;
  v_slot        public.class_recurrence_slots;
  v_gen_count_1 integer;
  v_gen_count_2 integer;
  v_sessions    public.class_sessions[];
  v_fall_sess   public.class_sessions[];
  v_err_state   text;
  v_cancelled_cap integer;
  v_active_cap    integer;
  v_booking_id    bigint;
begin
  -- Seed test profiles via auth.users simulation
  insert into auth.users (id, email, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, aud, role)
  values
    (v_owner_id,    'm2-owner@example.com',    now(), now(), now(), '{}', '{"full_name":"M2 Owner"}',    'authenticated', 'authenticated'),
    (v_staff_id,    'm2-staff@example.com',    now(), now(), now(), '{}', '{"full_name":"M2 Staff"}',    'authenticated', 'authenticated'),
    (v_outsider_id, 'm2-outsider@example.com', now(), now(), now(), '{}', '{"full_name":"M2 Outsider"}', 'authenticated', 'authenticated')
  on conflict (id) do nothing;

  insert into public.profiles (id, full_name)
  values
    (v_owner_id, 'M2 Owner'),
    (v_staff_id, 'M2 Staff'),
    (v_outsider_id, 'M2 Outsider')
  on conflict (id) do nothing;

  select id into v_event_cat from public.categories where is_active and kind_scope in ('event', 'both') limit 1;
  select id into v_class_cat from public.categories where is_active and kind_scope in ('class', 'both') limit 1;
  assert v_event_cat is not null and v_class_cat is not null, 'Active categories must be seeded.';

  -- Sign in as Owner & create Host
  perform set_config('request.jwt.claim.sub', v_owner_id::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);

  select ph.id into v_host_id
  from public.create_host('Module Two Studio', 'module-two-studio', 'studio', 'both', 'Melbourne', 'Fitzroy', 'Australia/Melbourne') ph;

  -- Add Staff member (fail-closed defaults)
  insert into public.host_memberships (host_id, user_id, role, status)
  values (v_host_id, v_staff_id, 'staff', 'active')
  returning id into v_staff_mem;

  -- 1. Reject base64 data URI in storage path column
  v_err_state := null;
  begin
    perform public.upsert_event(
      v_host_id, null, v_event_cat, 'Bad Image Event', '',
      'data:image/png;base64,AAA',
      '2026-11-10T09:00:00Z'::timestamptz, '2026-11-10T11:00:00Z'::timestamptz,
      'Australia/Melbourne', 'Melbourne', 'Fitzroy', 'Hall', '', '', 50
    );
  exception when sqlstate '22023' or sqlstate 'P0001' then
    v_err_state := sqlstate;
  end;
  assert v_err_state is not null, 'Base64 data URL image payload must be rejected by upsert_event.';

  -- 2. Create Event draft with incomplete venue/city & validate publish fails
  select * into v_event from public.upsert_event(
    v_host_id, null, v_event_cat, 'Open Clay Gathering', 'Hands-on demonstration.',
    'hosts/' || v_host_id || '/events/cover.jpg',
    now() + interval '10 days', now() + interval '10 days 3 hours',
    'Australia/Melbourne', '', '', '', '', '', 30
  );
  assert v_event.status = 'draft', 'Event must start as draft.';

  v_err_state := null;
  begin
    perform public.publish_event(v_host_id, v_event.id);
  exception when sqlstate 'P0001' then
    v_err_state := sqlstate;
  end;
  assert v_err_state = 'P0001', 'Incomplete draft without city/venue/tickets must fail publish.';

  -- Update details & test ticket type cap + duplicate name + partial-update non-clobbering
  select * into v_event from public.upsert_event(
    v_host_id, v_event.id, v_event_cat, 'Open Clay Gathering', 'Hands-on demonstration.',
    'hosts/' || v_host_id || '/events/cover.jpg',
    now() + interval '10 days', now() + interval '10 days 3 hours',
    'Australia/Melbourne', 'Melbourne', 'Fitzroy', 'Studio Warehouse', '10 Brunswick St', 'Studio Team', 30
  );

  v_err_state := null;
  begin
    perform public.upsert_event_ticket_type(
      p_host_id => v_host_id, p_event_id => v_event.id, p_name => 'Too Big Tier',
      p_price_cents => 2500, p_currency => 'AUD', p_capacity => 35, p_min_per_order => 1, p_max_per_order => 4, p_is_active => true
    );
  exception when sqlstate 'P0001' then
    v_err_state := sqlstate;
  end;
  assert v_err_state = 'P0001', 'Ticket tier exceeding overall_capacity must be rejected.';

  select * into v_ticket_1 from public.upsert_event_ticket_type(
    p_host_id => v_host_id, p_event_id => v_event.id, p_name => 'Community Free',
    p_description => 'Complimentary', p_price_cents => 0, p_currency => 'AUD', p_capacity => 10, p_min_per_order => 1, p_max_per_order => 2, p_is_active => true
  );

  -- Duplicate active ticket name (case-insensitive) must fail with 23505
  v_err_state := null;
  begin
    perform public.upsert_event_ticket_type(
      p_host_id => v_host_id, p_event_id => v_event.id, p_name => '  community free ',
      p_price_cents => 0, p_currency => 'AUD', p_capacity => 5
    );
  exception when sqlstate '23505' then
    v_err_state := sqlstate;
  end;
  assert v_err_state = '23505', 'Duplicate active ticket name must be rejected.';

  -- Partial update on ticket type must NOT clobber description/max_per_order/capacity
  select * into v_ticket_chk from public.upsert_event_ticket_type(
    p_host_id => v_host_id, p_event_id => v_event.id, p_ticket_type_id => v_ticket_1.id, p_sort_order => 1
  );
  assert v_ticket_chk.description = 'Complimentary', 'Partial ticket update must keep description.';
  assert v_ticket_chk.max_per_order = 2, 'Partial ticket update must keep max_per_order.';
  assert v_ticket_chk.capacity = 10, 'Partial ticket update must keep capacity.';

  perform public.upsert_event_ticket_type(
    p_host_id => v_host_id, p_event_id => v_event.id, p_name => 'Workshop Paid',
    p_description => 'Full materials', p_price_cents => 2500, p_currency => 'AUD', p_capacity => 20, p_min_per_order => 1, p_max_per_order => 4, p_is_active => true
  );

  -- Publish -> Unpublish -> Re-publish (succeeds with 0 bookings)
  select * into v_event from public.publish_event(v_host_id, v_event.id);
  assert v_event.status = 'published', 'Valid event must publish cleanly.';

  select * into v_event from public.unpublish_event(v_host_id, v_event.id);
  assert v_event.status = 'draft', 'Published event without bookings must unpublish to draft.';

  select * into v_event from public.publish_event(v_host_id, v_event.id);
  assert v_event.status = 'published', 'Event must re-publish cleanly.';

  -- Once a booking exists, unpublish_event must fail closed
  select public.create_event_booking(
    v_event.id, jsonb_build_array(jsonb_build_object('ticket_type_id', v_ticket_1.id, 'quantity', 1)),
    null, null, null, 'm2_unpub_guard'
  ) into v_booking_id;
  v_err_state := null;
  begin
    perform public.unpublish_event(v_host_id, v_event.id);
  exception when sqlstate 'P0001' then
    v_err_state := sqlstate;
  end;
  assert v_err_state = 'P0001', 'Unpublishing event with active bookings must be blocked.';

  -- Empty cancellation reason rejected (22023)
  v_err_state := null;
  begin
    perform public.cancel_event(v_host_id, v_event.id, '   ');
  exception when sqlstate '22023' then
    v_err_state := sqlstate;
  end;
  assert v_err_state = '22023', 'Blank cancellation reason must be rejected by cancel_event.';

  -- Cancel blocked on completed events
  update public.events set status = 'completed' where id = v_event.id;
  v_err_state := null;
  begin
    perform public.cancel_event(v_host_id, v_event.id, 'Too late');
  exception when sqlstate 'P0001' then
    v_err_state := sqlstate;
  end;
  assert v_err_state = 'P0001', 'Completed event must reject cancel_event.';

  -- 3. Staff without permissions & Outsider must be blocked (42501)
  perform set_config('request.jwt.claim.sub', v_staff_id::text, true);
  v_err_state := null;
  begin
    perform public.upsert_event(p_host_id => v_host_id, p_category_id => v_event_cat, p_title => 'No Perm', p_starts_at => now() + interval '3 days', p_ends_at => now() + interval '3 days 1 hour');
  exception when sqlstate '42501' then
    v_err_state := sqlstate;
  end;
  assert v_err_state = '42501', 'Staff without events.manage must be denied.';

  perform set_config('request.jwt.claim.sub', v_outsider_id::text, true);
  v_err_state := null;
  begin
    perform public.upsert_class_series(
      p_host_id => v_host_id, p_category_id => v_class_cat, p_title => 'Hijack',
      p_timezone => 'Australia/Melbourne', p_default_duration_minutes => 50, p_default_capacity => 10
    );
  exception when sqlstate '42501' then
    v_err_state := sqlstate;
  end;
  assert v_err_state = '42501', 'Cross-host outsider must be denied.';

  -- 4. Switch back to Owner: Class series partial-update, single-slot CRUD, DST (spring + fall), idempotency
  perform set_config('request.jwt.claim.sub', v_owner_id::text, true);
  select * into v_series from public.upsert_class_series(
    p_host_id => v_host_id, p_category_id => v_class_cat, p_title => 'Morning Reformer',
    p_description => 'Core strength', p_timezone => 'Australia/Melbourne',
    p_default_duration_minutes => 50, p_default_capacity => 10,
    p_default_location => 'Studio A', p_default_leader => 'Maya',
    p_city => 'Melbourne', p_suburb => 'Fitzroy',
    p_is_recurring => true, p_recurrence_frequency => 'weekly', p_recurrence_interval => 1,
    p_series_starts_on => date '2026-04-01', p_drop_in_price_cents => 3000, p_currency => 'AUD'
  );

  -- Partial update on class_series must NOT wipe description/duration/price/dates
  select * into v_series from public.upsert_class_series(
    p_host_id => v_host_id, p_series_id => v_series.id, p_title => 'Morning Reformer Updated'
  );
  assert v_series.description = 'Core strength', 'Partial class update must preserve description.';
  assert v_series.default_duration_minutes = 50, 'Partial class update must preserve duration.';
  assert v_series.drop_in_price_cents = 3000, 'Partial class update must preserve drop_in_price_cents.';
  assert v_series.series_starts_on = date '2026-04-01', 'Partial class update must preserve series_starts_on.';

  perform public.replace_class_recurrence_slots(
    v_host_id, v_series.id,
    '[
      {"day_of_week": 6, "local_start_time": "07:00"},
      {"day_of_week": 0, "local_start_time": "07:00"}
    ]'::jsonb
  );

  -- Single-slot add, edit, deactivate (preserves historical row)
  select * into v_slot from public.upsert_class_recurrence_slot(
    p_host_id => v_host_id, p_series_id => v_series.id,
    p_day_of_week => 3::smallint, p_local_start_time => time '18:00'
  );
  select * into v_slot from public.upsert_class_recurrence_slot(
    p_host_id => v_host_id, p_series_id => v_series.id, p_slot_id => v_slot.id,
    p_local_start_time => time '18:30', p_leader_override => 'Jordan'
  );
  assert v_slot.local_start_time = time '18:30' and v_slot.leader_override = 'Jordan';
  select * into v_slot from public.deactivate_class_recurrence_slot(v_host_id, v_series.id, v_slot.id);
  assert v_slot.is_active = false;

  -- Generate spring-forward DST weekend (Oct 3-4, 2026 Melbourne: AEST +10 -> AEDT +11)
  select count(*) into v_gen_count_1
  from public.generate_class_sessions(v_host_id, v_series.id, date '2026-10-03', date '2026-10-04');
  assert v_gen_count_1 = 2, 'Expected 2 sessions across Oct 3-4 weekend, got ' || v_gen_count_1;

  -- Idempotency check
  select count(*) into v_gen_count_2
  from public.generate_class_sessions(v_host_id, v_series.id, date '2026-10-03', date '2026-10-04');
  assert v_gen_count_2 = 0, 'Re-running generation must create 0 duplicates.';

  select array_agg(cs order by cs.starts_at) into v_sessions
  from public.class_sessions cs where cs.class_series_id = v_series.id and cs.starts_at >= '2026-10-01'::timestamptz;
  assert v_sessions[1].starts_at = '2026-10-02T21:00:00Z'::timestamptz, 'Pre-DST Oct 3 07:00 Melbourne mismatch';
  assert v_sessions[2].starts_at = '2026-10-03T20:00:00Z'::timestamptz, 'Post-DST Oct 4 07:00 Melbourne mismatch';

  -- Generate fall-back DST weekend (Apr 4-5, 2026 Melbourne: AEDT +11 -> AEST +10)
  perform * from public.generate_class_sessions(v_host_id, v_series.id, date '2026-04-04', date '2026-04-05');
  select array_agg(cs order by cs.starts_at) into v_fall_sess
  from public.class_sessions cs where cs.class_series_id = v_series.id and cs.starts_at < '2026-05-01'::timestamptz;
  assert v_fall_sess[1].starts_at = '2026-04-03T20:00:00Z'::timestamptz, 'Fall-back Apr 4 07:00 Melbourne mismatch';
  assert v_fall_sess[2].starts_at = '2026-04-04T21:00:00Z'::timestamptz, 'Fall-back Apr 5 07:00 Melbourne mismatch';

  -- Edit individual session capacity override & verify sibling unaffected
  perform public.update_class_session(
    v_host_id, v_sessions[1].id, null, null, 5, 'Small Room', null, null
  );
  assert (select effective_capacity from public.class_sessions where id = v_sessions[1].id) = 5;
  assert (select effective_capacity from public.class_sessions where id = v_sessions[2].id) = 10;

  -- Cancel a future session, then change series default_capacity: cancelled session MUST retain old capacity
  declare
    v_fut_active    public.class_sessions;
    v_fut_cancelled public.class_sessions;
  begin
    select * into v_fut_active from public.create_class_session(v_host_id, v_series.id, now() + interval '5 days', 50);
    select * into v_fut_cancelled from public.create_class_session(v_host_id, v_series.id, now() + interval '6 days', 50);
    perform public.cancel_class_session(v_host_id, v_fut_cancelled.id, 'Maintenance');

    perform public.upsert_class_series(p_host_id => v_host_id, p_series_id => v_series.id, p_default_capacity => 14);
    select effective_capacity into v_active_cap from public.class_sessions where id = v_fut_active.id;
    select effective_capacity into v_cancelled_cap from public.class_sessions where id = v_fut_cancelled.id;
    assert v_active_cap = 14, 'Scheduled future session without override must sync capacity (14).';
    assert v_cancelled_cap = 10, 'Cancelled session capacity snapshot must stay untouched (10), got ' || v_cancelled_cap;
  end;

  -- Cancelled future session never recreated on re-generation
  declare
    v_fut_from  date := current_date + 21;
    v_fut_until date := current_date + 35;
    v_target_id bigint;
    v_regen_cnt integer;
  begin
    perform * from public.generate_class_sessions(v_host_id, v_series.id, v_fut_from, v_fut_until);
    select id into v_target_id
    from public.class_sessions
    where class_series_id = v_series.id and status = 'scheduled' and starts_at > now()
    order by starts_at desc
    limit 1;
    assert v_target_id is not null, 'Expected a generated future session to cancel.';

    perform public.cancel_class_session(v_host_id, v_target_id, 'Weather');
    select count(*) into v_regen_cnt
    from public.generate_class_sessions(v_host_id, v_series.id, v_fut_from, v_fut_until);
    assert v_regen_cnt = 0, 'Generation must not recreate cancelled sessions.';
    assert (select status from public.class_sessions where id = v_target_id) = 'cancelled', 'Cancelled session must remain cancelled.';
  end;

  -- Pause series -> blocks generation; Archive series -> blocks slot edits
  perform public.set_class_series_status(v_host_id, v_series.id, 'paused');
  v_err_state := null;
  begin
    perform * from public.generate_class_sessions(v_host_id, v_series.id, date '2026-10-10', date '2026-10-18');
  exception when sqlstate 'P0001' then
    v_err_state := sqlstate;
  end;
  assert v_err_state = 'P0001', 'Generating sessions on paused class series must be blocked.';

  perform public.set_class_series_status(v_host_id, v_series.id, 'archived');
  v_err_state := null;
  begin
    perform public.upsert_class_recurrence_slot(p_host_id => v_host_id, p_series_id => v_series.id, p_day_of_week => 1::smallint, p_local_start_time => time '09:00');
  exception when sqlstate 'P0001' then
    v_err_state := sqlstate;
  end;
  assert v_err_state = 'P0001', 'Archived class series must reject recurrence slot edits.';

  -- Verify trigger helpers are revoked from authenticated direct calls
  assert not has_function_privilege('authenticated', 'private.enforce_event_ticket_capacity()', 'EXECUTE'),
    'private.enforce_event_ticket_capacity() must not be directly executable by authenticated.';
end $$;

rollback;

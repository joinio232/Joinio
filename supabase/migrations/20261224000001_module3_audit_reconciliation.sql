-- =============================================================================
-- Joinio Forward Migration 0007: Module 3 Audit Reconciliation (Fail-Closed)
--
-- Targeted fixes reconciling SQL migrations with Module 3 MockBackend audit:
--   1. Disable automatic class-pass credit restoration (restore_cancellation /
--      restore_host_cancelled) and automatic forfeiture mutations inside
--      public.cancel_booking() until Product-Owner sign-off
--      (DATABASE_ARCHITECTURE.md §2.3 item 9). Signature preserved for
--      compatibility; manual host adjustments stay on public.adjust_class_credits().
--   2. Align host_participant_restrictions active time-window checks across
--      create_event_booking(), create_class_booking(), and purchase_class_pass()
--      to require r.starts_at <= now() AND (r.ends_at IS NULL OR r.ends_at > now()).
--   3. Prevent restricted participants from reading participant_reason,
--      source_reason, policy_id, or triggering_booking_id via direct SELECT on
--      public.host_participant_restrictions (internal_note remains excluded from
--      authenticated column grants). Booking/pass RPCs return only the approved
--      generic error messages.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Restrict Direct Table Reads of host_participant_restrictions to Host/Ops
-- -----------------------------------------------------------------------------
drop policy if exists restrictions_select_subject_or_host on public.host_participant_restrictions;
drop policy if exists restrictions_select_host_or_op on public.host_participant_restrictions;

create policy restrictions_select_host_or_op
  on public.host_participant_restrictions for select
  to authenticated
  using (
    (select private.has_host_permission(host_id, 'restrictions.manage'))
    or (select private.has_host_permission(host_id, 'bookings.view'))
    or (select private.is_platform_operator(array['super_admin', 'ops']::public.platform_operator_role[]))
  );

-- -----------------------------------------------------------------------------
-- 2. Reconciled Restriction Window in create_event_booking()
-- -----------------------------------------------------------------------------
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
      and r.starts_at <= now()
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

-- -----------------------------------------------------------------------------
-- 3. Reconciled Restriction Window in create_class_booking()
-- -----------------------------------------------------------------------------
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
      and r.starts_at <= now()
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

-- -----------------------------------------------------------------------------
-- 4. Fail-Closed cancel_booking() (No Automatic Credit Restore or Refund)
-- -----------------------------------------------------------------------------
-- Fail-closed cancellation RPC reconciled with MockBackend:
--   * Releases reserved event tickets / class spots, cancels pending payments, and reverses held discounts.
--   * Does NOT automatically restore class credits (restore_cancellation / restore_host_cancelled),
--     create automatic forfeit ledger rows, or issue refunds pending Product-Owner approval
--     (DATABASE_ARCHITECTURE.md §2.3 item 9).
--   * Authorized host members with passes.manage use public.adjust_class_credits() for manual credit updates.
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
  v_user_id     uuid := (select auth.uid());
  v_b           public.bookings;
  v_cs          public.class_sessions;
  v_is_host_mgr boolean;
  v_qty         integer := 0;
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

  -- PO Gate (DATABASE_ARCHITECTURE.md §2.3 item 9):
  -- Automatic class-credit restoration (restore_cancellation / restore_host_cancelled) and automatic
  -- forfeiture ledger entries remain disabled/fail-closed pending explicit Product-Owner approval.
  -- p_forfeit_credit is retained for signature compatibility and intentionally triggers no credit mutation.
  perform p_forfeit_credit;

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

-- -----------------------------------------------------------------------------
-- 5. Reconciled Restriction Window in purchase_class_pass()
-- -----------------------------------------------------------------------------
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
      and r.starts_at <= now()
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

-- -----------------------------------------------------------------------------
-- 6. Re-affirm Explicit Least-Privilege Function Grants
-- -----------------------------------------------------------------------------
revoke execute on function public.create_event_booking(bigint, jsonb, public.payment_method, text, timestamptz, text) from public, anon;
revoke execute on function public.create_class_booking(bigint, public.settlement_method, bigint, timestamptz, text) from public, anon;
revoke execute on function public.cancel_booking(bigint, text, boolean) from public, anon;
revoke execute on function public.purchase_class_pass(bigint, public.payment_method, timestamptz, text) from public, anon;

grant execute on function public.create_event_booking(bigint, jsonb, public.payment_method, text, timestamptz, text) to authenticated, service_role;
grant execute on function public.create_class_booking(bigint, public.settlement_method, bigint, timestamptz, text) to authenticated, service_role;
grant execute on function public.cancel_booking(bigint, text, boolean) to authenticated, service_role;
grant execute on function public.purchase_class_pass(bigint, public.payment_method, timestamptz, text) to authenticated, service_role;

commit;

import { beforeEach, describe, expect, it } from 'vitest';
import { ApiError } from './errors';
import {
  DEMO_WEBHOOK_SECRET,
  memoryStore,
  MockBackend,
  signStripeWebhookPayload,
  type KeyValueStore,
  type StripeWebhookPayload,
} from './mockBackend';
import { DEMO_PASSWORD, createSeed } from './seed';
import type { Database } from './types';
import { STRIPE_FEE_DISCLOSURE } from '../pricing';

const CLAY = 'hst_clay';
const BRUNSWICK = 'hst_brunswick';
const DB_KEY = 'joinio.demo.db';

let store: KeyValueStore;
let currentTime: Date;
let api: MockBackend;

function makeApi(s: KeyValueStore) {
  return new MockBackend({ store: s, latencyMs: [0, 0], now: () => currentTime });
}

function readDb(): Database {
  return JSON.parse(store.getItem(DB_KEY)!) as Database;
}

function writeDb(db: Database) {
  store.setItem(DB_KEY, JSON.stringify(db));
}

async function signInAs(email: string) {
  await api.signOut();
  await api.signIn({ email, password: DEMO_PASSWORD });
}

async function expectCode(promise: Promise<unknown>, code: ApiError['code']) {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe(code);
    return err as ApiError;
  }
  throw new Error(`Expected ApiError(${code}) but promise resolved.`);
}

async function postSignedWebhook(
  payload: StripeWebhookPayload,
  secret = DEMO_WEBHOOK_SECRET,
  sigTsSec?: number,
  verifyNowSec?: number,
) {
  const raw = JSON.stringify(payload);
  const nowSec = verifyNowSec ?? Math.floor(currentTime.getTime() / 1000);
  const ts = sigTsSec ?? nowSec;
  const sig = await signStripeWebhookPayload(raw, secret, ts);
  return api.processVerifiedStripeWebhook(raw, sig, secret, nowSec);
}

beforeEach(() => {
  store = memoryStore();
  currentTime = new Date('2026-12-20T09:00:00.000Z');
  api = makeApi(store);
});

describe('Module 4 — Confirmed AUD Event platform fees', () => {
  it('charges $0 free, $0.15 <= $5.00, and $0.50 > $5.00 per ticket with no percentage fee or surcharge', async () => {
    await signInAs('ines@example.com');
    const ev = await api.createEventDraft(CLAY, {
      categoryId: 'cat_ceramics',
      title: 'Fee Bracket Test Event',
      startsAt: new Date(currentTime.getTime() + 5 * 86_400_000).toISOString(),
      endsAt: new Date(currentTime.getTime() + 5 * 86_400_000 + 3_600_000).toISOString(),
      city: 'Melbourne',
      venueName: 'Studio A',
      acceptsStripe: true,
      acceptsManualPayment: true,
    });
    const tFree = await api.upsertEventTicketType(CLAY, ev.id, { name: 'Free', priceCents: 0, currency: 'AUD', maxPerOrder: 5 });
    const tFive = await api.upsertEventTicketType(CLAY, ev.id, { name: 'Exact $5', priceCents: 500, currency: 'AUD', maxPerOrder: 5 });
    const tOver = await api.upsertEventTicketType(CLAY, ev.id, { name: '$5.01', priceCents: 501, currency: 'AUD', maxPerOrder: 5 });
    await api.publishEvent(CLAY, ev.id);

    const pFree = await api.previewEventBookingPricing({ eventId: ev.id, ticketLines: [{ ticketTypeId: tFree.id, quantity: 2 }], paymentMethod: 'stripe_card' });
    expect(pFree.platformFeeCents).toBe(0);
    expect(pFree.feeDisclosure).toBe(STRIPE_FEE_DISCLOSURE);

    const pFive = await api.previewEventBookingPricing({ eventId: ev.id, ticketLines: [{ ticketTypeId: tFive.id, quantity: 3 }], paymentMethod: 'stripe_card' });
    expect(pFive.grossSubtotalCents).toBe(1500);
    expect(pFive.platformFeeCents).toBe(45); // 3 × 15c

    const pOver = await api.previewEventBookingPricing({ eventId: ev.id, ticketLines: [{ ticketTypeId: tOver.id, quantity: 2 }], paymentMethod: 'stripe_card' });
    expect(pOver.grossSubtotalCents).toBe(1002);
    expect(pOver.platformFeeCents).toBe(100); // 2 × 50c

    // Application fee on Stripe payment equals exact fixed fee only (0% fee, 0 surcharge).
    await signInAs('priya@example.com');
    const booking = await api.createEventBooking({
      eventId: ev.id,
      ticketLines: [{ ticketTypeId: tFive.id, quantity: 1 }, { ticketTypeId: tOver.id, quantity: 1 }],
      paymentMethod: 'stripe_card',
    });
    expect(booking.platformFeeCents).toBe(65); // 15c + 50c
    const db = readDb();
    const pay = db.payments.find((p) => p.bookingId === booking.id)!;
    expect(pay.stripeApplicationFeeCents).toBe(65);
    expect(pay.amountDueCents).toBe(1001);
  });

  it('fails closed when a paid ticket uses an unconfigured currency (non-AUD)', async () => {
    await signInAs('ines@example.com');
    const ev = await api.createEventDraft(CLAY, {
      categoryId: 'cat_ceramics',
      title: 'USD Event',
      startsAt: new Date(currentTime.getTime() + 5 * 86_400_000).toISOString(),
      endsAt: new Date(currentTime.getTime() + 5 * 86_400_000 + 3_600_000).toISOString(),
      city: 'Melbourne',
      venueName: 'Studio A',
    });
    const tUsd = await api.upsertEventTicketType(CLAY, ev.id, { name: 'USD Tier', priceCents: 2000, currency: 'USD' });
    await api.publishEvent(CLAY, ev.id);

    await signInAs('priya@example.com');
    await expectCode(
      api.createEventBooking({ eventId: ev.id, ticketLines: [{ ticketTypeId: tUsd.id, quantity: 1 }], paymentMethod: 'cash' }),
      'validation',
    );
  });
});

describe('Module 4 — Early Bird pricing & automatic switch to standard price', () => {
  it('validates Early Bird settings, splits partial cap orders, and switches automatically after expiry', async () => {
    await signInAs('ines@example.com');
    const start = new Date(currentTime.getTime() - 3_600_000).toISOString();
    const ebEnd = new Date(currentTime.getTime() + 2 * 3_600_000).toISOString();
    const ev = await api.createEventDraft(CLAY, {
      categoryId: 'cat_ceramics',
      title: 'Early Bird Workshop',
      startsAt: new Date(currentTime.getTime() + 5 * 86_400_000).toISOString(),
      endsAt: new Date(currentTime.getTime() + 5 * 86_400_000 + 3_600_000).toISOString(),
      city: 'Melbourne',
      venueName: 'Studio A',
      acceptsStripe: true,
    });

    await expectCode(
      api.upsertEventTicketType(CLAY, ev.id, { name: 'Bad EB', priceCents: 5000, earlyBirdPriceCents: 5000 }),
      'validation',
    );
    await expectCode(
      api.upsertEventTicketType(CLAY, ev.id, {
        name: 'Bad Window',
        priceCents: 5000,
        earlyBirdPriceCents: 3500,
        earlyBirdStartsAt: ebEnd,
        earlyBirdEndsAt: start,
      }),
      'validation',
    );

    const tier = await api.upsertEventTicketType(CLAY, ev.id, {
      name: 'General',
      priceCents: 5000,
      currency: 'AUD',
      earlyBirdPriceCents: 3500,
      earlyBirdStartsAt: start,
      earlyBirdEndsAt: ebEnd,
      earlyBirdMaxQuantity: 2,
      capacity: 10,
      maxPerOrder: 5,
    });
    await api.publishEvent(CLAY, ev.id);

    // Order 3 tickets when cap is 2 -> splits 2 @ $35 + 1 @ $50 = $120.
    await signInAs('priya@example.com');
    const b1 = await api.createEventBooking({
      eventId: ev.id,
      ticketLines: [{ ticketTypeId: tier.id, quantity: 3 }],
      paymentMethod: 'stripe_card',
    });
    expect(b1.totalCents).toBe(12000);
    expect(b1.items).toHaveLength(2);
    expect(b1.items.find((i) => i.pricingTier === 'early_bird')?.quantity).toBe(2);
    expect(b1.items.find((i) => i.pricingTier === 'standard')?.quantity).toBe(1);

    // Cap exhausted -> next order gets standard $50 price.
    await signInAs('jordan@example.com');
    const b2 = await api.createEventBooking({
      eventId: ev.id,
      ticketLines: [{ ticketTypeId: tier.id, quantity: 1 }],
      paymentMethod: 'cash',
    });
    expect(b2.totalCents).toBe(5000);
    expect(b2.items[0].pricingTier).toBe('standard');

    // Fresh uncapped Early Bird tier switches to standard automatically once clock passes end time.
    await signInAs('ines@example.com');
    const tier2 = await api.upsertEventTicketType(CLAY, ev.id, {
      name: 'Time Window',
      priceCents: 4000,
      earlyBirdPriceCents: 2500,
      earlyBirdStartsAt: start,
      earlyBirdEndsAt: ebEnd,
      capacity: 10,
    });
    currentTime = new Date(Date.parse(ebEnd) + 60_000);
    const pub = await api.getPublicEvent(ev.id);
    const pubTier2 = pub.ticketTypes.find((t) => t.id === tier2.id)!;
    expect(pubTier2.earlyBirdActive).toBe(false);
    expect(pubTier2.effectiveUnitPriceCents).toBe(4000);

    await signInAs('sam@example.com');
    const b3 = await api.createEventBooking({
      eventId: ev.id,
      ticketLines: [{ ticketTypeId: tier2.id, quantity: 1 }],
      paymentMethod: 'cash',
    });
    expect(b3.totalCents).toBe(4000);
  });
});

describe('Module 4 — Discount codes & 100%-discount PO fee policy', () => {
  it('applies host-funded CLAY10 and platform-funded JOINIO5 correctly and rejects cross-host codes', async () => {
    await signInAs('priya@example.com');
    const clayHost = await api.createEventBooking({
      eventId: 'evt_clay_datenight',
      ticketLines: [{ ticketTypeId: 'tkt_clay_wheel', quantity: 2 }],
      discountCode: 'CLAY10',
      paymentMethod: 'stripe_card',
    });
    // 2 × $65 = $130, 10% host discount = $13 -> $117 due, platform fee = 2 × $0.50 = $1.00.
    expect(clayHost.subtotalCents).toBe(13000);
    expect(clayHost.hostDiscountCents).toBe(1300);
    expect(clayHost.platformDiscountCents).toBe(0);
    expect(clayHost.totalCents).toBe(11700);
    expect(clayHost.platformFeeCents).toBe(100);

    // Per-user limit of 1 rejects second use by Priya.
    await expectCode(
      api.createEventBooking({
        eventId: 'evt_clay_datenight',
        ticketLines: [{ ticketTypeId: 'tkt_clay_wheel', quantity: 1 }],
        discountCode: 'CLAY10',
        paymentMethod: 'stripe_card',
      }),
      'conflict',
    );

    // Cancelling unpaid booking reverses held redemption so code can be used again.
    await api.cancelMyBooking(clayHost.id, 'Testing reversal');
    const clayPlat = await api.createEventBooking({
      eventId: 'evt_clay_datenight',
      ticketLines: [{ ticketTypeId: 'tkt_clay_wheel', quantity: 1 }],
      discountCode: 'JOINIO5',
      paymentMethod: 'stripe_card',
    });
    expect(clayPlat.platformDiscountCents).toBe(500);
    expect(clayPlat.hostDiscountCents).toBe(0);
    expect(clayPlat.totalCents).toBe(6000);

    // Host-funded Clay code rejected on Brunswick Run Club event.
    await expectCode(
      api.createEventBooking({
        eventId: 'evt_brc_trail',
        ticketLines: [{ ticketTypeId: 'tkt_brc_trail_std', quantity: 1 }],
        discountCode: 'CLAY10',
        paymentMethod: 'cash',
      }),
      'validation',
    );
  });

  it('fails closed on 100%-discounted paid Event tickets while pending_po_decision and supports waive_fee / charge_pre_discount_fee', async () => {
    await signInAs('ines@example.com');
    await api.upsertHostDiscountCode(CLAY, {
      code: 'FREE100',
      discountType: 'percent',
      percentBps: 10000,
      scopeType: 'specific_event',
      targetEventId: 'evt_clay_datenight',
    });

    await signInAs('priya@example.com');
    await expectCode(
      api.createEventBooking({
        eventId: 'evt_clay_datenight',
        ticketLines: [{ ticketTypeId: 'tkt_clay_wheel', quantity: 1 }],
        discountCode: 'FREE100',
        paymentMethod: 'stripe_card',
      }),
      'conflict',
    );

    // Test waive_fee branch.
    const dbWaive = readDb();
    dbWaive.eventPlatformFeeRules.find((r) => r.id === 'fee_evt_aud_std')!.zeroNetDiscountPolicy = 'waive_fee';
    writeDb(dbWaive);
    const waived = await api.createEventBooking({
      eventId: 'evt_clay_datenight',
      ticketLines: [{ ticketTypeId: 'tkt_clay_wheel', quantity: 1 }],
      discountCode: 'FREE100',
      paymentMethod: 'stripe_card',
    });
    expect(waived.totalCents).toBe(0);
    expect(waived.platformFeeCents).toBe(0);
    expect(waived.status).toBe('confirmed');
    expect(waived.paymentStatus).toBe('not_required');

    // Test charge_pre_discount_fee branch.
    const dbCharge = readDb();
    dbCharge.eventPlatformFeeRules.find((r) => r.id === 'fee_evt_aud_std')!.zeroNetDiscountPolicy = 'charge_pre_discount_fee';
    writeDb(dbCharge);
    await signInAs('jordan@example.com');
    const charged = await api.createEventBooking({
      eventId: 'evt_clay_datenight',
      ticketLines: [{ ticketTypeId: 'tkt_clay_wheel', quantity: 1 }],
      discountCode: 'FREE100',
      paymentMethod: 'stripe_card',
    });
    expect(charged.totalCents).toBe(0);
    expect(charged.platformFeeCents).toBe(50);
    expect(readDb().offlinePlatformFeeRecords.some((f) => f.bookingId === charged.id && f.feeSource === 'zero_net_discount' && f.feeAmountCents === 50)).toBe(true);
  });

  it('prevents host from shadowing platform code or accessing another host discount codes', async () => {
    await signInAs('ines@example.com');
    await expectCode(
      api.upsertHostDiscountCode(CLAY, {
        code: 'JOINIO5',
        discountType: 'percent',
        percentBps: 500,
        scopeType: 'events_only',
      }),
      'validation',
    );
    await expectCode(api.listHostDiscountCodes(BRUNSWICK), 'forbidden');
  });
});

describe('Module 4 — Cash / PayID manual confirmation & offline fee accrual', () => {
  it('isolates manual instructions, enforces manual_payment_blocked, confirms idempotently and never deducts fees', async () => {
    await signInAs('priya@example.com');
    const booking = await api.createEventBooking({
      eventId: 'evt_clay_datenight',
      ticketLines: [{ ticketTypeId: 'tkt_clay_wheel', quantity: 1 }],
      paymentMethod: 'payid',
    });
    expect(booking.status).toBe('awaiting_manual_confirmation');
    expect(booking.paymentStatus).toBe('awaiting_manual_confirmation');
    expect(booking.holdExpiresAt).toBeNull();

    const instr = await api.getBookingManualPaymentInstructions(booking.id);
    expect(instr.method).toBe('payid');
    expect(instr.payidIdentifier).toBe('pay@clayandco.example');

    // Another user cannot read Priya's manual payment instructions.
    await signInAs('jordan@example.com');
    await expectCode(api.getBookingManualPaymentInstructions(booking.id), 'not_found');

    // Active manual_payment_blocked blocks Cash/PayID while leaving Stripe allowed.
    const db = readDb();
    db.hostParticipantRestrictions.push({
      id: 'res_manual_blk',
      hostId: CLAY,
      userId: 'usr_jordan',
      restrictionType: 'manual_payment_blocked',
      sourceReason: 'manual',
      status: 'active',
      startsAt: new Date(currentTime.getTime() - 1000).toISOString(),
      endsAt: null,
      participantReason: 'Secret internal text',
      internalNote: 'Repeated unpaid holds',
      createdByUserId: 'usr_ines',
      liftedAt: null,
      liftReason: null,
      createdAt: currentTime.toISOString(),
      updatedAt: currentTime.toISOString(),
    });
    writeDb(db);
    const err = await expectCode(
      api.createEventBooking({
        eventId: 'evt_clay_datenight',
        ticketLines: [{ ticketTypeId: 'tkt_clay_wheel', quantity: 1 }],
        paymentMethod: 'cash',
      }),
      'forbidden',
    );
    expect(err.message).not.toContain('Repeated unpaid holds');
    expect(err.message).not.toContain('Secret internal text');
    const stripeAllowed = await api.createEventBooking({
      eventId: 'evt_clay_datenight',
      ticketLines: [{ ticketTypeId: 'tkt_clay_wheel', quantity: 1 }],
      paymentMethod: 'stripe_card',
    });
    expect(stripeAllowed.paymentMethod).toBe('stripe_card');

    // Host marks PayID paid twice -> idempotent, fee accrued separately (NOT deducted).
    await signInAs('ines@example.com');
    await api.confirmManualPayment(CLAY, booking.paymentId!, 'PayID ref #991');
    await api.confirmManualPayment(CLAY, booking.paymentId!, 'Retry duplicate click');

    const postDb = readDb();
    const pay = postDb.payments.find((p) => p.id === booking.paymentId)!;
    const bkg = postDb.bookings.find((b) => b.id === booking.id)!;
    const fees = postDb.offlinePlatformFeeRecords.filter((f) => f.paymentId === pay.id);
    expect(pay.status).toBe('succeeded');
    expect(pay.amountCapturedCents).toBe(6500); // Full $65 — fee NOT deducted!
    expect(bkg.status).toBe('confirmed');
    expect(fees).toHaveLength(1);
    expect(fees[0].status).toBe('accrued');
    expect(fees[0].feeAmountCents).toBe(50);
  });
});

describe('Module 4 — Stripe Standard Connect isolation, webhooks, oversell recovery & refunds', () => {
  it('enforces singleton payments.settings isolation even from finance.view/refunds.manage members', async () => {
    await signInAs('maya@example.com');
    await api.setMemberPermissions('hst_northside', 'mem_n_jordan', ['team.view', 'finance.view', 'payments.manual_confirm', 'refunds.manage']);

    await signInAs('jordan@example.com');
    await expectCode(api.getHostPaymentAccount('hst_northside'), 'forbidden');
    await expectCode(api.startStripeConnectTestOnboarding('hst_northside', 'acct_test_123'), 'forbidden');
    const summary = await api.getHostFinancialSummary('hst_northside');
    expect(summary.currency).toBe('AUD');

    // Rejects live account strings.
    await signInAs('maya@example.com');
    await expectCode(api.startStripeConnectTestOnboarding('hst_northside', 'acct_live_bad'), 'validation');

    // Transferring singleton holder locks previous holder (Owner) out of payment settings.
    await api.setPaymentSettingsHolder('hst_northside', 'mem_n_jordan');
    await expectCode(api.getHostPaymentAccount('hst_northside'), 'forbidden');
    await signInAs('jordan@example.com');
    const acc = await api.startStripeConnectTestOnboarding('hst_northside', 'acct_test_jordan');
    expect(acc.stripeAccountId).toBe('acct_test_jordan');
  });

  it('verifies webhook HMAC signatures, deduplicates replays, handles failures/expiry and queues oversell refunds', async () => {
    await signInAs('priya@example.com');
    const b1 = await api.createEventBooking({
      eventId: 'evt_clay_datenight',
      ticketLines: [{ ticketTypeId: 'tkt_clay_wheel', quantity: 1 }],
      discountCode: 'CLAY10',
      paymentMethod: 'stripe_card',
      idempotencyKey: 'idem-stripe-1',
    });
    // Duplicate booking call with same idempotencyKey returns same booking & 1 payment row.
    const b1Retry = await api.createEventBooking({
      eventId: 'evt_clay_datenight',
      ticketLines: [{ ticketTypeId: 'tkt_clay_wheel', quantity: 1 }],
      discountCode: 'CLAY10',
      paymentMethod: 'stripe_card',
      idempotencyKey: 'idem-stripe-1',
    });
    expect(b1Retry.id).toBe(b1.id);
    expect(readDb().payments.filter((p) => p.bookingId === b1.id)).toHaveLength(1);

    const payload: StripeWebhookPayload = {
      id: 'evt_test_cs_ok_1',
      type: 'checkout.session.completed',
      livemode: false,
      data: {
        object: {
          id: b1.stripeCheckoutSessionId,
          payment_intent: b1.stripePaymentIntentId,
          amount_total: b1.totalCents,
          latest_charge: 'ch_test_001',
        },
      },
    };

    // Invalid signature, tampered body, stale timestamp, and livemode rejected.
    await expectCode(api.processVerifiedStripeWebhook(JSON.stringify(payload), 't=1,v1=deadbeef', DEMO_WEBHOOK_SECRET), 'unauthenticated');
    await expectCode(
      postSignedWebhook({ ...payload, id: 'evt_live_reject', livemode: true }),
      'forbidden',
    );
    const staleTs = Math.floor(currentTime.getTime() / 1000) - 9999;
    await expectCode(postSignedWebhook(payload, DEMO_WEBHOOK_SECRET, staleTs), 'unauthenticated');

    // Valid webhook confirms booking & payment; replay is duplicate_ignored.
    const res1 = await postSignedWebhook(payload);
    expect(res1.result).toBe('processed');
    const res2 = await postSignedWebhook(payload);
    expect(res2.result).toBe('duplicate_ignored');
    const updatedB1 = await api.getMyBooking(b1.id);
    expect(updatedB1.status).toBe('confirmed');
    expect(updatedB1.paymentStatus).toBe('succeeded');

    // Stripe refund stays pending_provider until refund.updated webhook confirms it.
    await signInAs('ines@example.com');
    await expectCode(
      api.requestRefund(CLAY, { paymentId: b1.paymentId!, amountCents: b1.totalCents + 1, reason: 'goodwill' }),
      'conflict',
    );
    const refund = await api.requestRefund(CLAY, { paymentId: b1.paymentId!, amountCents: 2000, reason: 'goodwill' });
    expect(refund.status).toBe('pending_provider');
    expect(refund.processedAt).toBeNull();

    await postSignedWebhook({
      id: 'evt_test_ref_ok_1',
      type: 'refund.updated',
      livemode: false,
      data: { object: { id: refund.stripeRefundId, status: 'succeeded' } },
    });
    const afterRef = (await api.listHostRefunds(CLAY)).find((r) => r.id === refund.id)!;
    expect(afterRef.status).toBe('succeeded');
    expect(afterRef.processedAt).not.toBeNull();

    // Failed payment webhook keeps booking status separate from payment status.
    await signInAs('jordan@example.com');
    const bFail = await api.createEventBooking({
      eventId: 'evt_clay_datenight',
      ticketLines: [{ ticketTypeId: 'tkt_clay_wheel', quantity: 1 }],
      paymentMethod: 'stripe_card',
    });
    await postSignedWebhook({
      id: 'evt_test_pi_fail_1',
      type: 'payment_intent.payment_failed',
      livemode: false,
      data: { object: { id: bFail.stripePaymentIntentId, failure_message: 'Card declined' } },
    });
    const failedView = await api.getMyBooking(bFail.id);
    expect(failedView.status).toBe('pending_payment');
    expect(failedView.paymentStatus).toBe('failed');

    // Expired checkout releases capacity; late payment after event fills queues duplicate refund.
    await postSignedWebhook({
      id: 'evt_test_cs_exp_1',
      type: 'checkout.session.expired',
      livemode: false,
      data: { object: { id: bFail.stripeCheckoutSessionId } },
    });
    expect((await api.getMyBooking(bFail.id)).status).toBe('expired');

    const dbFill = readDb();
    const ev = dbFill.events.find((e) => e.id === 'evt_clay_datenight')!;
    const tier = dbFill.eventTicketTypes.find((t) => t.id === 'tkt_clay_wheel')!;
    ev.totalAllocated = ev.overallCapacity!;
    tier.quantityAllocated = tier.capacity!;
    writeDb(dbFill);

    await postSignedWebhook({
      id: 'evt_test_late_pi_1',
      type: 'payment_intent.succeeded',
      livemode: false,
      data: { object: { id: bFail.stripePaymentIntentId, amount_received: bFail.totalCents } },
    });
    const lateRefund = readDb().refunds.find((r) => r.bookingId === bFail.id);
    expect(lateRefund).toBeDefined();
    expect(lateRefund!.status).toBe('requested');
    expect(lateRefund!.reason).toBe('duplicate');
  });
});

describe('Module 4 — Database migration v9 -> v10', () => {
  it('migrates v9 localStorage snapshots without losing users, hosts or events', () => {
    const v9Store = memoryStore();
    const v9Seed = createSeed(currentTime);
    const {
      hostPaymentAccounts: _a,
      eventPlatformFeeRules: _b,
      discountCodes: _c,
      discountRedemptions: _d,
      payments: _e,
      refunds: _f,
      offlinePlatformFeeRecords: _g,
      stripeWebhookEvents: _h,
      ...legacy
    } = v9Seed;
    void _a; void _b; void _c; void _d; void _e; void _f; void _g; void _h;
    v9Store.setItem(DB_KEY, JSON.stringify({ ...legacy, version: 9 }));

    const migratedApi = makeApi(v9Store);
    const migratedDb = JSON.parse(v9Store.getItem(DB_KEY)!) as Database;
    expect(migratedApi).toBeDefined();
    expect(migratedDb.version).toBe(11);
    expect(migratedDb.hosts).toHaveLength(3);
    expect(migratedDb.eventPlatformFeeRules).toHaveLength(3);
    expect(migratedDb.hostPaymentAccounts).toHaveLength(3);
    expect(migratedDb.discountCodes.some((c) => c.code === 'CLAY10')).toBe(true);
    expect(migratedDb.payments).toEqual([]);
  });
});

describe('Module 4 — Paid class drop-in checkout, declined card retry & participant transaction history', () => {
  it('supports Card (DEMO), Cash and PayID on paid class drop-ins without inventing class fees, plus decline retry & transaction history', async () => {
    const wheelSeries = await api.getPublicClassSeries('cls_c_wheel');
    expect(wheelSeries.stripeReady).toBe(true);
    expect(wheelSeries.cashEnabled).toBe(true);
    expect(wheelSeries.payidEnabled).toBe(true);
    const sessions = wheelSeries.upcomingSessions.filter((s) => s.status === 'scheduled' && !s.isPast);
    const sessionStripe = sessions[0];
    const sessionManual = sessions[1];

    // 1. Card (DEMO) booking -> initiated PaymentRecord with $0 Event fee
    await signInAs('priya@example.com');
    const stripeBooking = await api.createClassBooking({
      classSessionId: sessionStripe.id,
      settlement: 'drop_in',
      paymentMethod: 'stripe_card',
      idempotencyKey: 'cls-stripe-1',
    });
    expect(stripeBooking.status).toBe('pending_payment');
    expect(stripeBooking.paymentStatus).toBe('pending');
    expect(stripeBooking.paymentMethod).toBe('stripe_card');
    expect(stripeBooking.platformFeeCents).toBe(0);
    expect(stripeBooking.stripePaymentIntentId).toMatch(/^pi_test_/);

    // 2. Simulate declined card webhook -> stays pending_payment, records decline reason, exposes retry
    await postSignedWebhook({
      id: 'evt_test_cls_fail_1',
      type: 'payment_intent.payment_failed',
      livemode: false,
      data: { object: { id: stripeBooking.stripePaymentIntentId, failure_message: 'Insufficient funds (test).' } },
    });
    const declined = await api.getMyBooking(stripeBooking.id);
    expect(declined.status).toBe('pending_payment');
    expect(declined.paymentStatus).toBe('failed');
    expect(declined.paymentFailureReason).toBe('Insufficient funds (test).');

    // Retry resets attempt with fresh synthetic test IDs (still 1 PaymentRecord)
    const retried = await api.retryStripeDemoCheckout(stripeBooking.id);
    expect(retried.status).toBe('pending_payment');
    expect(retried.paymentStatus).toBe('pending');
    expect(retried.paymentFailureReason).toBeNull();
    expect(retried.stripePaymentIntentId).not.toBe(stripeBooking.stripePaymentIntentId);
    expect(readDb().payments.filter((p) => p.bookingId === stripeBooking.id)).toHaveLength(1);

    // Complete retried checkout cleanly
    await postSignedWebhook({
      id: 'evt_test_cls_ok_1',
      type: 'checkout.session.completed',
      livemode: false,
      data: {
        object: {
          id: retried.stripeCheckoutSessionId,
          payment_intent: retried.stripePaymentIntentId,
          amount_total: retried.totalCents,
          latest_charge: 'ch_test_cls_001',
        },
      },
    });
    const paidClass = await api.getMyBooking(stripeBooking.id);
    expect(paidClass.status).toBe('confirmed');
    expect(paidClass.paymentStatus).toBe('succeeded');

    // 3. PayID manual class drop-in + host manual confirmation (accrues $0 offline Event fee)
    const payidBooking = await api.createClassBooking({
      classSessionId: sessionManual.id,
      settlement: 'drop_in',
      paymentMethod: 'payid',
    });
    expect(payidBooking.status).toBe('awaiting_manual_confirmation');
    expect(payidBooking.paymentStatus).toBe('awaiting_manual_confirmation');

    const instr = await api.getBookingManualPaymentInstructions(payidBooking.id);
    expect(instr.method).toBe('payid');
    expect(instr.payidIdentifier).toBe('pay@clayandco.example');

    // Host sees class title in Payments and confirms manual payment + issues Stripe refund on stripeBooking
    await signInAs('ines@example.com');
    const hostPayments = await api.listHostPayments(CLAY);
    const hostPayidRow = hostPayments.find((p) => p.id === payidBooking.paymentId)!;
    expect(hostPayidRow.eventTitle).toBe('Wheel Throwing: Weekly Studio');
    await api.confirmManualPayment(CLAY, payidBooking.paymentId!, 'PayID class receipt');
    expect(readDb().offlinePlatformFeeRecords.filter((f) => f.paymentId === payidBooking.paymentId)).toHaveLength(0);

    const stripeRefund = await api.requestRefund(CLAY, {
      paymentId: stripeBooking.paymentId!,
      amountCents: 2000,
      reason: 'goodwill',
    });
    await postSignedWebhook({
      id: 'evt_test_cls_ref_1',
      type: 'refund.updated',
      livemode: false,
      data: { object: { id: stripeRefund.stripeRefundId, status: 'succeeded' } },
    });

    // 4. Participant transaction history shows both transactions, DEMO flag on Stripe, and refund summary
    await signInAs('priya@example.com');
    const txs = await api.listMyTransactions();
    expect(txs).toHaveLength(2);
    const txStripe = txs.find((t) => t.id === stripeBooking.paymentId)!;
    const txPayid = txs.find((t) => t.id === payidBooking.paymentId)!;
    expect(txStripe.isSimulatedDemo).toBe(true);
    expect(txStripe.activityTitle).toBe('Wheel Throwing: Weekly Studio');
    expect(txStripe.refundedCents).toBe(2000);
    expect(txStripe.refunds[0]).toMatchObject({ status: 'succeeded', amountCents: 2000, isSimulatedDemo: true });
    expect(txPayid.isSimulatedDemo).toBe(false);
    expect(txPayid.status).toBe('succeeded');

    // Isolation check: another participant cannot see Priya's transactions or retry her checkout
    await signInAs('jordan@example.com');
    expect(await api.listMyTransactions()).toEqual([]);
    await expectCode(api.retryStripeDemoCheckout(stripeBooking.id), 'not_found');

    // 5. Expired Stripe class checkout releases session spot cleanly
    const expSession = sessions[2];
    const expBooking = await api.createClassBooking({
      classSessionId: expSession.id,
      settlement: 'drop_in',
      paymentMethod: 'stripe_card',
    });
    expect(readDb().classSessions.find((s) => s.id === expSession.id)!.spotsAllocated).toBe(1);
    await postSignedWebhook({
      id: 'evt_test_cls_exp_1',
      type: 'checkout.session.expired',
      livemode: false,
      data: { object: { id: expBooking.stripeCheckoutSessionId } },
    });
    expect((await api.getMyBooking(expBooking.id)).status).toBe('expired');
    expect(readDb().classSessions.find((s) => s.id === expSession.id)!.spotsAllocated).toBe(0);
  });
});

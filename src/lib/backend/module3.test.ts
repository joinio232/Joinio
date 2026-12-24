import { beforeEach, describe, expect, it } from 'vitest';
import { ApiError, type ApiErrorCode } from './errors';
import { memoryStore, MockBackend, type KeyValueStore } from './mockBackend';
import { DEMO_PASSWORD } from './seed';

let store: KeyValueStore;
let api: MockBackend;
let now: Date;

const NORTHSIDE = 'hst_northside';
const BRUNSWICK = 'hst_brunswick';
const CLAY = 'hst_clay';

function futureIso(daysAhead: number, hourUtc = 10, minuteUtc = 0): string {
  const d = new Date(now);
  d.setUTCDate(d.getUTCDate() + daysAhead);
  d.setUTCHours(hourUtc, minuteUtc, 0, 0);
  return d.toISOString();
}

async function expectCode(promise: Promise<unknown>, code: ApiErrorCode) {
  try {
    await promise;
    expect.fail(`Expected ApiError(${code}), got resolved promise`);
  } catch (err) {
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe(code);
    return err as ApiError;
  }
}

async function signInAs(email: string) {
  await api.signOut();
  return api.signIn({ email, password: DEMO_PASSWORD });
}

beforeEach(() => {
  now = new Date('2026-12-24T08:00:00.000Z');
  store = memoryStore();
  api = new MockBackend({ store, latencyMs: [0, 0], now: () => now });
});

describe('Module 3 — Discovery, Filters & Exposure Boundaries', () => {
  it('supports city-first browsing, optional suburb filter, category, kind and search without authentication', async () => {
    const facets = await api.listDiscoveryFacets();
    expect(facets.cities).toEqual(['Melbourne', 'Sydney']);
    expect(facets.suburbsByCity.Melbourne).toEqual(expect.arrayContaining(['Brunswick', 'Brunswick East', 'Fitzroy', 'Northcote']));
    expect(facets.suburbsByCity.Sydney).toEqual(['Newtown']);

    const all = await api.listPublicDiscovery();
    expect(all.some((i) => i.itemKind === 'event')).toBe(true);
    expect(all.some((i) => i.itemKind === 'class')).toBe(true);
    expect(all.some((i) => i.itemKind === 'external')).toBe(true);

    // City filter
    const sydney = await api.listPublicDiscovery({ city: 'sydney' });
    expect(sydney).toHaveLength(1);
    expect(sydney[0]).toMatchObject({ id: 'ext_syd_acoustic', itemKind: 'external', city: 'Sydney', suburb: 'Newtown' });

    // City + optional suburb filter
    const northcote = await api.listPublicDiscovery({ city: 'Melbourne', suburb: 'northcote' });
    expect(northcote.length).toBeGreaterThan(0);
    expect(northcote.every((i) => i.suburb === 'Northcote')).toBe(true);

    // Category filter + kind filter
    const ceramicsEvents = await api.listPublicDiscovery({ categorySlug: 'ceramics-craft', kind: 'event' });
    expect(ceramicsEvents).toHaveLength(1);
    expect(ceramicsEvents[0].id).toBe('evt_clay_datenight');

    // Search query
    const search = await api.listPublicDiscovery({ query: 'wheel' });
    expect(search.some((i) => i.id === 'evt_clay_datenight')).toBe(true);
    expect(search.some((i) => i.parentSeriesId === 'cls_c_wheel')).toBe(true);
  });

  it('never exposes draft events, cancelled events, paused classes or unapproved external listings', async () => {
    const items = await api.listPublicDiscovery();
    expect(items.some((i) => i.id === 'evt_brc_draft')).toBe(false);
    expect(items.some((i) => i.id === 'evt_clay_draft')).toBe(false);
    expect(items.some((i) => i.id === 'evt_brc_past_cancelled')).toBe(false);
    expect(items.some((i) => i.parentSeriesId === 'cls_n_paused')).toBe(false);
    expect(items.some((i) => i.id === 'ext_pending_demo')).toBe(false);

    await expectCode(api.getPublicEvent('evt_brc_draft'), 'not_found');
    await expectCode(api.getPublicEvent('evt_brc_past_cancelled'), 'not_found');
    await expectCode(api.getPublicClassSeries('cls_n_paused'), 'not_found');
    await expectCode(api.getPublicExternalEvent('ext_pending_demo'), 'not_found');
  });

  it('exposes approved external community event listings with validated https booking URLs', async () => {
    const ext = await api.getPublicExternalEvent('ext_melb_makers');
    expect(ext.externalUrl.startsWith('https://')).toBe(true);
    expect(ext.isFree).toBe(true);
    expect(ext.organizerName).toBe('Rose St Community Collective');
  });
});

describe('Module 3 — Public Host Profile Follow / Unfollow', () => {
  it('allows public follower count reads, requires auth to follow/unfollow, and stays idempotent', async () => {
    // Public read without auth
    const anonStatus = await api.getHostFollowStatus('northside-pilates');
    expect(anonStatus).toEqual({ followerCount: 1, isFollowing: false }); // seeded Priya follow

    await expectCode(api.followHost('northside-pilates'), 'unauthenticated');
    await expectCode(api.unfollowHost('northside-pilates'), 'unauthenticated');
    await expectCode(api.listMyFollowedHosts(), 'unauthenticated');

    await signInAs('tom@example.com');
    const afterFollow = await api.followHost('northside-pilates');
    expect(afterFollow).toEqual({ followerCount: 2, isFollowing: true });

    // Idempotent duplicate follow
    const dup = await api.followHost('northside-pilates');
    expect(dup).toEqual({ followerCount: 2, isFollowing: true });

    const mine = await api.listMyFollowedHosts();
    expect(mine.map((m) => m.host.handle)).toEqual(['northside-pilates']);

    // Persists across reload
    const reloaded = new MockBackend({ store, latencyMs: [0, 0], now: () => now });
    expect((await reloaded.getHostFollowStatus('northside-pilates')).followerCount).toBe(2);

    const afterUnfollow = await api.unfollowHost('northside-pilates');
    expect(afterUnfollow).toEqual({ followerCount: 1, isFollowing: false });
    expect(await api.listMyFollowedHosts()).toHaveLength(0);

    await expectCode(api.followHost('does-not-exist'), 'not_found');
  });
});

describe('Module 3 — Event Detail & Atomic Ticket Bookings', () => {
  it('books free events as confirmed/not_required and paid events as pending_payment/pending', async () => {
    // Auth required
    await expectCode(
      api.createEventBooking({ eventId: 'evt_brc_social', ticketLines: [{ ticketTypeId: 'tkt_brc_free', quantity: 2 }] }),
      'unauthenticated',
    );

    await signInAs('priya@example.com');

    // Free event
    const freeBooking = await api.createEventBooking({
      eventId: 'evt_brc_social',
      ticketLines: [{ ticketTypeId: 'tkt_brc_free', quantity: 2 }],
      idempotencyKey: 'free-key-1',
    });
    expect(freeBooking.status).toBe('confirmed');
    expect(freeBooking.paymentStatus).toBe('not_required');
    expect(freeBooking.totalCents).toBe(0);
    expect(freeBooking.bookingReference).toMatch(/^JN-/);
    expect(freeBooking.items[0]).toMatchObject({ quantity: 2, lineTotalCents: 0 });

    // Idempotency retry returns same booking without double-allocating
    const retry = await api.createEventBooking({
      eventId: 'evt_brc_social',
      ticketLines: [{ ticketTypeId: 'tkt_brc_free', quantity: 2 }],
      idempotencyKey: 'free-key-1',
    });
    expect(retry.id).toBe(freeBooking.id);
    expect((await api.listMyBookings()).filter((b) => b.id === freeBooking.id)).toHaveLength(1);

    // Reusing key for a different event is rejected
    await expectCode(
      api.createEventBooking({
        eventId: 'evt_clay_datenight',
        ticketLines: [{ ticketTypeId: 'tkt_clay_wheel', quantity: 1 }],
        idempotencyKey: 'free-key-1',
      }),
      'conflict',
    );

    // Paid event -> strictly separated booking vs payment statuses (no fees/discounts/Early Bird in Module 3)
    const paidBooking = await api.createEventBooking({
      eventId: 'evt_clay_datenight',
      ticketLines: [{ ticketTypeId: 'tkt_clay_wheel', quantity: 2 }],
    });
    expect(paidBooking.status).toBe('pending_payment');
    expect(paidBooking.paymentStatus).toBe('pending');
    expect(paidBooking.totalCents).toBe(13000);
    expect(paidBooking.currency).toBe('AUD');

    const evDetail = await api.getPublicEvent('evt_clay_datenight');
    expect(evDetail.spotsRemaining).toBe(10);
    expect(evDetail.ticketTypes[0].spotsRemaining).toBe(10);
  });

  it('merges duplicate ticket lines, enforces min/max/sales windows and blocks drafts or started events', async () => {
    await signInAs('tom@example.com');
    const [cat] = await api.listCategories('event');
    const ev = await api.createEventDraft(BRUNSWICK, {
      categoryId: cat.id,
      title: 'Limited Workshop',
      startsAt: futureIso(5, 9, 0),
      endsAt: futureIso(5, 11, 0),
      city: 'Melbourne',
      venueName: 'Gilpin Hall',
      overallCapacity: 6,
    });
    const tA = await api.upsertEventTicketType(BRUNSWICK, ev.id, {
      name: 'Standard',
      priceCents: 2000,
      capacity: 5,
      minPerOrder: 2,
      maxPerOrder: 3,
    });
    const tUpcoming = await api.upsertEventTicketType(BRUNSWICK, ev.id, {
      name: 'Late Release',
      priceCents: 3000,
      capacity: 5,
      salesStartAt: futureIso(2, 0, 0),
    });
    const tInactive = await api.upsertEventTicketType(BRUNSWICK, ev.id, {
      name: 'Hidden VIP',
      priceCents: 5000,
      isActive: false,
    });

    // Cannot book draft
    await signInAs('priya@example.com');
    await expectCode(api.createEventBooking({ eventId: ev.id, ticketLines: [{ ticketTypeId: tA.id, quantity: 2 }] }), 'not_found');

    // Publish event
    await signInAs('tom@example.com');
    await api.publishEvent(BRUNSWICK, ev.id);

    // Public detail hides inactive ticket types and reports upcoming sales window
    const pub = await api.getPublicEvent(ev.id);
    expect(pub.ticketTypes.some((t) => t.id === tInactive.id)).toBe(false);
    expect(pub.ticketTypes.find((t) => t.id === tUpcoming.id)?.saleState).toBe('upcoming');

    await signInAs('priya@example.com');
    // Below minPerOrder
    await expectCode(api.createEventBooking({ eventId: ev.id, ticketLines: [{ ticketTypeId: tA.id, quantity: 1 }] }), 'validation');
    // Duplicate lines summing above maxPerOrder (2 + 2 = 4 > 3)
    await expectCode(
      api.createEventBooking({
        eventId: ev.id,
        ticketLines: [
          { ticketTypeId: tA.id, quantity: 2 },
          { ticketTypeId: tA.id, quantity: 2 },
        ],
      }),
      'validation',
    );
    // Upcoming sales window rejected
    await expectCode(api.createEventBooking({ eventId: ev.id, ticketLines: [{ ticketTypeId: tUpcoming.id, quantity: 1 }] }), 'conflict');
    // Foreign ticket type rejected
    await expectCode(api.createEventBooking({ eventId: ev.id, ticketLines: [{ ticketTypeId: 'tkt_clay_wheel', quantity: 1 }] }), 'not_found');

    // Started event rejected
    now = new Date(futureIso(5, 9, 30));
    await expectCode(api.createEventBooking({ eventId: ev.id, ticketLines: [{ ticketTypeId: tA.id, quantity: 2 }] }), 'conflict');
  });

  it('prevents overselling under concurrent Promise.all event bookings across pooled capacity', async () => {
    const concurrentApi = new MockBackend({ store, latencyMs: [5, 18], now: () => now });
    await concurrentApi.signIn({ email: 'tom@example.com', password: DEMO_PASSWORD });
    const [cat] = await concurrentApi.listCategories('event');
    const ev = await concurrentApi.createEventDraft(BRUNSWICK, {
      categoryId: cat.id,
      title: 'Flash 3-Spot Run',
      startsAt: futureIso(4, 7, 0),
      endsAt: futureIso(4, 8, 0),
      city: 'Melbourne',
      venueName: 'CERES',
      overallCapacity: 3,
    });
    const tier = await concurrentApi.upsertEventTicketType(BRUNSWICK, ev.id, { name: 'Spot', priceCents: 0, capacity: 3 });
    await concurrentApi.publishEvent(BRUNSWICK, ev.id);

    await concurrentApi.signOut();
    await concurrentApi.signIn({ email: 'priya@example.com', password: DEMO_PASSWORD });

    const attempts = await Promise.allSettled(
      Array.from({ length: 10 }, () =>
        concurrentApi.createEventBooking({
          eventId: ev.id,
          ticketLines: [{ ticketTypeId: tier.id, quantity: 1 }],
        }),
      ),
    );
    const succeeded = attempts.filter((r) => r.status === 'fulfilled');
    const failed = attempts.filter((r) => r.status === 'rejected');
    expect(succeeded).toHaveLength(3);
    expect(failed).toHaveLength(7);
    for (const r of failed) {
      expect((r as PromiseRejectedResult).reason).toBeInstanceOf(ApiError);
      expect(((r as PromiseRejectedResult).reason as ApiError).code).toBe('conflict');
    }

    const detail = await concurrentApi.getPublicEvent(ev.id);
    expect(detail.spotsRemaining).toBe(0);
    expect(detail.isSoldOut).toBe(true);

    // Module 2 guard: cannot unpublish or lower capacity below allocated tickets
    await concurrentApi.signOut();
    await concurrentApi.signIn({ email: 'tom@example.com', password: DEMO_PASSWORD });
    await expectCode(concurrentApi.unpublishEvent(BRUNSWICK, ev.id), 'conflict');
    await expectCode(concurrentApi.updateEvent(BRUNSWICK, ev.id, { overallCapacity: 2 }), 'validation');
    await expectCode(concurrentApi.upsertEventTicketType(BRUNSWICK, ev.id, { id: tier.id, name: 'Spot', priceCents: 0, capacity: 2 }), 'validation');
  });
});

describe('Module 3 — Class Session Selection, Duplicate Guard, Concurrency & Cancellation', () => {
  it('prevents duplicate active bookings, enforces session capacity, supports rebooking after cancel, and isolates users', async () => {
    await signInAs('maya@example.com');
    const [cat] = await api.listCategories('class');
    const series = await api.createClassSeries(NORTHSIDE, {
      categoryId: cat.id,
      title: 'Mini Reformer Lab',
      timezone: 'Australia/Melbourne',
      defaultDurationMinutes: 50,
      defaultCapacity: 2,
      dropInPriceCents: 0,
      isRecurring: false,
    });
    const session = await api.createClassSession(NORTHSIDE, series.id, {
      startsAt: futureIso(6, 7, 0),
      durationMinutes: 50,
    });

    // Public class detail exposes session
    await signInAs('priya@example.com');
    const pubBefore = await api.getPublicClassSeries(series.id);
    expect(pubBefore.upcomingSessions[0]).toMatchObject({ id: session.id, spotsRemaining: 2, viewerHasActiveBooking: false });

    // Free class booking confirmed + not_required
    const first = await api.createClassBooking({ classSessionId: session.id, idempotencyKey: 'cls-1' });
    expect(first.status).toBe('confirmed');
    expect(first.paymentStatus).toBe('not_required');

    // Idempotent retry works
    expect((await api.createClassBooking({ classSessionId: session.id, idempotencyKey: 'cls-1' })).id).toBe(first.id);

    // Duplicate active booking by same user rejected
    await expectCode(api.createClassBooking({ classSessionId: session.id }), 'conflict');

    const pubBooked = await api.getPublicClassSeries(series.id);
    expect(pubBooked.upcomingSessions[0]).toMatchObject({ spotsRemaining: 1, viewerHasActiveBooking: true, viewerBookingId: first.id });

    // Another user cannot view or cancel Priya's booking
    await signInAs('jordan@example.com');
    await expectCode(api.getMyBooking(first.id), 'not_found');
    await expectCode(api.cancelMyBooking(first.id), 'not_found');

    // Jordan takes the 2nd (final) spot
    const second = await api.createClassBooking({ classSessionId: session.id });
    expect(second.status).toBe('confirmed');

    // Session now full -> Sam blocked
    await signInAs('sam@example.com');
    await expectCode(api.createClassBooking({ classSessionId: session.id }), 'conflict');

    // Priya cancels -> releases 1 spot and Priya can rebook again
    await signInAs('priya@example.com');
    const cancelled = await api.cancelMyBooking(first.id, 'Schedule clash');
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.paymentStatus).toBe('not_required');
    expect(cancelled.cancellationReason).toBe('Schedule clash');

    const rebooked = await api.createClassBooking({ classSessionId: session.id });
    expect(rebooked.status).toBe('confirmed');
    expect(rebooked.id).not.toBe(first.id);

    // Module 2 guard: Maya cannot drop session capacity below allocated (2)
    await signInAs('maya@example.com');
    await expectCode(api.updateClassSession(NORTHSIDE, session.id, { capacityOverride: 1 }), 'validation');
  });

  it('keeps paid class booking pending_payment/pending and flips paymentStatus to cancelled when cancelled', async () => {
    const series = await api.getPublicClassSeries('cls_n_reformer');
    const targetSession = series.upcomingSessions.find((s) => s.status === 'scheduled' && !s.isPast)!;

    await signInAs('priya@example.com');
    const booking = await api.createClassBooking({ classSessionId: targetSession.id });
    expect(booking.status).toBe('pending_payment');
    expect(booking.paymentStatus).toBe('pending');
    expect(booking.totalCents).toBe(3200);

    const cancelled = await api.cancelMyBooking(booking.id);
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.paymentStatus).toBe('cancelled');
    await expectCode(api.cancelMyBooking(booking.id), 'conflict');
  });

  it('serializes concurrent class bookings so one user never creates duplicate spots or oversells', async () => {
    const concurrentApi = new MockBackend({ store, latencyMs: [5, 15], now: () => now });
    await concurrentApi.signIn({ email: 'maya@example.com', password: DEMO_PASSWORD });
    const [cat] = await concurrentApi.listCategories('class');
    const series = await concurrentApi.createClassSeries(NORTHSIDE, {
      categoryId: cat.id,
      title: 'Single-Spot Private',
      timezone: 'Australia/Melbourne',
      defaultDurationMinutes: 45,
      defaultCapacity: 1,
      dropInPriceCents: 0,
      isRecurring: false,
    });
    const session = await concurrentApi.createClassSession(NORTHSIDE, series.id, {
      startsAt: futureIso(3, 8, 0),
    });

    await concurrentApi.signOut();
    await concurrentApi.signIn({ email: 'priya@example.com', password: DEMO_PASSWORD });

    const results = await Promise.allSettled(
      Array.from({ length: 6 }, () => concurrentApi.createClassBooking({ classSessionId: session.id })),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(5);

    const detail = await concurrentApi.getPublicClassSeries(series.id);
    expect(detail.upcomingSessions[0].spotsRemaining).toBe(0);
    expect(detail.upcomingSessions[0].isFull).toBe(true);
  });

  it('prevents overselling across two MockBackend instances sharing a store in one event loop (not a cross-tab localStorage guarantee)', async () => {
    await signInAs('maya@example.com');
    const [cat] = await api.listCategories('class');
    const series = await api.createClassSeries(NORTHSIDE, {
      categoryId: cat.id,
      title: 'Final Spot Race',
      timezone: 'Australia/Melbourne',
      defaultDurationMinutes: 45,
      defaultCapacity: 1,
      dropInPriceCents: 0,
      isRecurring: false,
    });
    const session = await api.createClassSession(NORTHSIDE, series.id, {
      startsAt: futureIso(4, 8, 0),
    });

    // Two MockBackend instances sharing the same in-memory store within ONE JS event loop.
    // Note: this does NOT prove real multi-tab localStorage atomicity; see audit report.
    const clientA = new MockBackend({ store, latencyMs: [5, 12], now: () => now });
    const clientB = new MockBackend({ store, latencyMs: [5, 12], now: () => now });
    await clientA.signIn({ email: 'priya@example.com', password: DEMO_PASSWORD });
    await clientB.signIn({ email: 'jordan@example.com', password: DEMO_PASSWORD });

    const settled = await Promise.allSettled([
      clientA.createClassBooking({ classSessionId: session.id }),
      clientB.createClassBooking({ classSessionId: session.id }),
    ]);
    const won = settled.filter((r) => r.status === 'fulfilled');
    const lost = settled.filter((r) => r.status === 'rejected');
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(1);
    expect(((lost[0] as PromiseRejectedResult).reason as ApiError).code).toBe('conflict');

    const freshCheck = new MockBackend({ store, latencyMs: [0, 0], now: () => now });
    expect((await freshCheck.getPublicClassSeries(series.id)).upcomingSessions.find((x) => x.id === session.id)?.spotsRemaining).toBe(0);
  });

  it('migrates v7 and v8 localStorage data to v9 without losing accounts, hosts, events or classes', async () => {
    const seededV7 = JSON.parse(store.getItem('joinio.demo.db')!);
    seededV7.version = 7;
    delete seededV7.hostFollows;
    delete seededV7.externalEventListings;
    delete seededV7.bookings;
    delete seededV7.bookingItems;
    delete seededV7.classPassProducts;
    delete seededV7.classPassEligibleSeries;
    delete seededV7.participantClassPasses;
    delete seededV7.passRefundHolds;
    delete seededV7.classCreditLedgerEntries;
    delete seededV7.hostParticipantRestrictions;
    store.setItem('joinio.demo.db', JSON.stringify(seededV7));

    const migrated = new MockBackend({ store, latencyMs: [0, 0], now: () => now });
    expect((await migrated.getPublicEvent('evt_brc_social')).title).toBe('Thursday Social 5K & Coffee');
    expect((await migrated.listPublicDiscovery({ kind: 'external' })).length).toBeGreaterThanOrEqual(2);
    expect((await migrated.getHostFollowStatus('northside-pilates')).followerCount).toBe(1);
    const clay = await migrated.getPublicHost('clay-and-co');
    expect(clay.name).toBe('Clay & Co.');
    expect(CLAY).toBe('hst_clay');

    const saved = JSON.parse(store.getItem('joinio.demo.db')!);
    expect(saved.version).toBe(11);
    expect(saved.classPassProducts).toBeDefined();
    expect(saved.hostParticipantRestrictions).toEqual([]);
    expect(saved.passRefundHolds).toEqual([]);
    // v8 -> v10 also succeeds cleanly and preserves existing bookings
    saved.version = 8;
    store.setItem('joinio.demo.db', JSON.stringify(saved));
    const migratedV8 = new MockBackend({ store, latencyMs: [0, 0], now: () => now });
    expect((await migratedV8.getPublicClassSeries('cls_n_reformer')).lateCancelForfeitsCredit).toBe(true);
    expect(JSON.parse(store.getItem('joinio.demo.db')!).version).toBe(11);
  });
});

describe('Module 3 Audit — Existing Class Passes, Restrictions, Policies & Storage Lock', () => {
  function readDb() {
    return JSON.parse(store.getItem('joinio.demo.db')!);
  }

  function writeDb(db: unknown) {
    store.setItem('joinio.demo.db', JSON.stringify(db));
    api = new MockBackend({ store, latencyMs: [0, 0], now: () => now });
  }

  it('lists eligible existing class passes, redeems credits atomically, appends immutable ledger, and exhausts at zero', async () => {
    await signInAs('priya@example.com');
    const passes = await api.listMyEligibleClassPasses('cls_n_reformer');
    expect(passes).toHaveLength(1);
    expect(passes[0]).toMatchObject({
      id: 'pass_priya_n_ref',
      creditsRemaining: 5,
      creditsRequired: 1,
    });

    // Class series that does NOT accept passes returns empty list and rejects redemption
    expect(await api.listMyEligibleClassPasses('cls_n_mat')).toEqual([]);
    const matSeries = await api.getPublicClassSeries('cls_n_mat');
    const matSession = matSeries.upcomingSessions.find((s) => s.status === 'scheduled' && !s.isPast)!;
    await expectCode(
      api.createClassBooking({
        classSessionId: matSession.id,
        settlement: 'class_credit',
        classPassId: 'pass_priya_n_ref',
      }),
      'validation',
    );

    // Redeem 1 credit on an eligible Reformer Foundations session
    const refSeries = await api.getPublicClassSeries('cls_n_reformer');
    const sessions = refSeries.upcomingSessions.filter((s) => s.status === 'scheduled' && !s.isPast);
    const booked = await api.createClassBooking({
      classSessionId: sessions[0].id,
      settlement: 'class_credit',
      classPassId: 'pass_priya_n_ref',
      idempotencyKey: 'pass-redeem-1',
    });
    expect(booked.status).toBe('confirmed');
    expect(booked.paymentStatus).toBe('not_required');
    expect(booked.totalCents).toBe(0);
    expect(booked.usesClassPass).toBe(true);
    expect(booked.creditsUsed).toBe(1);
    expect(booked.items[0]).toMatchObject({
      settlementMethod: 'class_credit',
      classPassId: 'pass_priya_n_ref',
      creditCostSnapshot: 1,
    });

    // Idempotent retry returns the same booking without double-consuming credits
    const retry = await api.createClassBooking({
      classSessionId: sessions[0].id,
      settlement: 'class_credit',
      classPassId: 'pass_priya_n_ref',
      idempotencyKey: 'pass-redeem-1',
    });
    expect(retry.id).toBe(booked.id);

    let db = readDb();
    let pass = db.participantClassPasses.find((p: { id: string }) => p.id === 'pass_priya_n_ref');
    expect(pass.creditsRemainingCached).toBe(4);
    expect(pass.status).toBe('active');
    const redemptions = db.classCreditLedgerEntries.filter(
      (l: { entryType: string; classPassId: string }) => l.entryType === 'redeem_booking' && l.classPassId === 'pass_priya_n_ref',
    );
    expect(redemptions).toHaveLength(1);
    expect(redemptions[0]).toMatchObject({ creditsDelta: -1, balanceAfter: 4 });

    // Free settlement spoof on paid session is rejected
    await expectCode(
      api.createClassBooking({ classSessionId: sessions[1].id, settlement: 'free' }),
      'validation',
    );

    // Exhausting final credit flips pass status to 'exhausted' and blocks further redemptions
    pass.creditsRemainingCached = 1;
    writeDb(db);
    await signInAs('priya@example.com');
    const finalBooked = await api.createClassBooking({
      classSessionId: sessions[1].id,
      settlement: 'class_credit',
      classPassId: 'pass_priya_n_ref',
    });
    expect(finalBooked.status).toBe('confirmed');

    db = readDb();
    pass = db.participantClassPasses.find((p: { id: string }) => p.id === 'pass_priya_n_ref');
    expect(pass.creditsRemainingCached).toBe(0);
    expect(pass.status).toBe('exhausted');
    expect(await api.listMyEligibleClassPasses('cls_n_reformer')).toEqual([]);
    await expectCode(
      api.createClassBooking({
        classSessionId: sessions[2].id,
        settlement: 'class_credit',
        classPassId: 'pass_priya_n_ref',
      }),
      'conflict',
    );
  });

  it('rejects expired passes, wrong-host passes, ineligible series, and passes covered by pending refund clawback', async () => {
    await signInAs('priya@example.com');
    const refSeries = await api.getPublicClassSeries('cls_n_reformer');
    const session = refSeries.upcomingSessions.find((s) => s.status === 'scheduled' && !s.isPast)!;
    const claySeries = await api.getPublicClassSeries('cls_c_wheel');
    const claySession = claySeries.upcomingSessions.find((s) => s.status === 'scheduled' && !s.isPast)!;

    // 1. Expired pass
    const db = readDb();
    db.participantClassPasses[0].expiresAt = new Date(now.getTime() - 60_000).toISOString();
    writeDb(db);
    await signInAs('priya@example.com');
    expect(await api.listMyEligibleClassPasses('cls_n_reformer')).toEqual([]);
    await expectCode(
      api.createClassBooking({ classSessionId: session.id, classPassId: 'pass_priya_n_ref' }),
      'conflict',
    );

    // 2. Wrong host (Northside pass cannot book a Clay & Co. class that DOES accept class passes)
    db.participantClassPasses[0].expiresAt = futureIso(30);
    const claySeriesDb = db.classSeries.find((s: { id: string }) => s.id === 'cls_c_wheel');
    claySeriesDb.acceptsClassPass = true;
    claySeriesDb.creditsRequired = 1;
    writeDb(db);
    await signInAs('priya@example.com');
    await expectCode(
      api.createClassBooking({ classSessionId: claySession.id, classPassId: 'pass_priya_n_ref' }),
      'conflict',
    );

    // 3. Ineligible series (pass whitelist excludes newly created pass-accepting series)
    await signInAs('maya@example.com');
    const [cat] = await api.listCategories('class');
    const otherSeries = await api.createClassSeries(NORTHSIDE, {
      categoryId: cat.id,
      title: 'Private Cadillac Session',
      timezone: 'Australia/Melbourne',
      defaultDurationMinutes: 50,
      defaultCapacity: 4,
      dropInPriceCents: 6000,
      isRecurring: false,
      acceptsClassPass: true,
      creditsRequired: 2,
    });
    const otherSession = await api.createClassSession(NORTHSIDE, otherSeries.id, {
      startsAt: futureIso(5, 9, 0),
    });
    await signInAs('priya@example.com');
    expect(await api.listMyEligibleClassPasses(otherSeries.id)).toEqual([]);
    await expectCode(
      api.createClassBooking({ classSessionId: otherSession.id, classPassId: 'pass_priya_n_ref' }),
      'validation',
    );

    // 4. Pending refund clawback covering remaining credits blocks redemption
    const db2 = readDb();
    db2.passRefundHolds.push({
      id: 'rf_hold_1',
      classPassId: 'pass_priya_n_ref',
      status: 'requested',
      creditsClawbackRequested: 5,
    });
    writeDb(db2);
    await signInAs('priya@example.com');
    expect(await api.listMyEligibleClassPasses('cls_n_reformer')).toEqual([]);
    await expectCode(
      api.createClassBooking({ classSessionId: session.id, classPassId: 'pass_priya_n_ref' }),
      'conflict',
    );

    // 5. Wrong user cannot use Priya's pass
    await signInAs('jordan@example.com');
    await expectCode(
      api.createClassBooking({ classSessionId: session.id, classPassId: 'pass_priya_n_ref' }),
      'conflict',
    );
  });

  it('enforces active host-specific booking_blocked restrictions without leaking internalNote', async () => {
    const db = readDb();
    db.hostParticipantRestrictions.push(
      {
        id: 'rst_priya_northside',
        hostId: NORTHSIDE,
        userId: 'usr_priya',
        restrictionType: 'booking_blocked',
        sourceReason: 'manual',
        status: 'active',
        startsAt: new Date(now.getTime() - 60_000).toISOString(),
        endsAt: futureIso(10),
        participantReason: 'Contact studio reception.',
        internalNote: 'CONFIDENTIAL_STAFF_NOTE_XYZ',
        createdByUserId: 'usr_maya',
        liftedAt: null,
        liftReason: null,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      },
      // Expired restriction on Brunswick must NOT block booking
      {
        id: 'rst_priya_brunswick_expired',
        hostId: BRUNSWICK,
        userId: 'usr_priya',
        restrictionType: 'booking_blocked',
        sourceReason: 'manual',
        status: 'active',
        startsAt: new Date(now.getTime() - 86_400_000 * 5).toISOString(),
        endsAt: new Date(now.getTime() - 60_000).toISOString(),
        participantReason: 'Old hold',
        internalNote: 'EXPIRED_NOTE',
        createdByUserId: 'usr_tom',
        liftedAt: null,
        liftReason: null,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      },
    );
    writeDb(db);

    const refSeries = await api.getPublicClassSeries('cls_n_reformer');
    const refSession = refSeries.upcomingSessions.find((s) => s.status === 'scheduled' && !s.isPast)!;

    await signInAs('priya@example.com');
    const errClass = await expectCode(
      api.createClassBooking({ classSessionId: refSession.id, classPassId: 'pass_priya_n_ref' }),
      'forbidden',
    );
    expect(errClass.message).toBe('Booking with this host is currently restricted.');
    expect(errClass.message).not.toContain('CONFIDENTIAL_STAFF_NOTE_XYZ');
    expect(errClass.message).not.toContain('Contact studio reception');

    // Event booking at the restricted host (if present) is also blocked
    await signInAs('maya@example.com');
    const [evCat] = await api.listCategories('event');
    const ev = await api.createEventDraft(NORTHSIDE, {
      categoryId: evCat.id,
      title: 'Northside Open Evening',
      startsAt: futureIso(5, 18, 0),
      endsAt: futureIso(5, 20, 0),
      city: 'Melbourne',
      venueName: 'Northside Studio',
    });
    const tier = await api.upsertEventTicketType(NORTHSIDE, ev.id, { name: 'Free Entry', priceCents: 0, capacity: 10 });
    await api.publishEvent(NORTHSIDE, ev.id);

    await signInAs('priya@example.com');
    const errEvent = await expectCode(
      api.createEventBooking({ eventId: ev.id, ticketLines: [{ ticketTypeId: tier.id, quantity: 1 }] }),
      'forbidden',
    );
    expect(errEvent.message).toBe('Booking with this host is currently restricted.');
    expect(errEvent.message).not.toContain('CONFIDENTIAL_STAFF_NOTE_XYZ');
    expect(errEvent.message).not.toContain('Contact studio reception');

    // Boundary checks: endsAt === now is expired (allowed); startsAt === now is active (blocked); malformed dates fail closed.
    const dbBoundary = readDb();
    dbBoundary.hostParticipantRestrictions[0].startsAt = new Date(now.getTime() - 60_000).toISOString();
    dbBoundary.hostParticipantRestrictions[0].endsAt = now.toISOString();
    writeDb(dbBoundary);
    await signInAs('priya@example.com');
    const atEndBooking = await api.createEventBooking({
      eventId: ev.id,
      ticketLines: [{ ticketTypeId: tier.id, quantity: 1 }],
    });
    expect(atEndBooking.status).toBe('confirmed');
    await api.cancelMyBooking(atEndBooking.id);

    dbBoundary.hostParticipantRestrictions[0].startsAt = now.toISOString();
    dbBoundary.hostParticipantRestrictions[0].endsAt = futureIso(2);
    writeDb(dbBoundary);
    await signInAs('priya@example.com');
    await expectCode(
      api.createEventBooking({ eventId: ev.id, ticketLines: [{ ticketTypeId: tier.id, quantity: 1 }] }),
      'forbidden',
    );

    dbBoundary.hostParticipantRestrictions[0].startsAt = 'not-a-valid-date';
    dbBoundary.hostParticipantRestrictions[0].endsAt = 'also-invalid';
    writeDb(dbBoundary);
    await signInAs('priya@example.com');
    const malformedErr = await expectCode(
      api.createEventBooking({ eventId: ev.id, ticketLines: [{ ticketTypeId: tier.id, quantity: 1 }] }),
      'forbidden',
    );
    expect(malformedErr.message).toBe('Booking with this host is currently restricted.');

    // Other host (Brunswick, expired restriction) and Jordan (unrestricted at Northside) still succeed
    const brcBooking = await api.createEventBooking({
      eventId: 'evt_brc_social',
      ticketLines: [{ ticketTypeId: 'tkt_brc_free', quantity: 1 }],
    });
    expect(brcBooking.status).toBe('confirmed');

    await signInAs('jordan@example.com');
    const jordanBooking = await api.createClassBooking({ classSessionId: refSession.id });
    expect(jordanBooking.status).toBe('pending_payment');

    // Lifted or future-dated restrictions do not block Priya
    const db2 = readDb();
    db2.hostParticipantRestrictions[0].status = 'lifted';
    db2.hostParticipantRestrictions[0].liftedAt = now.toISOString();
    db2.hostParticipantRestrictions.push({
      id: 'rst_priya_future',
      hostId: NORTHSIDE,
      userId: 'usr_priya',
      restrictionType: 'booking_blocked',
      sourceReason: 'manual',
      status: 'active',
      startsAt: futureIso(2),
      endsAt: futureIso(10),
      participantReason: '',
      internalNote: 'FUTURE_NOTE',
      createdByUserId: 'usr_maya',
      liftedAt: null,
      liftReason: null,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });
    writeDb(db2);
    await signInAs('priya@example.com');
    const allowedAfterLift = await api.createEventBooking({
      eventId: ev.id,
      ticketLines: [{ ticketTypeId: tier.id, quantity: 1 }],
    });
    expect(allowedAfterLift.status).toBe('confirmed');
  });

  it('respects host cancellation cutoffs without auto-restoring credits or auto-issuing refunds', async () => {
    // Host validation: lateCancelForfeitsCredit requires lateCancelCutoffMinutes
    await signInAs('maya@example.com');
    const [cat] = await api.listCategories('class');
    await expectCode(
      api.createClassSeries(NORTHSIDE, {
        categoryId: cat.id,
        title: 'Invalid Policy Class',
        timezone: 'Australia/Melbourne',
        defaultDurationMinutes: 45,
        defaultCapacity: 5,
        dropInPriceCents: 2000,
        isRecurring: false,
        lateCancelCutoffMinutes: null,
        lateCancelForfeitsCredit: true,
      }),
      'validation',
    );

    const refSeries = await api.getPublicClassSeries('cls_n_reformer');
    // Pick a session > 12h away (timely) and create one 2h away (inside 12h cutoff)
    const farSession = refSeries.upcomingSessions.find(
      (s) => s.status === 'scheduled' && !s.isPast && Date.parse(s.startsAt) - now.getTime() > 24 * 3_600_000,
    )!;
    const soonSession = await api.createClassSession(NORTHSIDE, 'cls_n_reformer', {
      startsAt: new Date(now.getTime() + 2 * 3_600_000).toISOString(),
      durationMinutes: 50,
    });

    await signInAs('priya@example.com');
    // 1. Timely cancel (> 12h before class) -> does NOT auto-restore credit
    const timely = await api.createClassBooking({
      classSessionId: farSession.id,
      classPassId: 'pass_priya_n_ref',
    });
    expect(timely.isPastCancellationCutoff).toBe(false);
    const timelyCancelled = await api.cancelMyBooking(timely.id, 'Early notice');
    expect(timelyCancelled.status).toBe('cancelled');
    expect(timelyCancelled.creditOutcome).toBe('held_no_auto_restore');

    // 2. Late cancel (2h before class, inside 12h host cutoff) -> forfeits credit without restoring
    const late = await api.createClassBooking({
      classSessionId: soonSession.id,
      classPassId: 'pass_priya_n_ref',
    });
    expect(late.isPastCancellationCutoff).toBe(true);
    const lateCancelled = await api.cancelMyBooking(late.id, 'Last minute');
    expect(lateCancelled.status).toBe('cancelled');
    expect(lateCancelled.creditOutcome).toBe('forfeited_late_cancel');

    const db = readDb();
    const pass = db.participantClassPasses.find((p: { id: string }) => p.id === 'pass_priya_n_ref');
    expect(pass.creditsRemainingCached).toBe(3); // 5 - 1 - 1; neither cancel auto-restored
    const restores = db.classCreditLedgerEntries.filter(
      (l: { entryType: string }) => l.entryType === 'restore_cancellation' || l.entryType === 'restore_host_cancelled' || l.entryType === 'forfeit_late_cancel',
    );
    expect(restores).toHaveLength(0);

    // 2b. Unconfigured host cancellation policy (null cutoff, forfeit=false) also fails closed
    const dbUnconf = readDb();
    dbUnconf.classPassProducts.push({
      id: 'pp_n_all',
      hostId: NORTHSIDE,
      title: 'All-Classes Demo Pass',
      description: 'Covers unconfigured class series for fail-closed cancel test.',
      creditsTotal: 3,
      priceCents: 0,
      currency: 'AUD',
      validityDays: 90,
      appliesToAllSeries: true,
      isActive: true,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });
    const matRec = dbUnconf.classSeries.find((s: { id: string }) => s.id === 'cls_n_mat');
    matRec.acceptsClassPass = true;
    matRec.creditsRequired = 1;
    matRec.lateCancelCutoffMinutes = null;
    matRec.lateCancelForfeitsCredit = false;
    dbUnconf.participantClassPasses.push({
      id: 'pass_priya_all',
      userId: 'usr_priya',
      hostId: NORTHSIDE,
      passProductId: 'pp_n_all',
      passTitleSnapshot: 'All-Classes Demo Pass',
      creditsGranted: 3,
      creditsRemainingCached: 3,
      status: 'active',
      purchasedAt: now.toISOString(),
      activatedAt: now.toISOString(),
      expiresAt: futureIso(60),
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });
    writeDb(dbUnconf);
    await signInAs('priya@example.com');
    const matSeries = await api.getPublicClassSeries('cls_n_mat');
    const matSession = matSeries.upcomingSessions.find((s) => s.status === 'scheduled' && !s.isPast)!;
    const unconfBooked = await api.createClassBooking({
      classSessionId: matSession.id,
      classPassId: 'pass_priya_all',
    });
    const unconfCancelled = await api.cancelMyBooking(unconfBooked.id, 'No policy configured');
    expect(unconfCancelled.creditOutcome).toBe('held_no_auto_restore');
    expect(unconfCancelled.lateCancelCutoffMinutes).toBeNull();
    const dbAfterUnconf = readDb();
    expect(dbAfterUnconf.participantClassPasses.find((p: { id: string }) => p.id === 'pass_priya_all').creditsRemainingCached).toBe(2);
    expect(
      dbAfterUnconf.classCreditLedgerEntries.filter(
        (l: { entryType: string }) =>
          l.entryType === 'restore_cancellation' || l.entryType === 'restore_host_cancelled' || l.entryType === 'forfeit_late_cancel',
      ),
    ).toHaveLength(0);

    // 3. Already-paid ('succeeded') booking cancellation never auto-issues a refund status
    const paid = await api.createEventBooking({
      eventId: 'evt_clay_datenight',
      ticketLines: [{ ticketTypeId: 'tkt_clay_wheel', quantity: 1 }],
    });
    const dbAfterPaid = readDb();
    const paidRec = dbAfterPaid.bookings.find((b: { id: string }) => b.id === paid.id);
    paidRec.status = 'confirmed';
    paidRec.paymentStatus = 'succeeded';
    writeDb(dbAfterPaid);
    await signInAs('priya@example.com');
    const cancelledPaid = await api.cancelMyBooking(paid.id, 'Plans changed');
    expect(cancelledPaid.status).toBe('cancelled');
    expect(cancelledPaid.paymentStatus).toBe('succeeded');
  });

  it('uses navigator.locks exclusively around bookings when available', async () => {
    const requestedLocks: string[] = [];
    const originalNav = globalThis.navigator;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        locks: {
          request: async <R>(name: string, _opts: { mode: 'exclusive' }, cb: () => Promise<R>): Promise<R> => {
            requestedLocks.push(name);
            return cb();
          },
        },
      },
    });
    try {
      await signInAs('priya@example.com');
      const res = await api.createEventBooking({
        eventId: 'evt_brc_social',
        ticketLines: [{ ticketTypeId: 'tkt_brc_free', quantity: 1 }],
      });
      expect(res.status).toBe('confirmed');
      expect(requestedLocks).toEqual(['joinio.demo.db']);
    } finally {
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: originalNav,
      });
    }
  });
});

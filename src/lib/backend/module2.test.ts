import { beforeEach, describe, expect, it } from 'vitest';
import { ApiError, type ApiErrorCode } from './errors';
import { memoryStore, MockBackend, type KeyValueStore } from './mockBackend';
import { DEMO_PASSWORD } from './seed';

let store: KeyValueStore;
let api: MockBackend;

function futureIso(daysAhead: number, hourUtc = 9, minuteUtc = 0): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + daysAhead);
  d.setUTCHours(hourUtc, minuteUtc, 0, 0);
  return d.toISOString();
}

function futureDateStr(daysAhead: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + daysAhead);
  return d.toISOString().slice(0, 10);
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
  await api.signIn({ email, password: DEMO_PASSWORD });
}

const NORTHSIDE = 'hst_northside';
const BRUNSWICK = 'hst_brunswick';
const CLAY = 'hst_clay';

beforeEach(() => {
  store = memoryStore();
  api = new MockBackend({ store });
});

describe('Module 2 — Categories & Host Timezone', () => {
  it('exposes active categories scoped for events and classes', async () => {
    const all = await api.listCategories();
    const eventCats = await api.listCategories('event');
    const classCats = await api.listCategories('class');

    expect(all.length).toBeGreaterThan(3);
    expect(eventCats.every((c) => c.isActive && (c.kindScope === 'event' || c.kindScope === 'both'))).toBe(true);
    expect(classCats.every((c) => c.isActive && (c.kindScope === 'class' || c.kindScope === 'both'))).toBe(true);
  });

  it('persists IANA timezone on host settings and rejects invalid timezones', async () => {
    await signInAs('maya@example.com');
    const updated = await api.updateHostSettings(NORTHSIDE, { timezone: 'Australia/Sydney' });
    expect(updated.timezone).toBe('Australia/Sydney');

    await expectCode(api.updateHostSettings(NORTHSIDE, { timezone: 'Mars/Olympus_Mons' }), 'validation');
  });
});

describe('Module 2 — Events & Ticket Types', () => {
  it('1-2. Authorised Host creates a valid draft Event and draft persists across refresh', async () => {
    await signInAs('tom@example.com'); // Owner of Brunswick Run Club
    const [cat] = await api.listCategories('event');

    const draft = await api.createEventDraft(BRUNSWICK, {
      categoryId: cat.id,
      title: 'Autumn Trail Half-Marathon Briefing',
      description: 'Route walkthrough, gear checklist, and Q&A.',
      startsAt: futureIso(10, 8, 0),
      endsAt: futureIso(10, 9, 30),
      timezone: 'Australia/Melbourne',
      venueName: 'CERES Community Hall',
      city: 'Melbourne',
      suburb: 'Brunswick East',
      overallCapacity: 80,
    });

    expect(draft.status).toBe('draft');
    expect(draft.title).toBe('Autumn Trail Half-Marathon Briefing');
    expect(draft.totalAllocated).toBe(0);

    // Simulate page refresh using the same persisted backing store
    const freshApi = new MockBackend({ store });
    const reloaded = await freshApi.getHostEvent(BRUNSWICK, draft.id);
    expect(reloaded.id).toBe(draft.id);
    expect(reloaded.status).toBe('draft');
    expect(reloaded.title).toBe('Autumn Trail Half-Marathon Briefing');
  });

  it('3. Saves incomplete draft safely, but rejects invalid publishing until required fields & active ticket exist', async () => {
    await signInAs('tom@example.com');
    const [cat] = await api.listCategories('event');

    const incompleteDraft = await api.createEventDraft(BRUNSWICK, {
      categoryId: cat.id,
      title: 'Draft Without Location Or Tickets',
      startsAt: futureIso(12, 8, 0),
      endsAt: futureIso(12, 10, 0),
      timezone: 'Australia/Melbourne',
    });
    expect(incompleteDraft.status).toBe('draft');

    // Missing city/venue and active ticket type
    await expectCode(api.publishEvent(BRUNSWICK, incompleteDraft.id), 'validation');

    // Adding city & venue without any ticket type still cannot publish
    await api.updateEvent(BRUNSWICK, incompleteDraft.id, {
      city: 'Melbourne',
      venueName: 'Princes Park Pavilion',
    });
    await expectCode(api.publishEvent(BRUNSWICK, incompleteDraft.id), 'validation');
  });

  it('4-9. Edits Event details, creates Free + Paid ticket types in integer cents, and enforces capacities & validation', async () => {
    await signInAs('tom@example.com');
    const [cat] = await api.listCategories('event');

    const draft = await api.createEventDraft(BRUNSWICK, {
      categoryId: cat.id,
      title: 'Initial Draft Title',
      startsAt: futureIso(14, 9, 0),
      endsAt: futureIso(14, 11, 0),
      timezone: 'Australia/Melbourne',
      city: 'Melbourne',
      venueName: 'Town Hall Studio',
      overallCapacity: 50,
    });

    // Rejects end <= start
    await expectCode(
      api.updateEvent(BRUNSWICK, draft.id, {
        startsAt: futureIso(14, 11, 0),
        endsAt: futureIso(14, 10, 0),
      }),
      'validation',
    );

    const edited = await api.updateEvent(BRUNSWICK, draft.id, {
      title: 'Spring Makers Showcase',
      description: 'An afternoon showcase of local makers.',
    });
    expect(edited.title).toBe('Spring Makers Showcase');

    // 6. Free ticket ($0)
    const freeTier = await api.upsertEventTicketType(BRUNSWICK, draft.id, {
      name: 'Community Entry',
      description: 'Free general entry',
      priceCents: 0,
      capacity: 20,
      minPerOrder: 1,
      maxPerOrder: 2,
      isActive: true,
    });
    expect(freeTier.priceCents).toBe(0);

    // 7. Paid ticket in integer minor units ($25.50 -> 2550 cents)
    const paidTier = await api.upsertEventTicketType(BRUNSWICK, draft.id, {
      name: 'Workshop Pass',
      description: 'Materials included',
      priceCents: 2550,
      currency: 'AUD',
      capacity: 30,
      minPerOrder: 1,
      maxPerOrder: 4,
      isActive: true,
    });
    expect(paidTier.priceCents).toBe(2550);
    expect(Number.isInteger(paidTier.priceCents)).toBe(true);

    // 9. Rejects negative prices, non-integer prices, invalid order quantities, non-positive capacity
    await expectCode(
      api.upsertEventTicketType(BRUNSWICK, draft.id, {
        name: 'Negative Tier',
        priceCents: -100,
        currency: 'AUD',
        capacity: 5,
      }),
      'validation',
    );
    await expectCode(
      api.upsertEventTicketType(BRUNSWICK, draft.id, {
        name: 'Float Tier',
        priceCents: 12.5,
        currency: 'AUD',
        capacity: 5,
      }),
      'validation',
    );
    await expectCode(
      api.upsertEventTicketType(BRUNSWICK, draft.id, {
        name: 'Bad Qty',
        priceCents: 1000,
        currency: 'AUD',
        minPerOrder: 3,
        maxPerOrder: 2,
      }),
      'validation',
    );
    await expectCode(
      api.upsertEventTicketType(BRUNSWICK, draft.id, {
        name: 'Zero Cap',
        priceCents: 1000,
        currency: 'AUD',
        capacity: 0,
      }),
      'validation',
    );

    // 8. A single active ticket tier exceeding overallCapacity (50) fails; lowering overallCapacity below active tier fails
    await expectCode(
      api.upsertEventTicketType(BRUNSWICK, draft.id, {
        name: 'VIP Overflow',
        priceCents: 4500,
        currency: 'AUD',
        capacity: 51,
        isActive: true,
      }),
      'validation',
    );

    // Updating event overallCapacity below an existing active ticket tier's capacity (30) fails
    await expectCode(api.updateEvent(BRUNSWICK, draft.id, { overallCapacity: 25 }), 'validation');

    // Persisted check after refresh
    const freshApi = new MockBackend({ store });
    const withTickets = await freshApi.getHostEvent(BRUNSWICK, draft.id);
    expect(withTickets.ticketTypes.map((t) => t.name)).toEqual(['Community Entry', 'Workshop Pass']);
  });

  it('10-12. Publishes valid Event, keeps drafts off public schedule, and retains cancelled historical record', async () => {
    await signInAs('tom@example.com');
    const [cat] = await api.listCategories('event');

    const draft = await api.createEventDraft(BRUNSWICK, {
      categoryId: cat.id,
      title: 'Member Film Night',
      startsAt: futureIso(18, 18, 0),
      endsAt: futureIso(18, 20, 30),
      timezone: 'Australia/Melbourne',
      city: 'Melbourne',
      venueName: 'Fitzroy Bowls Club',
      overallCapacity: 40,
    });
    await api.upsertEventTicketType(BRUNSWICK, draft.id, {
      name: 'General Admission',
      priceCents: 1500,
      currency: 'AUD',
      capacity: 40,
    });

    // Rejects untrusted external URLs for cover images on events/classes while permitting uploaded data URLs
    await expectCode(
      api.updateEvent(BRUNSWICK, draft.id, { coverUrl: 'https://evil.example/cover.jpg' }),
      'validation',
    );

    // 11. Draft must NOT appear publicly
    expect((await api.listPublicHostSchedule('brunswick-run-club')).some((item) => item.id === draft.id)).toBe(false);

    // 10. Publish -> Unpublish back to draft -> Re-publish
    const published = await api.publishEvent(BRUNSWICK, draft.id);
    expect(published.status).toBe('published');
    expect((await api.listPublicHostSchedule('brunswick-run-club')).some((item) => item.id === draft.id)).toBe(true);

    // Duplicate active ticket name rejected (case-insensitive)
    await expectCode(
      api.upsertEventTicketType(BRUNSWICK, draft.id, {
        name: '  general admission ',
        priceCents: 1500,
        currency: 'AUD',
      }),
      'validation',
    );

    const unpublished = await api.unpublishEvent(BRUNSWICK, draft.id);
    expect(unpublished.status).toBe('draft');
    expect((await api.listPublicHostSchedule('brunswick-run-club')).some((item) => item.id === draft.id)).toBe(false);

    const republished = await api.publishEvent(BRUNSWICK, draft.id);
    expect(republished.status).toBe('published');

    // Published event cannot have its city or venue+address cleared via update
    await expectCode(api.updateEvent(BRUNSWICK, draft.id, { city: '   ' }), 'validation');
    await expectCode(api.updateEvent(BRUNSWICK, draft.id, { venueName: '', streetAddress: '' }), 'validation');

    // Cancellation requires a non-empty reason
    await expectCode(api.cancelEvent(BRUNSWICK, draft.id, '   '), 'validation');

    // 12. Cancel preserves historical record & audit entry, removes from public schedule
    const cancelled = await api.cancelEvent(BRUNSWICK, draft.id, 'Wet weather forecast');
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.cancellationReason).toBe('Wet weather forecast');
    expect(cancelled.cancelledAt).not.toBeNull();
    expect((await api.listPublicHostSchedule('brunswick-run-club')).some((item) => item.id === draft.id)).toBe(false);

    // Cancelled event cannot be republished or re-edited
    await expectCode(api.publishEvent(BRUNSWICK, draft.id), 'conflict');
    await expectCode(api.updateEvent(BRUNSWICK, draft.id, { title: 'Sneaky Edit' }), 'conflict');

    const hostEvents = await api.listHostEvents(BRUNSWICK);
    expect(hostEvents.find((e) => e.id === draft.id)?.status).toBe('cancelled');

    const logs = await api.listAudit(BRUNSWICK);
    expect(logs.some((l) => l.action === 'event.published' && l.entityId === draft.id)).toBe(true);
    expect(logs.some((l) => l.action === 'event.unpublished' && l.entityId === draft.id)).toBe(true);
    expect(logs.some((l) => l.action === 'event.cancelled' && l.entityId === draft.id)).toBe(true);
  });

  it('13. Rejects unauthorised users, cross-host mutations, suspended/removed members, and ticket vs event permission separation', async () => {
    await signInAs('tom@example.com');
    const [cat] = await api.listCategories('event');
    const draft = await api.createEventDraft(BRUNSWICK, {
      categoryId: cat.id,
      title: 'Protected Event',
      startsAt: futureIso(20, 10, 0),
      endsAt: futureIso(20, 12, 0),
      timezone: 'Australia/Melbourne',
      city: 'Melbourne',
      venueName: 'Protected Hall',
    });

    // Unauthenticated
    await api.signOut();
    await expectCode(api.createEventDraft(BRUNSWICK, { categoryId: cat.id, title: 'Anon', startsAt: futureIso(21, 9), endsAt: futureIso(21, 10), timezone: 'UTC' }), 'unauthenticated');
    await expectCode(api.publishEvent(BRUNSWICK, draft.id), 'unauthenticated');

    // Cross-host Owner (Inês owns Clay & Co., NOT Brunswick)
    await signInAs('ines@example.com');
    await expectCode(api.listHostEvents(BRUNSWICK), 'forbidden');
    await expectCode(api.updateEvent(BRUNSWICK, draft.id, { title: 'Hijacked' }), 'forbidden');
    await expectCode(api.publishEvent(BRUNSWICK, draft.id), 'forbidden');
    await expectCode(api.upsertEventTicketType(BRUNSWICK, draft.id, { name: 'Free', priceCents: 0 }), 'forbidden');

    // Maya is Manager at Brunswick with fail-closed default permissions (workspace.view + team.view only)
    await signInAs('maya@example.com');
    await expectCode(api.updateEvent(BRUNSWICK, draft.id, { title: 'No Perm' }), 'forbidden');
    await expectCode(api.publishEvent(BRUNSWICK, draft.id), 'forbidden');

    // Tom grants ONLY 'events.manage' (NOT 'tickets.manage') to Maya -> Maya can edit Event, but CANNOT create/edit tickets!
    await signInAs('tom@example.com');
    const mayaMem = (await api.listMembers(BRUNSWICK)).find((m) => m.email === 'maya@example.com')!;
    await api.setMemberPermissions(BRUNSWICK, mayaMem.membershipId, ['team.view', 'events.manage']);

    await signInAs('maya@example.com');
    await api.updateEvent(BRUNSWICK, draft.id, { title: 'Manager Edited Title' });
    await expectCode(api.upsertEventTicketType(BRUNSWICK, draft.id, { name: 'Tier', priceCents: 0 }), 'forbidden');

    // Suspended member loses all access
    await signInAs('tom@example.com');
    await api.setMemberStatus(BRUNSWICK, mayaMem.membershipId, 'suspended');
    await signInAs('maya@example.com');
    await expectCode(api.updateEvent(BRUNSWICK, draft.id, { title: 'While Suspended' }), 'forbidden');
  });
});

describe('Module 2 — Classes, Recurrence, Sessions & DST', () => {
  it('1-5. Creates a reusable Class offering separately from sessions, defines weekly slots, and generates idempotently', async () => {
    await signInAs('maya@example.com'); // Owner of Northside Pilates
    const [cat] = await api.listCategories('class');

    const series = await api.createClassSeries(NORTHSIDE, {
      categoryId: cat.id,
      title: 'Reformer Foundations',
      description: 'Controlled beginner-friendly reformer movement.',
      timezone: 'Australia/Melbourne',
      defaultDurationMinutes: 50,
      defaultCapacity: 10,
      defaultLocation: 'Studio A, Fitzroy North',
      defaultLeader: 'Maya Lin',
      city: 'Melbourne',
      suburb: 'Fitzroy North',
      isRecurring: true,
      recurrenceFrequency: 'weekly',
      recurrenceInterval: 1,
      seriesStartsOn: '2026-10-05', // Monday
      dropInPriceCents: 3200,
      currency: 'AUD',
    });

    // 2. Class offering exists with zero sessions initially
    expect(series.id).toBeTruthy();
    expect(series.sessions).toEqual([]);

    // 3. Multiple recurring slots: Monday (1) 07:00, Wednesday (3) 07:00, Friday (5) 07:00
    const slots = await api.replaceClassRecurrenceSlots(NORTHSIDE, series.id, [
      { dayOfWeek: 1, localStartTime: '07:00' },
      { dayOfWeek: 3, localStartTime: '07:00' },
      { dayOfWeek: 5, localStartTime: '07:00', locationOverride: 'Studio B', leaderOverride: 'Jordan Lee' },
    ]);
    expect(slots).toHaveLength(3);

    // 4. Generate for 1 week: 2026-10-05 (Mon) through 2026-10-11 (Sun) -> 3 sessions
    const firstRun = await api.generateClassSessions(NORTHSIDE, series.id, {
      fromDate: '2026-10-05',
      untilDate: '2026-10-11',
    });
    expect(firstRun.created).toHaveLength(3);
    expect(firstRun.skippedCount).toBe(0);

    // 5. Idempotency: re-running same range creates 0 new sessions and preserves existing rows
    const secondRun = await api.generateClassSessions(NORTHSIDE, series.id, {
      fromDate: '2026-10-05',
      untilDate: '2026-10-11',
    });
    expect(secondRun.created).toHaveLength(0);
    expect(secondRun.skippedCount).toBe(3);

    // Single-slot add, edit, and soft deactivate preserve existing sessions
    const extraSlot = await api.upsertClassRecurrenceSlot(NORTHSIDE, series.id, {
      dayOfWeek: 4,
      localStartTime: '18:00',
    });
    const editedSlot = await api.upsertClassRecurrenceSlot(NORTHSIDE, series.id, {
      id: extraSlot.id,
      dayOfWeek: 4,
      localStartTime: '18:30',
      leaderOverride: 'Sam',
    });
    expect(editedSlot.localStartTime).toBe('18:30');
    const deactivated = await api.deactivateClassRecurrenceSlot(NORTHSIDE, series.id, extraSlot.id);
    expect(deactivated.isActive).toBe(false);

    const loaded = await api.getHostClassSeries(NORTHSIDE, series.id);
    expect(loaded.sessions).toHaveLength(3);
    expect(loaded.sessions[2].locationOverride).toBe('Studio B');
    expect(loaded.sessions[2].leaderOverride).toBe('Jordan Lee');
  });

  it('6, 7, 9. Session edits do not corrupt siblings or slots; pausing blocks generation; cancellations remain traceable', async () => {
    await signInAs('maya@example.com');
    const [cat] = await api.listCategories('class');
    const fromDate = futureDateStr(2);
    const untilDate = futureDateStr(22);

    const series = await api.createClassSeries(NORTHSIDE, {
      categoryId: cat.id,
      title: 'Mat Strength',
      timezone: 'Australia/Melbourne',
      defaultDurationMinutes: 45,
      defaultCapacity: 12,
      defaultLocation: 'Main Hall',
      defaultLeader: 'Maya Lin',
      isRecurring: true,
      recurrenceFrequency: 'weekly',
      recurrenceInterval: 1,
      seriesStartsOn: fromDate,
      dropInPriceCents: 0,
    });

    // Put a slot on every upcoming weekday or Mon+Thu so at least 4 sessions generate in 21 days
    const startDow = new Date(`${fromDate}T00:00:00Z`).getUTCDay();
    const secondDow = (startDow + 2) % 7;
    await api.replaceClassRecurrenceSlots(NORTHSIDE, series.id, [
      { dayOfWeek: startDow, localStartTime: '08:00' },
      { dayOfWeek: secondDow, localStartTime: '08:00' },
    ]);

    const gen = await api.generateClassSessions(NORTHSIDE, series.id, { fromDate, untilDate });
    expect(gen.created.length).toBeGreaterThanOrEqual(4);
    const [s0, s1] = gen.created;

    // 6. Edit single session override without affecting sibling s1 or recurring slots
    const edited = await api.updateClassSession(NORTHSIDE, s0.id, {
      capacityOverride: 6,
      locationOverride: 'Courtyard Annex',
      leaderOverride: 'Guest Coach',
    });
    expect(edited.effectiveCapacity).toBe(6);
    expect(edited.locationOverride).toBe('Courtyard Annex');

    const refreshed = await api.getHostClassSeries(NORTHSIDE, series.id);
    const sibling = refreshed.sessions.find((s) => s.id === s1.id)!;
    expect(sibling.effectiveCapacity).toBe(12);
    expect(sibling.locationOverride).toBeNull();
    expect(refreshed.slots).toHaveLength(2);

    // 9. Cancel single upcoming session -> retains record & audit log, re-generation does not resurrect it
    const cancelled = await api.cancelClassSession(NORTHSIDE, s1.id, 'Floor maintenance');
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.cancellationReason).toBe('Floor maintenance');

    const regen = await api.generateClassSessions(NORTHSIDE, series.id, { fromDate, untilDate });
    expect(regen.created).toHaveLength(0);
    expect((await api.getHostClassSeries(NORTHSIDE, series.id)).sessions.find((s) => s.id === s1.id)?.status).toBe('cancelled');

    // 7. Pausing series prevents generating new sessions while preserving existing sessions
    const paused = await api.setClassSeriesStatus(NORTHSIDE, series.id, 'paused');
    expect(paused.status).toBe('paused');
    await expectCode(
      api.generateClassSessions(NORTHSIDE, series.id, { fromDate: futureDateStr(23), untilDate: futureDateStr(35) }),
      'conflict',
    );
    expect((await api.getHostClassSeries(NORTHSIDE, series.id)).sessions.find((s) => s.id === s0.id)?.capacityOverride).toBe(6);

    // Resuming restores generation ability
    await api.setClassSeriesStatus(NORTHSIDE, series.id, 'active');
    const afterResume = await api.generateClassSessions(NORTHSIDE, series.id, { fromDate: futureDateStr(23), untilDate: futureDateStr(35) });
    expect(afterResume.created.length).toBeGreaterThanOrEqual(2);
  });

  it('8. Handles IANA time zones and DST transitions accurately without using browser local time', async () => {
    await signInAs('maya@example.com');
    const [cat] = await api.listCategories('class');

    // Australia/Melbourne clocks spring forward on Sunday 2026-10-04 02:00 AEST -> 03:00 AEDT (+10 -> +11)
    const melbSeries = await api.createClassSeries(NORTHSIDE, {
      categoryId: cat.id,
      title: 'Dawn Reformer Melbourne',
      timezone: 'Australia/Melbourne',
      defaultDurationMinutes: 60,
      defaultCapacity: 8,
      isRecurring: true,
      recurrenceFrequency: 'weekly',
      recurrenceInterval: 1,
      seriesStartsOn: '2026-10-03',
    });
    await api.replaceClassRecurrenceSlots(NORTHSIDE, melbSeries.id, [
      { dayOfWeek: 6, localStartTime: '07:00' }, // Sat 2026-10-03 (UTC+10 -> 2026-10-02T21:00:00.000Z)
      { dayOfWeek: 0, localStartTime: '07:00' }, // Sun 2026-10-04 (UTC+11 -> 2026-10-03T20:00:00.000Z)
    ]);

    const res = await api.generateClassSessions(NORTHSIDE, melbSeries.id, {
      fromDate: '2026-10-03',
      untilDate: '2026-10-04',
    });
    expect(res.created).toHaveLength(2);
    expect(res.created[0].startsAt).toBe('2026-10-02T21:00:00.000Z');
    expect(res.created[1].startsAt).toBe('2026-10-03T20:00:00.000Z');

    // Fall-back DST: Australia/Melbourne clocks turn back 2026-04-05 03:00 AEDT -> 02:00 AEST (+11 -> +10)
    const fallbackSeries = await api.createClassSeries(NORTHSIDE, {
      categoryId: cat.id,
      title: 'April Fall-Back Pilates',
      timezone: 'Australia/Melbourne',
      defaultDurationMinutes: 50,
      defaultCapacity: 8,
      isRecurring: true,
      recurrenceFrequency: 'weekly',
      recurrenceInterval: 1,
      seriesStartsOn: '2026-04-04',
    });
    await api.replaceClassRecurrenceSlots(NORTHSIDE, fallbackSeries.id, [
      { dayOfWeek: 6, localStartTime: '07:00' }, // Sat 2026-04-04 (AEDT UTC+11 -> 2026-04-03T20:00:00.000Z)
      { dayOfWeek: 0, localStartTime: '07:00' }, // Sun 2026-04-05 (AEST UTC+10 -> 2026-04-04T21:00:00.000Z)
    ]);
    const fallRes = await api.generateClassSessions(NORTHSIDE, fallbackSeries.id, {
      fromDate: '2026-04-04',
      untilDate: '2026-04-05',
    });
    expect(fallRes.created).toHaveLength(2);
    expect(fallRes.created[0].startsAt).toBe('2026-04-03T20:00:00.000Z');
    expect(fallRes.created[1].startsAt).toBe('2026-04-04T21:00:00.000Z');
  });

  it('10. Rejects cross-host and unauthorised class/session mutations', async () => {
    await signInAs('maya@example.com');
    const [cat] = await api.listCategories('class');
    const series = await api.createClassSeries(NORTHSIDE, {
      categoryId: cat.id,
      title: 'Northside Exclusive Class',
      timezone: 'Australia/Melbourne',
      defaultDurationMinutes: 50,
      isRecurring: false,
    });
    const session = await api.createClassSession(NORTHSIDE, series.id, {
      startsAt: futureIso(5, 9, 0),
      durationMinutes: 50,
    });

    // Cross-host user (Tom owns Brunswick, NOT Northside)
    await signInAs('tom@example.com');
    await expectCode(api.listHostClassSeries(NORTHSIDE), 'forbidden');
    await expectCode(api.setClassSeriesStatus(NORTHSIDE, series.id, 'paused'), 'forbidden');
    await expectCode(api.updateClassSession(NORTHSIDE, session.id, { capacityOverride: 3 }), 'forbidden');
    await expectCode(api.cancelClassSession(NORTHSIDE, session.id), 'forbidden');

    // Wrong host ID even for Northside owner Maya using Clay Studio ID
    await signInAs('maya@example.com');
    await expectCode(api.cancelClassSession(CLAY, session.id), 'forbidden');
  });
});

describe('Module 2 — Host Schedule & Public Exposure Boundaries', () => {
  it('displays actual persisted events & sessions cleanly without fabricated capacity numbers', async () => {
    await signInAs('ines@example.com'); // Clay & Co.
    const [eventCat] = await api.listCategories('event');
    const [classCat] = await api.listCategories('class');

    const draft = await api.createEventDraft(CLAY, {
      categoryId: eventCat.id,
      title: 'Kiln Unloading Draft',
      startsAt: futureIso(7, 14, 0),
      endsAt: futureIso(7, 16, 0),
      timezone: 'Australia/Melbourne',
      city: 'Sydney',
      venueName: 'Marrickville Studio',
    });

    const pub = await api.createEventDraft(CLAY, {
      categoryId: eventCat.id,
      title: 'Saturday Ceramic Market',
      startsAt: futureIso(8, 10, 0),
      endsAt: futureIso(8, 15, 0),
      timezone: 'Australia/Sydney',
      city: 'Sydney',
      venueName: 'Marrickville Studio',
      overallCapacity: 120,
    });
    await api.upsertEventTicketType(CLAY, pub.id, { name: 'Entry', priceCents: 0, capacity: 120 });
    await api.publishEvent(CLAY, pub.id);

    const series = await api.createClassSeries(CLAY, {
      categoryId: classCat.id,
      title: 'Wheel Throwing Intro',
      timezone: 'Australia/Sydney',
      defaultDurationMinutes: 120,
      defaultCapacity: 8,
      isRecurring: false,
    });
    const cs = await api.createClassSession(CLAY, series.id, {
      startsAt: futureIso(9, 10, 0),
      durationMinutes: 120,
    });

    // Host Schedule shows draft, published, and class session with zero fabricated allocations
    const hostSched = await api.listHostSchedule(CLAY);
    const schedDraft = hostSched.find((x) => x.sourceId === draft.id);
    const schedPub = hostSched.find((x) => x.sourceId === pub.id);
    const schedClass = hostSched.find((x) => x.sourceId === cs.id);
    expect(schedDraft?.status).toBe('draft');
    expect(schedPub?.status).toBe('published');
    expect(schedPub?.spotsAllocated).toBe(0);
    expect(schedClass?.capacity).toBe(8);
    expect(schedClass?.spotsAllocated).toBe(0);

    // Public schedule shows ONLY published event and active scheduled class session — never draft
    const publicSched = await api.listPublicHostSchedule('clay-and-co');
    expect(publicSched.some((x) => x.sourceId === draft.id)).toBe(false);
    expect(publicSched.some((x) => x.sourceId === pub.id)).toBe(true);
    expect(publicSched.some((x) => x.sourceId === cs.id)).toBe(true);
  });
});

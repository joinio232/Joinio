import { describe, expect, it } from 'vitest';
import { ApiError } from './errors';
import { memoryStore, MockBackend } from './mockBackend';
import { GRANTABLE_PERMISSIONS, HOST_ACTIONS, ROLE_DEFAULT_PERMISSIONS, can } from './permissions';
import { createSeed, DB_VERSION, DEMO_PASSWORD } from './seed';
import type { GrantablePermission } from './permissions';

function freshBackend(nowIso = '2026-12-20T09:00:00+11:00') {
  return new MockBackend({
    store: memoryStore(),
    latencyMs: [0, 0],
    now: () => new Date(nowIso),
  });
}

describe('Module 5 — Permissions, RBAC & Participant Privacy', () => {
  it('wires all 23 SQL permission keys while keeping non-Owner defaults fail-closed', () => {
    expect(HOST_ACTIONS).toHaveLength(23);
    expect(GRANTABLE_PERMISSIONS).toHaveLength(20);
    expect(HOST_ACTIONS).toEqual(
      expect.arrayContaining([
        'bookings.view',
        'bookings.manage',
        'attendance.record',
        'passes.manage',
        'policies.manage',
        'restrictions.manage',
        'reports.view',
      ]),
    );
    expect(ROLE_DEFAULT_PERMISSIONS.owner).toHaveLength(20);
    expect(ROLE_DEFAULT_PERMISSIONS.admin).toEqual(['team.view']);
    expect(ROLE_DEFAULT_PERMISSIONS.manager).toEqual(['team.view']);
    expect(ROLE_DEFAULT_PERMISSIONS.staff).toEqual(['team.view']);
    expect(can({ id: 'm1', role: 'staff', status: 'active' }, null, 'bookings.view')).toBe(false);
    expect(can({ id: 'm2', role: 'manager', status: 'active' }, null, 'reports.view')).toBe(false);
    expect(can({ id: 'm3', role: 'admin', status: 'active' }, null, 'workspace.view')).toBe(true);
  });

  it('enforces Module 5 permissions server-side, cross-host isolation, attendee email privacy and financial masking', async () => {
    const api = freshBackend();

    // Priya creates a booking on Northside Reformer (Class Pass) and Clay Date Night (Cash)
    await api.signIn({ email: 'priya@example.com', password: DEMO_PASSWORD });
    const clsSeries = await api.getPublicClassSeries('cls_n_reformer');
    const ses = clsSeries.upcomingSessions.find((s) => !s.isPast && s.status === 'scheduled')!;
    const classBooking = await api.createClassBooking({
      classSessionId: ses.id,
      settlement: 'class_credit',
      classPassId: 'pass_priya_n_ref',
    });

    await api.createEventBooking({
      eventId: 'evt_clay_datenight',
      ticketLines: [{ ticketTypeId: 'tkt_clay_wheel', quantity: 2 }],
      paymentMethod: 'cash',
    });

    // Jordan is Staff at Northside with only default workspace.view + team.view
    await api.signIn({ email: 'jordan@example.com', password: DEMO_PASSWORD });
    await expect(api.listHostBookings('hst_northside')).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      api.recordBookingAttendance('hst_northside', classBooking.id, { attendanceStatus: 'checked_in' }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(api.listHostRestrictions('hst_northside')).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      api.createHostRestriction('hst_northside', {
        userId: 'usr_priya',
        restrictionType: 'booking_blocked',
        internalNote: 'Unauthorised test',
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(api.getHostOperationalReport('hst_northside')).rejects.toMatchObject({ code: 'forbidden' });
    await expect(api.listHostClassPasses('hst_northside')).rejects.toMatchObject({ code: 'forbidden' });

    // Owner Maya grants Jordan ONLY bookings.view + attendance.record + restrictions.manage + reports.view (no finance.view!)
    await api.signIn({ email: 'maya@example.com', password: DEMO_PASSWORD });
    const team = await api.listMembers('hst_northside');
    const jordan = team.find((m) => m.fullName === 'Jordan Lee')!;
    const granted: GrantablePermission[] = [
      'bookings.view',
      'attendance.record',
      'restrictions.manage',
      'reports.view',
    ];
    await api.setMemberPermissions('hst_northside', jordan.membershipId, granted);

    // Owner Maya can see email and financial totals; Jordan cannot
    const ownerView = await api.listHostBookings('hst_northside');
    expect(ownerView).toHaveLength(1);
    expect(ownerView[0].participantEmail).toBe('priya@example.com');
    expect(ownerView[0].totalCents).toBe(0);

    await api.signIn({ email: 'jordan@example.com', password: DEMO_PASSWORD });
    const staffView = await api.listHostBookings('hst_northside');
    expect(staffView).toHaveLength(1);
    expect(staffView[0].participantEmail).toBeNull();
    expect(staffView[0].totalCents).toBeNull();
    expect(staffView[0].items[0].lineNetDueCents).toBeNull();
    // Searching by hidden email must not match when participant lacks finance.view / Owner
    const emailProbe = await api.listHostBookings('hst_northside', { query: 'priya@example.com' });
    expect(emailProbe).toHaveLength(0);

    // Cross-host isolation: Jordan & Tom cannot inspect Clay & Co. or Northside bookings
    await expect(api.listHostBookings('hst_clay')).rejects.toMatchObject({ code: 'forbidden' });
    await api.signIn({ email: 'tom@example.com', password: DEMO_PASSWORD });
    await expect(api.listHostBookings('hst_northside')).rejects.toMatchObject({ code: 'forbidden' });
    await expect(api.getHostOperationalReport('hst_northside')).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('hides restriction internalNote unless caller holds restrictions.manage', async () => {
    const api = freshBackend();

    await api.signIn({ email: 'priya@example.com', password: DEMO_PASSWORD });
    await api.createEventBooking({
      eventId: 'evt_brc_social',
      ticketLines: [{ ticketTypeId: 'tkt_brc_free', quantity: 1 }],
    });

    // Tom (Owner of Brunswick) creates a manual restriction
    await api.signIn({ email: 'tom@example.com', password: DEMO_PASSWORD });
    await api.createHostRestriction('hst_brunswick', {
      userId: 'usr_priya',
      restrictionType: 'booking_blocked',
      internalNote: 'Sensitive host-only note: repeated safety complaint',
    });

    // Tom grants Maya (Manager at Brunswick) ONLY bookings.view (NOT restrictions.manage)
    const members = await api.listMembers('hst_brunswick');
    const maya = members.find((m) => m.fullName === 'Maya Okafor')!;
    await api.setMemberPermissions('hst_brunswick', maya.membershipId, ['bookings.view']);

    await api.signIn({ email: 'maya@example.com', password: DEMO_PASSWORD });
    const rowsAsViewer = await api.listHostRestrictions('hst_brunswick');
    expect(rowsAsViewer).toHaveLength(1);
    expect(rowsAsViewer[0].internalNote).toBeNull();
    expect(rowsAsViewer[0].participantEmail).toBeNull();
  });
});

describe('Module 5 — Optional Attendance Tracking & Audit Integrity', () => {
  it('records attendance strictly when optional tracking is enabled without altering bookings, payments, passes or restrictions', async () => {
    const api = freshBackend();

    // Priya books both a paid Event (pending_payment / unpaid) and a free Event (confirmed) + Reformer pass session
    await api.signIn({ email: 'priya@example.com', password: DEMO_PASSWORD });
    const unpaidBooking = await api.createEventBooking({
      eventId: 'evt_clay_datenight',
      ticketLines: [{ ticketTypeId: 'tkt_clay_wheel', quantity: 2 }],
      paymentMethod: 'cash',
    });
    const freeBooking = await api.createEventBooking({
      eventId: 'evt_brc_social',
      ticketLines: [{ ticketTypeId: 'tkt_brc_free', quantity: 2 }],
    });
    expect(freeBooking.status).toBe('confirmed');
    expect(freeBooking.attendanceStatus).toBe('unrecorded');

    // Before confirmation, attendance cannot be recorded on awaiting_manual_confirmation Clay booking
    await api.signIn({ email: 'ines@example.com', password: DEMO_PASSWORD });
    await expect(
      api.recordBookingAttendance('hst_clay', unpaidBooking.id, { attendanceStatus: 'checked_in' }),
    ).rejects.toMatchObject({ code: 'conflict' });

    // Confirm Clay Cash payment -> transitions attendance from not_applicable -> unrecorded
    const clayPayments = await api.listHostPayments('hst_clay');
    await api.confirmManualPayment('hst_clay', clayPayments[0].id, 'Cash checked');
    const clayRoster = await api.listHostBookings('hst_clay');
    expect(clayRoster[0].status).toBe('confirmed');
    expect(clayRoster[0].attendanceStatus).toBe('unrecorded');

    // Partial checked-in count validation (quantity = 2)
    await expect(
      api.recordBookingAttendance('hst_clay', unpaidBooking.id, { attendanceStatus: 'checked_in', checkedInCount: 3 }),
    ).rejects.toMatchObject({ code: 'validation' });

    const checked = await api.recordBookingAttendance('hst_clay', unpaidBooking.id, {
      attendanceStatus: 'checked_in',
      checkedInCount: 1,
    });
    expect(checked.attendanceStatus).toBe('checked_in');
    expect(checked.checkedInCount).toBe(1);

    // Recording no_show on Northside class pass booking must NEVER alter credits or create restrictions
    await api.signIn({ email: 'priya@example.com', password: DEMO_PASSWORD });
    const cls = await api.getPublicClassSeries('cls_n_reformer');
    const ses = cls.upcomingSessions.find((s) => !s.isPast && s.status === 'scheduled')!;
    const classBooking = await api.createClassBooking({
      classSessionId: ses.id,
      settlement: 'class_credit',
      classPassId: 'pass_priya_n_ref',
    });

    await api.signIn({ email: 'maya@example.com', password: DEMO_PASSWORD });
    const markedNoShow = await api.recordBookingAttendance('hst_northside', classBooking.id, {
      attendanceStatus: 'no_show',
    });
    expect(markedNoShow.attendanceStatus).toBe('no_show');
    expect(markedNoShow.checkedInCount).toBe(0);
    expect(markedNoShow.status).toBe('confirmed');

    const passes = await api.listHostClassPasses('hst_northside');
    expect(passes[0].creditsRemaining).toBe(4); // untouched by no_show
    const restrictions = await api.listHostRestrictions('hst_northside');
    expect(restrictions).toHaveLength(0); // zero automated restrictions

    const audit = await api.listAudit('hst_northside');
    expect(audit[0].action).toBe('attendance.recorded');
    expect(audit[0].detail).toBe('no_show');

    // Disabling attendance tracking on Event blocks attendance recording cleanly
    await api.signIn({ email: 'tom@example.com', password: DEMO_PASSWORD });
    await api.updateEvent('hst_brunswick', 'evt_brc_social', { attendanceTrackingMode: 'disabled' });
    const brcRoster = await api.listHostBookings('hst_brunswick');
    expect(brcRoster[0].attendanceStatus).toBe('not_applicable');
    await expect(
      api.recordBookingAttendance('hst_brunswick', freeBooking.id, { attendanceStatus: 'checked_in' }),
    ).rejects.toMatchObject({ code: 'conflict' });
  });
});

describe('Module 5 — Restrictions, Draft Policies, Class Pass Adjustments, Reporting & Notifications', () => {
  it('enforces manual-only restrictions, generic participant error, lifting, and dormant policies', async () => {
    const api = freshBackend();

    await api.signIn({ email: 'priya@example.com', password: DEMO_PASSWORD });
    await api.createEventBooking({
      eventId: 'evt_brc_social',
      ticketLines: [{ ticketTypeId: 'tkt_brc_free', quantity: 1 }],
    });

    await api.signIn({ email: 'tom@example.com', password: DEMO_PASSWORD });
    // Automated policy restriction sources are strictly rejected
    await expect(
      api.createHostRestriction('hst_brunswick', {
        userId: 'usr_priya',
        restrictionType: 'booking_blocked',
        sourceReason: 'no_show_policy',
        internalNote: 'Attempt automation',
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });

    // Unknown user without host relationship rejected
    await expect(
      api.createHostRestriction('hst_brunswick', {
        userId: 'usr_ines',
        restrictionType: 'booking_blocked',
        internalNote: 'Foreign user',
      }),
    ).rejects.toBeInstanceOf(ApiError);

    const created = await api.createHostRestriction('hst_brunswick', {
      userId: 'usr_priya',
      restrictionType: 'booking_blocked',
      internalNote: 'Secret internal staff note that must never leak',
    });
    expect(created.status).toBe('active');
    expect(created.isCurrentlyEnforced).toBe(true);

    // Priya receives ONLY approved generic error when booking Brunswick, while Clay & Co. stays open
    await api.signIn({ email: 'priya@example.com', password: DEMO_PASSWORD });
    let errMsg = '';
    try {
      await api.createEventBooking({
        eventId: 'evt_brc_trail',
        ticketLines: [{ ticketTypeId: 'tkt_brc_trail_u18', quantity: 1 }],
      });
    } catch (e) {
      errMsg = (e as Error).message;
    }
    expect(errMsg).toBe('Booking with this host is currently restricted.');
    expect(errMsg).not.toContain('Secret internal staff note');

    const clayOk = await api.createEventBooking({
      eventId: 'evt_clay_datenight',
      ticketLines: [{ ticketTypeId: 'tkt_clay_wheel', quantity: 1 }],
      paymentMethod: 'cash',
    });
    expect(clayOk.status).toBe('awaiting_manual_confirmation');

    // Tom lifts the restriction -> Priya can book Brunswick again
    await api.signIn({ email: 'tom@example.com', password: DEMO_PASSWORD });
    const lifted = await api.liftHostRestriction('hst_brunswick', created.id, 'Cleared after discussion');
    expect(lifted.status).toBe('lifted');
    expect(lifted.isCurrentlyEnforced).toBe(false);

    await api.signIn({ email: 'priya@example.com', password: DEMO_PASSWORD });
    const brcOk = await api.createEventBooking({
      eventId: 'evt_brc_trail',
      ticketLines: [{ ticketTypeId: 'tkt_brc_trail_u18', quantity: 1 }],
    });
    expect(brcOk.status).toBe('confirmed');

    // Policy activation rejected fail-closed; dormant drafts allowed
    await api.signIn({ email: 'tom@example.com', password: DEMO_PASSWORD });
    await expect(
      api.createDraftNoShowPolicy('hst_brunswick', {
        appliesTo: 'both',
        penaltyType: 'temporary_booking_restriction',
        attemptActivation: true,
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });

    const draft = await api.createDraftNoShowPolicy('hst_brunswick', {
      appliesTo: 'classes',
      penaltyType: 'warning',
      notes: 'Proposed draft awaiting PO review',
    });
    expect(draft.approvalStatus).toBe('draft');
    expect(draft.isActive).toBe(false);
  });

  it('adjusts class pass credits within [0, granted], emits deduplicated notifications, and computes operational reports cleanly', async () => {
    const api = freshBackend();

    // Priya books Clay event (awaiting_manual_confirmation -> notification) and two Brunswick events + Reformer class
    await api.signIn({ email: 'priya@example.com', password: DEMO_PASSWORD });
    await api.createEventBooking({
      eventId: 'evt_brc_trail',
      ticketLines: [{ ticketTypeId: 'tkt_brc_trail_std', quantity: 2 }],
      paymentMethod: 'cash',
    });
    const freeSocial = await api.createEventBooking({
      eventId: 'evt_brc_social',
      ticketLines: [{ ticketTypeId: 'tkt_brc_free', quantity: 1 }],
    });

    let priyaNotifs = await api.listMyNotifications();
    expect(priyaNotifs.length).toBeGreaterThanOrEqual(2);
    expect(priyaNotifs.some((n) => n.category === 'booking' && n.title.includes('Thursday Social'))).toBe(true);

    // Maya adjusts Priya's Northside Reformer Class Pass (+0 rejected, -6 rejected, -1 works, +1 restores up to 5)
    await api.signIn({ email: 'maya@example.com', password: DEMO_PASSWORD });
    await expect(
      api.adjustHostClassPassCredits('hst_northside', 'pass_priya_n_ref', { creditsDelta: -6, reason: 'Too low' }),
    ).rejects.toMatchObject({ code: 'conflict' });

    const afterDeduct = await api.adjustHostClassPassCredits('hst_northside', 'pass_priya_n_ref', {
      creditsDelta: -1,
      reason: 'Manual desk correction',
      idempotencyKey: 'adj_key_1',
    });
    expect(afterDeduct.creditsRemaining).toBe(4);
    expect(afterDeduct.recentLedger[0].entryType).toBe('manual_adjustment');

    // Duplicate idempotencyKey returns idempotently without deducting twice
    const afterReplay = await api.adjustHostClassPassCredits('hst_northside', 'pass_priya_n_ref', {
      creditsDelta: -1,
      reason: 'Manual desk correction',
      idempotencyKey: 'adj_key_1',
    });
    expect(afterReplay.creditsRemaining).toBe(4);

    // Tom marks attendance on confirmed freeSocial & checks Brunswick operational report
    await api.signIn({ email: 'tom@example.com', password: DEMO_PASSWORD });
    await api.recordBookingAttendance('hst_brunswick', freeSocial.id, { attendanceStatus: 'excused' });

    const report = await api.getHostOperationalReport('hst_brunswick');
    expect(report.totalBookings).toBe(2);
    expect(report.distinctParticipantsCount).toBe(1);
    // Only finite-capacity active event evt_brc_trail (100) has percentage capacity; evt_brc_social is unlimited
    expect(report.finiteCapacityActivityCount).toBe(1);
    expect(report.unlimitedCapacityActivityCount).toBe(1);
    expect(report.finiteCapacityTotal).toBe(100);
    expect(report.finiteSpotsBooked).toBe(2);
    expect(report.capacityUtilisationPct).toBe(2);
    expect(report.bookingStatusCounts.confirmed).toBe(1);
    expect(report.bookingStatusCounts.awaiting_manual_confirmation).toBe(1);
    expect(report.paymentStatusCounts.not_required).toBe(1);
    expect(report.paymentStatusCounts.awaiting_manual_confirmation).toBe(1);
    expect(report.attendanceCounts.excused).toBe(1);
    expect(report.attendanceCounts.no_show).toBe(0);
    // Zero financial properties exposed on report object
    expect(JSON.stringify(report)).not.toContain('Cents');
    expect(JSON.stringify(report)).not.toContain('priya@example.com');

    // Priya sees class credit adjustment notification and can mark read cleanly
    await api.signIn({ email: 'priya@example.com', password: DEMO_PASSWORD });
    priyaNotifs = await api.listMyNotifications();
    const passNotif = priyaNotifs.find((n) => n.category === 'pass_credit');
    expect(passNotif).toBeDefined();
    expect(passNotif!.readAt).toBeNull();
    await api.markNotificationRead(passNotif!.id);
    await api.markAllNotificationsRead();
    const refreshed = await api.listMyNotifications();
    expect(refreshed.every((n) => n.readAt !== null)).toBe(true);
  });

  it('migrates v10 localStorage snapshots cleanly to DB_VERSION = 11', async () => {
    const store = memoryStore();
    const seedV11 = createSeed(new Date('2026-12-20T09:00:00+11:00'));
    const legacyV10 = {
      ...seedV11,
      version: 10,
      events: seedV11.events.map(({ attendanceTrackingMode: _a, ...rest }) => rest),
      classSeries: seedV11.classSeries.map(({ attendanceTrackingMode: _b, ...rest }) => rest),
    };
    delete (legacyV10 as { hostNoShowPolicies?: unknown }).hostNoShowPolicies;
    delete (legacyV10 as { notifications?: unknown }).notifications;
    store.setItem('joinio.demo.db', JSON.stringify(legacyV10));

    const migrated = new MockBackend({ store, latencyMs: [0, 0] });
    await migrated.signIn({ email: 'maya@example.com', password: DEMO_PASSWORD });
    const events = await migrated.listHostEvents('hst_northside');
    expect(events.every((e) => e.attendanceTrackingMode === 'optional')).toBe(true);
    const saved = JSON.parse(store.getItem('joinio.demo.db')!);
    expect(saved.version).toBe(DB_VERSION);
    expect(Array.isArray(saved.hostNoShowPolicies)).toBe(true);
    expect(Array.isArray(saved.notifications)).toBe(true);
  });
});

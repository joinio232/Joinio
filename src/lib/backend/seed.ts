import { addDaysDateStr, localDateTimeToUtcIso, todayDateStrInZone, weekdayOfDateStr } from '../timezone';
import type {
  AuditEntry,
  Category,
  ClassCreditLedgerEntry,
  ClassPassEligibleSeries,
  ClassPassProduct,
  ClassRecurrenceSlot,
  ClassSeries,
  ClassSession,
  Database,
  DiscountCode,
  EventPlatformFeeRule,
  EventRecord,
  EventTicketType,
  ExternalEventListing,
  Host,
  HostFollow,
  HostPaymentAccount,
  Invitation,
  Membership,
  OutboxEmail,
  ParticipantClassPass,
  Profile,
  UserRecord,
} from './types';

export const DB_VERSION = 11;
export const DEMO_PASSWORD = 'joinio-demo';

/**
 * DEMO ONLY. A non-cryptographic hash so seeded passwords are not stored as plain
 * text in localStorage. Real authentication will be handled by Supabase Auth.
 */
export function demoHash(value: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `demo$${(h >>> 0).toString(16)}`;
}

export interface DemoAccount {
  email: string;
  fullName: string;
  summary: string;
}

/** Personas shown on the sign-in screen in demo mode. */
export const DEMO_ACCOUNTS: DemoAccount[] = [
  { email: 'maya@example.com', fullName: 'Maya Okafor', summary: 'Owner of Northside Pilates, Manager at Brunswick Run Club' },
  { email: 'tom@example.com', fullName: 'Tom Reilly', summary: 'Owner of Brunswick Run Club' },
  { email: 'priya@example.com', fullName: 'Priya Natarajan', summary: 'Participant with a pending team invitation' },
  { email: 'sam@example.com', fullName: 'Sam Whitfield', summary: 'Staff member whose access is suspended' },
];

export const SEED_HOST_HANDLES = ['northside-pilates', 'brunswick-run-club', 'clay-and-co'] as const;

export const DEFAULT_CATEGORIES: Category[] = [
  { id: 'cat_pilates', slug: 'pilates-reformer', name: 'Pilates & Reformer', kindScope: 'class', sortOrder: 10, isActive: true },
  { id: 'cat_yoga', slug: 'yoga-breathwork', name: 'Yoga & Breathwork', kindScope: 'class', sortOrder: 20, isActive: true },
  { id: 'cat_running', slug: 'running-trail', name: 'Running & Trail', kindScope: 'both', sortOrder: 30, isActive: true },
  { id: 'cat_strength', slug: 'strength-conditioning', name: 'Strength & Conditioning', kindScope: 'class', sortOrder: 40, isActive: true },
  { id: 'cat_ceramics', slug: 'ceramics-craft', name: 'Ceramics & Craft', kindScope: 'both', sortOrder: 50, isActive: true },
  { id: 'cat_workshops', slug: 'workshops-talks', name: 'Workshops & Talks', kindScope: 'event', sortOrder: 60, isActive: true },
  { id: 'cat_art', slug: 'art-design', name: 'Art & Design', kindScope: 'both', sortOrder: 70, isActive: true },
  { id: 'cat_community', slug: 'community-gatherings', name: 'Community Gatherings', kindScope: 'event', sortOrder: 80, isActive: true },
  { id: 'cat_outdoors', slug: 'outdoors-nature', name: 'Outdoors & Nature', kindScope: 'both', sortOrder: 90, isActive: true },
  { id: 'cat_music', slug: 'music-performance', name: 'Music & Performance', kindScope: 'event', sortOrder: 100, isActive: true },
  { id: 'cat_general', slug: 'general', name: 'General', kindScope: 'both', sortOrder: 999, isActive: true },
];

const DAY = 86_400_000;

export function createSeed(now: Date): Database {
  const ago = (days: number, hours = 0) => new Date(now.getTime() - days * DAY - hours * 3_600_000).toISOString();
  const ahead = (days: number) => new Date(now.getTime() + days * DAY).toISOString();
  const pw = demoHash(DEMO_PASSWORD);

  const people: Array<[id: string, email: string, name: string, joinedDaysAgo: number]> = [
    ['usr_maya', 'maya@example.com', 'Maya Okafor', 130],
    ['usr_tom', 'tom@example.com', 'Tom Reilly', 210],
    ['usr_priya', 'priya@example.com', 'Priya Natarajan', 40],
    ['usr_sam', 'sam@example.com', 'Sam Whitfield', 70],
    ['usr_jordan', 'jordan@example.com', 'Jordan Lee', 95],
    ['usr_ines', 'ines@example.com', 'Inês Costa', 50],
  ];

  const users: UserRecord[] = people.map(([id, email, , d]) => ({ id, email, passwordHash: pw, createdAt: ago(d) }));
  const profiles: Profile[] = people.map(([id, , fullName, d]) => ({ userId: id, fullName, avatarUrl: null, updatedAt: ago(d) }));

  const hosts: Host[] = [
    {
      id: 'hst_northside',
      handle: 'northside-pilates',
      name: 'Northside Pilates Studio',
      hostType: 'studio',
      activityFocus: 'classes',
      color: 'lagoon',
      logoUrl: '/images/hosts/northside-logo.svg',
      coverUrl: '/images/hosts/northside.jpg',
      description:
        'Small-group reformer and mat Pilates in Northcote. Classes are capped at eight, so instructors can actually watch your form. Beginners are welcome, and every first class starts with a short set-up walkthrough.',
      city: 'Melbourne',
      suburb: 'Northcote',
      timezone: 'Australia/Melbourne',
      website: 'https://northsidepilates.example',
      instagram: 'northsidepilates',
      publicEmail: 'hello@northsidepilates.example',
      createdBy: 'usr_maya',
      createdAt: ago(120),
      updatedAt: ago(8),
    },
    {
      id: 'hst_brunswick',
      handle: 'brunswick-run-club',
      name: 'Brunswick Run Club',
      hostType: 'group',
      activityFocus: 'events',
      color: 'ember',
      logoUrl: '/images/hosts/brunswick-logo.svg',
      coverUrl: '/images/hosts/brunswick.jpg',
      description:
        'Social runs every Wednesday evening and Saturday morning from the top of Sydney Road. Two pace groups, nobody gets left behind, and coffee afterwards.',
      city: 'Melbourne',
      suburb: 'Brunswick',
      timezone: 'Australia/Melbourne',
      website: '',
      instagram: 'brunswickrunclub',
      publicEmail: '',
      createdBy: 'usr_tom',
      createdAt: ago(200),
      updatedAt: ago(30),
    },
    {
      id: 'hst_clay',
      handle: 'clay-and-co',
      name: 'Clay & Co.',
      hostType: 'business',
      activityFocus: 'both',
      color: 'saffron',
      logoUrl: '/images/hosts/clay-logo.svg',
      coverUrl: '/images/hosts/clay.jpg',
      description:
        'A shared ceramics studio in Fitzroy running six-week wheel-throwing courses, one-off date-night workshops and open studio sessions.',
      city: 'Melbourne',
      suburb: 'Fitzroy',
      timezone: 'Australia/Melbourne',
      website: 'https://clayandco.example',
      instagram: 'clayandco.fitzroy',
      publicEmail: '',
      createdBy: 'usr_ines',
      createdAt: ago(45),
      updatedAt: ago(45),
    },
  ];

  const mem = (
    id: string,
    hostId: string,
    userId: string,
    role: Membership['role'],
    status: Membership['status'],
    created: number,
    invitedBy: string | null,
    updated = created,
  ): Membership => ({ id, hostId, userId, role, status, invitedBy, createdAt: ago(created), updatedAt: ago(updated) });

  const memberships: Membership[] = [
    mem('mem_n_maya', 'hst_northside', 'usr_maya', 'owner', 'active', 120, null),
    mem('mem_n_jordan', 'hst_northside', 'usr_jordan', 'staff', 'active', 90, 'usr_maya'),
    mem('mem_n_sam', 'hst_northside', 'usr_sam', 'staff', 'suspended', 60, 'usr_maya', 6),
    mem('mem_b_tom', 'hst_brunswick', 'usr_tom', 'owner', 'active', 200, null),
    mem('mem_b_maya', 'hst_brunswick', 'usr_maya', 'manager', 'active', 30, 'usr_tom'),
    mem('mem_c_ines', 'hst_clay', 'usr_ines', 'owner', 'active', 45, null),
  ];

  const inv = (
    id: string,
    hostId: string,
    email: string,
    role: Invitation['role'],
    status: Invitation['status'],
    token: string,
    invitedBy: string,
    created: number,
    expires: string,
    responded: { at: number; by: string } | null,
  ): Invitation => ({
    id,
    hostId,
    email,
    role,
    status,
    token,
    invitedBy,
    createdAt: ago(created),
    expiresAt: expires,
    respondedAt: responded ? ago(responded.at) : null,
    respondedBy: responded?.by ?? null,
  });

  const invitations: Invitation[] = [
    inv('inv_n_jordan', 'hst_northside', 'jordan@example.com', 'staff', 'accepted', 'seed-3f9a0c71d2e84b6a', 'usr_maya', 91, ago(84), { at: 90, by: 'usr_jordan' }),
    inv('inv_n_sam', 'hst_northside', 'sam@example.com', 'staff', 'accepted', 'seed-8b21e4f0a6c93d57', 'usr_maya', 61, ago(54), { at: 60, by: 'usr_sam' }),
    inv('inv_n_alex', 'hst_northside', 'alex.b@example.com', 'manager', 'revoked', 'seed-c47d1a9e03b5f862', 'usr_maya', 20, ago(13), { at: 18, by: 'usr_maya' }),
    inv('inv_n_chris', 'hst_northside', 'chris.d@example.com', 'staff', 'pending', 'seed-5e0b8d2f71a4c639', 'usr_maya', 12, ago(5), null),
    inv('inv_n_priya', 'hst_northside', 'priya@example.com', 'staff', 'pending', 'seed-a1d64c2b9f7e0358', 'usr_maya', 2, ahead(5), null),
    inv('inv_b_maya', 'hst_brunswick', 'maya@example.com', 'manager', 'accepted', 'seed-0f7c3b5a2d9e8164', 'usr_tom', 31, ago(24), { at: 30, by: 'usr_maya' }),
  ];

  const log = (
    id: string,
    hostId: string,
    actorId: string,
    action: AuditEntry['action'],
    subject: string,
    detail: string | null,
    daysAgo: number,
    hoursAgo = 0,
  ): AuditEntry => ({ id, hostId, actorId, action, subject, detail, createdAt: ago(daysAgo, hoursAgo) });

  const audit: AuditEntry[] = [
    log('aud_1', 'hst_northside', 'usr_maya', 'host.created', 'Northside Pilates Studio', null, 120),
    log('aud_2', 'hst_northside', 'usr_maya', 'invitation.sent', 'jordan@example.com', 'staff', 91),
    log('aud_3', 'hst_northside', 'usr_jordan', 'invitation.accepted', 'Jordan Lee', 'staff', 90),
    log('aud_4', 'hst_northside', 'usr_maya', 'invitation.sent', 'sam@example.com', 'staff', 61),
    log('aud_5', 'hst_northside', 'usr_sam', 'invitation.accepted', 'Sam Whitfield', 'staff', 60),
    log('aud_6', 'hst_northside', 'usr_maya', 'invitation.sent', 'alex.b@example.com', 'manager', 20),
    log('aud_7', 'hst_northside', 'usr_maya', 'invitation.revoked', 'alex.b@example.com', null, 18),
    log('aud_8', 'hst_northside', 'usr_maya', 'invitation.sent', 'chris.d@example.com', 'staff', 12),
    log('aud_9', 'hst_northside', 'usr_maya', 'member.suspended', 'Sam Whitfield', null, 6),
    log('aud_10', 'hst_northside', 'usr_maya', 'invitation.sent', 'priya@example.com', 'staff', 2),
    log('aud_11', 'hst_brunswick', 'usr_tom', 'host.created', 'Brunswick Run Club', null, 200),
    log('aud_12', 'hst_brunswick', 'usr_tom', 'invitation.sent', 'maya@example.com', 'manager', 31),
    log('aud_13', 'hst_brunswick', 'usr_maya', 'invitation.accepted', 'Maya Okafor', 'manager', 30),
    log('aud_14', 'hst_clay', 'usr_ines', 'host.created', 'Clay & Co.', null, 45),
  ];

  const outbox: OutboxEmail[] = [
    {
      id: 'out_seed_priya',
      to: 'priya@example.com',
      subject: 'Maya Okafor invited you to join Northside Pilates Studio on Joinio',
      body:
        'Maya Okafor has invited you to join Northside Pilates Studio as Staff.\n\nSign in or create a Joinio account with this email address, then review the invitation. Nothing changes until you accept.',
      actionLabel: 'Review invitation',
      actionPath: '/invite/seed-a1d64c2b9f7e0358',
      createdAt: ago(2),
    },
  ];

  const { events, eventTicketTypes, classSeries, classRecurrenceSlots, classSessions } = seedModule2Activities(now, ago);
  const { classPassProducts, classPassEligibleSeries, participantClassPasses, classCreditLedgerEntries } = seedExistingClassPasses(ago, ahead);
  const { hostPaymentAccounts, eventPlatformFeeRules, discountCodes } = seedModule4Commerce(ago, ahead);
  const externalEventListings = seedExternalListings(now, ago);
  const hostFollows: HostFollow[] = [
    { hostId: 'hst_northside', userId: 'usr_priya', createdAt: ago(5) },
  ];

  return {
    version: DB_VERSION,
    users,
    profiles,
    hosts,
    hostFollows,
    memberships,
    invitations,
    audit,
    outbox,
    resetTokens: [],
    categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
    events,
    eventTicketTypes,
    externalEventListings,
    classSeries,
    classRecurrenceSlots,
    classSessions,
    classPassProducts,
    classPassEligibleSeries,
    participantClassPasses,
    passRefundHolds: [],
    classCreditLedgerEntries,
    hostParticipantRestrictions: [],
    hostNoShowPolicies: [],
    hostPaymentAccounts,
    eventPlatformFeeRules,
    discountCodes,
    discountRedemptions: [],
    bookings: [],
    bookingItems: [],
    payments: [],
    refunds: [],
    offlinePlatformFeeRecords: [],
    stripeWebhookEvents: [],
    notifications: [],
  };
}

function seedModule4Commerce(
  ago: (days: number, hours?: number) => string,
  ahead: (days: number) => string,
): {
  hostPaymentAccounts: HostPaymentAccount[];
  eventPlatformFeeRules: EventPlatformFeeRule[];
  discountCodes: DiscountCode[];
} {
  const updatedAt = ago(10);
  const hostPaymentAccounts: HostPaymentAccount[] = [
    {
      hostId: 'hst_clay',
      stripeAccountId: 'acct_ClayTest0001',
      stripeOnboardingStatus: 'enabled',
      chargesEnabled: true,
      payoutsEnabled: true,
      detailsSubmitted: true,
      defaultCurrency: 'AUD',
      cashEnabled: true,
      cashInstructions: 'Pay at the Fitzroy studio front desk 15 minutes before the workshop starts. Quote your booking reference.',
      payidEnabled: true,
      payidIdentifierType: 'email',
      payidIdentifier: 'pay@clayandco.example',
      payidAccountName: 'Clay & Co. Studio (Demo)',
      payidInstructions: 'Include your Joinio booking reference in the PayID description so our team can confirm receipt.',
      manualPaymentAutoExpireEnabled: false,
      manualPaymentHoldMinutes: null,
      updatedAt,
    },
    {
      hostId: 'hst_brunswick',
      stripeAccountId: null,
      stripeOnboardingStatus: 'not_connected',
      chargesEnabled: false,
      payoutsEnabled: false,
      detailsSubmitted: false,
      defaultCurrency: 'AUD',
      cashEnabled: true,
      cashInstructions: 'Bring exact cash to the CERES check-in table before 7:15 AM and share your booking reference.',
      payidEnabled: false,
      payidIdentifierType: null,
      payidIdentifier: '',
      payidAccountName: '',
      payidInstructions: '',
      manualPaymentAutoExpireEnabled: false,
      manualPaymentHoldMinutes: null,
      updatedAt,
    },
    {
      hostId: 'hst_northside',
      stripeAccountId: null,
      stripeOnboardingStatus: 'not_connected',
      chargesEnabled: false,
      payoutsEnabled: false,
      detailsSubmitted: false,
      defaultCurrency: 'AUD',
      cashEnabled: true,
      cashInstructions: 'Pay in person at the Northcote studio desk prior to your booking.',
      payidEnabled: false,
      payidIdentifierType: null,
      payidIdentifier: '',
      payidAccountName: '',
      payidInstructions: '',
      manualPaymentAutoExpireEnabled: false,
      manualPaymentHoldMinutes: null,
      updatedAt,
    },
  ];

  // Confirmed AUD Event platform fee schedule (mirrors SQL migration 0003 lines 209-215).
  // Non-AUD currencies and class / class_pass fee rules stay unseeded (fail closed).
  const eventPlatformFeeRules: EventPlatformFeeRule[] = [
    {
      id: 'fee_evt_aud_free',
      appliesTo: 'event',
      currency: 'AUD',
      feeBasis: 'per_ticket',
      minUnitPriceCents: 0,
      maxUnitPriceCents: 0,
      fixedFeeCents: 0,
      appliesToFreeBookings: false,
      zeroNetDiscountPolicy: 'waive_fee',
      effectiveFrom: '2026-01-01T00:00:00.000Z',
      effectiveTo: null,
      isActive: true,
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'fee_evt_aud_low',
      appliesTo: 'event',
      currency: 'AUD',
      feeBasis: 'per_ticket',
      minUnitPriceCents: 1,
      maxUnitPriceCents: 500,
      fixedFeeCents: 15,
      appliesToFreeBookings: false,
      zeroNetDiscountPolicy: 'pending_po_decision',
      effectiveFrom: '2026-01-01T00:00:00.000Z',
      effectiveTo: null,
      isActive: true,
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'fee_evt_aud_std',
      appliesTo: 'event',
      currency: 'AUD',
      feeBasis: 'per_ticket',
      minUnitPriceCents: 501,
      maxUnitPriceCents: null,
      fixedFeeCents: 50,
      appliesToFreeBookings: false,
      zeroNetDiscountPolicy: 'pending_po_decision',
      effectiveFrom: '2026-01-01T00:00:00.000Z',
      effectiveTo: null,
      isActive: true,
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  ];

  const discountCodes: DiscountCode[] = [
    {
      id: 'disc_clay10',
      fundingSource: 'host',
      ownerHostId: 'hst_clay',
      code: 'CLAY10',
      discountType: 'percent',
      percentBps: 1000,
      amountOffCents: null,
      currency: null,
      scopeType: 'specific_event',
      targetHostId: 'hst_clay',
      targetEventId: 'evt_clay_datenight',
      targetClassSeriesId: null,
      maxRedemptions: 50,
      redemptionsCount: 0,
      maxRedemptionsPerUser: 1,
      startsAt: ago(7),
      expiresAt: ahead(60),
      isActive: true,
      createdByUserId: 'usr_ines',
      createdAt: ago(7),
      updatedAt: ago(7),
    },
    {
      id: 'disc_joinio5',
      fundingSource: 'platform',
      ownerHostId: null,
      code: 'JOINIO5',
      discountType: 'fixed_amount',
      percentBps: null,
      amountOffCents: 500,
      currency: 'AUD',
      scopeType: 'events_only',
      targetHostId: null,
      targetEventId: null,
      targetClassSeriesId: null,
      maxRedemptions: 100,
      redemptionsCount: 0,
      maxRedemptionsPerUser: 1,
      startsAt: ago(7),
      expiresAt: ahead(60),
      isActive: true,
      createdByUserId: 'usr_maya',
      createdAt: ago(7),
      updatedAt: ago(7),
    },
  ];

  return { hostPaymentAccounts, eventPlatformFeeRules, discountCodes };
}

function seedExistingClassPasses(
  ago: (days: number, hours?: number) => string,
  ahead: (days: number) => string,
): {
  classPassProducts: ClassPassProduct[];
  classPassEligibleSeries: ClassPassEligibleSeries[];
  participantClassPasses: ParticipantClassPass[];
  classCreditLedgerEntries: ClassCreditLedgerEntry[];
} {
  const createdAt = ago(20);
  const classPassProducts: ClassPassProduct[] = [
    {
      id: 'pp_n_5pack',
      hostId: 'hst_northside',
      title: '5-Class Reformer Pack',
      description: 'Existing demo pass eligible strictly for Reformer Foundations at Northside Pilates.',
      creditsTotal: 5,
      priceCents: 14000,
      currency: 'AUD',
      validityDays: 90,
      appliesToAllSeries: false,
      isActive: true,
      createdAt,
      updatedAt: createdAt,
    },
  ];
  const classPassEligibleSeries: ClassPassEligibleSeries[] = [
    { passProductId: 'pp_n_5pack', classSeriesId: 'cls_n_reformer', hostId: 'hst_northside' },
  ];
  const purchasedAt = ago(10);
  const participantClassPasses: ParticipantClassPass[] = [
    {
      id: 'pass_priya_n_ref',
      userId: 'usr_priya',
      hostId: 'hst_northside',
      passProductId: 'pp_n_5pack',
      passTitleSnapshot: '5-Class Reformer Pack',
      creditsGranted: 5,
      creditsRemainingCached: 5,
      status: 'active',
      purchasedAt,
      activatedAt: purchasedAt,
      expiresAt: ahead(80),
      createdAt: purchasedAt,
      updatedAt: purchasedAt,
    },
  ];
  const classCreditLedgerEntries: ClassCreditLedgerEntry[] = [
    {
      id: 'led_seed_priya_grant',
      classPassId: 'pass_priya_n_ref',
      hostId: 'hst_northside',
      userId: 'usr_priya',
      entryType: 'grant_purchase',
      creditsDelta: 5,
      balanceAfter: 5,
      bookingItemId: null,
      actorUserId: 'usr_priya',
      idempotencyKey: 'seed_grant_pass_priya_n_ref',
      reason: 'Seeded existing class pass (demo fixture)',
      createdAt: purchasedAt,
    },
  ];
  return { classPassProducts, classPassEligibleSeries, participantClassPasses, classCreditLedgerEntries };
}

function seedExternalListings(now: Date, ago: (days: number, hours?: number) => string): ExternalEventListing[] {
  const createdAt = ago(7);
  const melbToday = todayDateStrInZone('Australia/Melbourne', now);
  const sydToday = todayDateStrInZone('Australia/Sydney', now);
  const at = (baseDate: string, daysAhead: number, start: string, end: string, tz: string) => {
    const d = addDaysDateStr(baseDate, daysAhead);
    return {
      startsAt: localDateTimeToUtcIso(d, start, tz),
      endsAt: localDateTimeToUtcIso(d, end, tz),
    };
  };

  return [
    {
      id: 'ext_melb_makers',
      categoryId: 'cat_community',
      title: 'Fitzroy Sunday Makers Market',
      description:
        'Independent community craft, print and ceramic stalls along Rose Street. Entry is free; stallholder applications and RSVPs are managed directly on the market organiser site.',
      organizerName: 'Rose St Community Collective',
      externalUrl: 'https://example.org/fitzroy-makers-market',
      coverUrl: '/images/activities/makers-market.jpg',
      ...at(melbToday, 4, '10:00', '16:00', 'Australia/Melbourne'),
      timezone: 'Australia/Melbourne',
      city: 'Melbourne',
      suburb: 'Fitzroy',
      venueName: '60 Rose St Courtyard',
      isFree: true,
      priceSummary: 'Free entry',
      moderationStatus: 'approved',
      createdAt,
      updatedAt: createdAt,
    },
    {
      id: 'ext_syd_acoustic',
      categoryId: 'cat_music',
      title: 'Newtown Courtyard Acoustic Night',
      description:
        'A community showcase featuring three local acoustic artists. Tickets and seating reservations are handled externally through the venue box office.',
      organizerName: 'Inner West Music Co-op',
      externalUrl: 'https://example.org/newtown-acoustic-night',
      coverUrl: '/images/activities/acoustic-night.jpg',
      ...at(sydToday, 7, '19:30', '22:00', 'Australia/Sydney'),
      timezone: 'Australia/Sydney',
      city: 'Sydney',
      suburb: 'Newtown',
      venueName: 'Camperdown Park Pavilion',
      isFree: false,
      priceSummary: 'From $18 (external)',
      moderationStatus: 'approved',
      createdAt,
      updatedAt: createdAt,
    },
    {
      id: 'ext_pending_demo',
      categoryId: 'cat_workshops',
      title: 'Unreviewed Community Swap (Pending)',
      description: 'Submitted community listing awaiting moderator review; must never appear in public discovery.',
      organizerName: 'Local Swap Crew',
      externalUrl: 'https://example.org/pending-community-swap',
      coverUrl: null,
      ...at(melbToday, 9, '11:00', '13:00', 'Australia/Melbourne'),
      timezone: 'Australia/Melbourne',
      city: 'Melbourne',
      suburb: 'Carlton',
      venueName: 'Carlton Hall',
      isFree: true,
      priceSummary: 'Free',
      moderationStatus: 'pending_review',
      createdAt,
      updatedAt: createdAt,
    },
  ];
}

function seedModule2Activities(now: Date, ago: (days: number, hours?: number) => string) {
  const tz = 'Australia/Melbourne';
  const todayMelb = todayDateStrInZone(tz, now);
  const createdAt = ago(14);

  const eventAt = (daysFromToday: number, startTime: string, endTime: string) => {
    const d = addDaysDateStr(todayMelb, daysFromToday);
    return {
      startsAt: localDateTimeToUtcIso(d, startTime, tz),
      endsAt: localDateTimeToUtcIso(d, endTime, tz),
    };
  };

  const ev1Times = eventAt(3, '18:30', '19:30');
  const ev2Times = eventAt(6, '07:30', '09:30');
  const ev3Times = eventAt(14, '19:00', '20:30');
  const ev4Times = eventAt(5, '19:00', '21:00');
  const ev5Times = eventAt(10, '18:00', '20:00');
  const ev6Times = eventAt(-4, '18:00', '19:30');

  const events: EventRecord[] = [
    {
      id: 'evt_brc_social',
      hostId: 'hst_brunswick',
      categoryId: 'cat_running',
      title: 'Thursday Social 5K & Coffee',
      description: 'Easy-paced community 5K loop along Upfield bike path with two pace leaders and post-run espresso.',
      coverUrl: '/images/hosts/brunswick.jpg',
      ...ev1Times,
      timezone: tz,
      city: 'Melbourne',
      suburb: 'Brunswick',
      venueName: 'Brunswick Baths Forecourt',
      streetAddress: '14 Dawson St',
      organizerName: 'Tom Reilly',
      overallCapacity: null,
      totalAllocated: 0,
      status: 'published',
      attendanceTrackingMode: 'optional',
      cancellationReason: null,
      cancelledAt: null,
      createdBy: 'usr_tom',
      createdAt,
      updatedAt: createdAt,
    },
    {
      id: 'evt_brc_trail',
      hostId: 'hst_brunswick',
      categoryId: 'cat_outdoors',
      title: 'Merri Creek 10K Community Trail Day',
      description: 'Marked 10K community run departing CERES with checkpoint hydration and recovery stretches.',
      coverUrl: '/images/activities/merri-creek-trail.jpg',
      ...ev2Times,
      timezone: tz,
      city: 'Melbourne',
      suburb: 'Brunswick East',
      venueName: 'CERES Environment Park',
      streetAddress: 'Stewart St & Roberts St',
      organizerName: 'Tom Reilly',
      overallCapacity: 100,
      totalAllocated: 0,
      status: 'published',
      attendanceTrackingMode: 'optional',
      acceptsStripe: false,
      acceptsManualPayment: true,
      cancellationReason: null,
      cancelledAt: null,
      createdBy: 'usr_tom',
      createdAt,
      updatedAt: createdAt,
    },
    {
      id: 'evt_brc_draft',
      hostId: 'hst_brunswick',
      categoryId: 'cat_community',
      title: 'Winter Footwear Clinic (Draft)',
      description: 'Draft planning session for seasonal trail shoe testing night.',
      coverUrl: null,
      ...ev3Times,
      timezone: tz,
      city: 'Melbourne',
      suburb: 'Brunswick',
      venueName: '',
      streetAddress: '',
      organizerName: 'Tom Reilly',
      overallCapacity: 40,
      totalAllocated: 0,
      status: 'draft',
      attendanceTrackingMode: 'optional',
      cancellationReason: null,
      cancelledAt: null,
      createdBy: 'usr_tom',
      createdAt: ago(2),
      updatedAt: ago(2),
    },
    {
      id: 'evt_brc_past_cancelled',
      hostId: 'hst_brunswick',
      categoryId: 'cat_running',
      title: 'Merri Creek Dusk Warm-Up',
      description: 'Evening track drill session.',
      coverUrl: '/images/hosts/brunswick.jpg',
      ...ev6Times,
      timezone: tz,
      city: 'Melbourne',
      suburb: 'Brunswick',
      venueName: 'Gilpin Park Track',
      streetAddress: 'Pearson St',
      organizerName: 'Tom Reilly',
      overallCapacity: 50,
      totalAllocated: 0,
      status: 'cancelled',
      attendanceTrackingMode: 'optional',
      cancellationReason: 'Track lighting maintenance',
      cancelledAt: ago(5),
      createdBy: 'usr_tom',
      createdAt,
      updatedAt: ago(5),
    },
    {
      id: 'evt_clay_datenight',
      hostId: 'hst_clay',
      categoryId: 'cat_ceramics',
      title: 'Friday Night Wheel & Clay Workshop',
      description: 'Relaxed beginner wheel-throwing evening. All stoneware clay, glazing and kiln firing included.',
      coverUrl: '/images/hosts/clay.jpg',
      ...ev4Times,
      timezone: tz,
      city: 'Melbourne',
      suburb: 'Fitzroy',
      venueName: 'Clay & Co. Wheel Room',
      streetAddress: '88 Gertrude St',
      organizerName: 'Inês Costa',
      overallCapacity: 12,
      totalAllocated: 0,
      status: 'published',
      attendanceTrackingMode: 'optional',
      acceptsStripe: true,
      acceptsManualPayment: true,
      cancellationReason: null,
      cancelledAt: null,
      createdBy: 'usr_ines',
      createdAt,
      updatedAt: createdAt,
    },
    {
      id: 'evt_clay_draft',
      hostId: 'hst_clay',
      categoryId: 'cat_art',
      title: 'Autumn Members Exhibition Preview',
      description: 'Draft outline for student ceramics showcase.',
      coverUrl: '/images/hosts/clay.jpg',
      ...ev5Times,
      timezone: tz,
      city: 'Melbourne',
      suburb: 'Fitzroy',
      venueName: 'Main Gallery Room',
      streetAddress: '88 Gertrude St',
      organizerName: 'Inês Costa',
      overallCapacity: 60,
      totalAllocated: 0,
      status: 'draft',
      attendanceTrackingMode: 'optional',
      cancellationReason: null,
      cancelledAt: null,
      createdBy: 'usr_ines',
      createdAt: ago(1),
      updatedAt: ago(1),
    },
  ];

  const ticket = (
    id: string,
    eventId: string,
    name: string,
    description: string,
    sortOrder: number,
    priceCents: number,
    capacity: number | null,
  ): EventTicketType => ({
    id,
    eventId,
    name,
    description,
    sortOrder,
    priceCents,
    currency: 'AUD',
    earlyBirdPriceCents: null,
    earlyBirdStartsAt: null,
    earlyBirdEndsAt: null,
    earlyBirdMaxQuantity: null,
    capacity,
    quantityAllocated: 0,
    minPerOrder: 1,
    maxPerOrder: 4,
    salesStartAt: null,
    salesEndAt: null,
    isActive: true,
    createdAt,
    updatedAt: createdAt,
  });

  const eventTicketTypes: EventTicketType[] = [
    ticket('tkt_brc_free', 'evt_brc_social', 'Community Entry', 'Free registration for headcount', 0, 0, null),
    ticket('tkt_brc_trail_std', 'evt_brc_trail', 'General Runner', 'Standard 10K community bib', 0, 1500, 80),
    ticket('tkt_brc_trail_u18', 'evt_brc_trail', 'Junior / Concession', 'Complimentary community spot', 1, 0, 20),
    ticket('tkt_brc_cancel', 'evt_brc_past_cancelled', 'General', 'Standard entry', 0, 0, 50),
    ticket('tkt_clay_wheel', 'evt_clay_datenight', 'Wheel Station Pass', 'Includes clay & firing of two pieces', 0, 6500, 12),
  ];

  const classSeries: ClassSeries[] = [
    {
      id: 'cls_n_reformer',
      hostId: 'hst_northside',
      categoryId: 'cat_pilates',
      title: 'Reformer Foundations',
      description: 'Focused beginner-friendly reformer movement with cueing for posture, breath and controlled load.',
      coverUrl: '/images/activities/reformer-pilates.jpg',
      timezone: tz,
      defaultDurationMinutes: 50,
      defaultCapacity: 8,
      defaultLocation: 'Reformer room',
      defaultLeader: 'Maya Okafor',
      city: 'Melbourne',
      suburb: 'Northcote',
      isRecurring: true,
      recurrenceFrequency: 'weekly',
      recurrenceInterval: 1,
      seriesStartsOn: addDaysDateStr(todayMelb, -7),
      seriesEndsOn: null,
      dropInPriceCents: 3200,
      currency: 'AUD',
      acceptsClassPass: true,
      creditsRequired: 1,
      acceptsStripe: false,
      acceptsManualPayment: true,
      lateCancelCutoffMinutes: 720,
      lateCancelForfeitsCredit: true,
      cancellationPolicySummary:
        'Cancel at least 12 hours before class. Late cancellations forfeit 1 class credit; timely cancellations require host review before any credit return or refund.',
      status: 'active',
      attendanceTrackingMode: 'optional',
      createdBy: 'usr_maya',
      createdAt,
      updatedAt: createdAt,
    },
    {
      id: 'cls_n_mat',
      hostId: 'hst_northside',
      categoryId: 'cat_pilates',
      title: 'Mat Pilates',
      description: 'Classical floor-work class building deep core stability and hip mobility.',
      coverUrl: '/images/hosts/northside.jpg',
      timezone: tz,
      defaultDurationMinutes: 45,
      defaultCapacity: 12,
      defaultLocation: 'Mat studio',
      defaultLeader: 'Jordan Lee',
      city: 'Melbourne',
      suburb: 'Northcote',
      isRecurring: true,
      recurrenceFrequency: 'weekly',
      recurrenceInterval: 1,
      seriesStartsOn: addDaysDateStr(todayMelb, -7),
      seriesEndsOn: null,
      dropInPriceCents: 2400,
      currency: 'AUD',
      acceptsClassPass: false,
      creditsRequired: null,
      acceptsStripe: false,
      acceptsManualPayment: true,
      lateCancelCutoffMinutes: null,
      lateCancelForfeitsCredit: false,
      cancellationPolicySummary: '',
      status: 'active',
      attendanceTrackingMode: 'optional',
      createdBy: 'usr_maya',
      createdAt,
      updatedAt: createdAt,
    },
    {
      id: 'cls_n_paused',
      hostId: 'hst_northside',
      categoryId: 'cat_yoga',
      title: 'Sunday Breathwork & Mobility',
      description: 'Paused seasonal restorative mobility offering.',
      coverUrl: '/images/hosts/northside.jpg',
      timezone: tz,
      defaultDurationMinutes: 60,
      defaultCapacity: 10,
      defaultLocation: 'Mat studio',
      defaultLeader: 'Maya Okafor',
      city: 'Melbourne',
      suburb: 'Northcote',
      isRecurring: true,
      recurrenceFrequency: 'weekly',
      recurrenceInterval: 1,
      seriesStartsOn: addDaysDateStr(todayMelb, -14),
      seriesEndsOn: null,
      dropInPriceCents: 2200,
      currency: 'AUD',
      acceptsClassPass: false,
      creditsRequired: null,
      acceptsStripe: false,
      acceptsManualPayment: true,
      lateCancelCutoffMinutes: null,
      lateCancelForfeitsCredit: false,
      cancellationPolicySummary: '',
      status: 'paused',
      attendanceTrackingMode: 'optional',
      createdBy: 'usr_maya',
      createdAt,
      updatedAt: ago(3),
    },
    {
      id: 'cls_c_wheel',
      hostId: 'hst_clay',
      categoryId: 'cat_ceramics',
      title: 'Wheel Throwing: Weekly Studio',
      description: 'Ongoing weekly wheel practice for centering, pulling cylinders and trimming.',
      coverUrl: '/images/activities/pottery-studio.jpg',
      timezone: tz,
      defaultDurationMinutes: 150,
      defaultCapacity: 8,
      defaultLocation: 'Wheel room',
      defaultLeader: 'Inês Costa',
      city: 'Melbourne',
      suburb: 'Fitzroy',
      isRecurring: true,
      recurrenceFrequency: 'weekly',
      recurrenceInterval: 1,
      seriesStartsOn: addDaysDateStr(todayMelb, -7),
      seriesEndsOn: null,
      dropInPriceCents: 5500,
      currency: 'AUD',
      acceptsClassPass: false,
      creditsRequired: null,
      acceptsStripe: true,
      acceptsManualPayment: true,
      lateCancelCutoffMinutes: null,
      lateCancelForfeitsCredit: false,
      cancellationPolicySummary: '',
      status: 'active',
      attendanceTrackingMode: 'optional',
      createdBy: 'usr_ines',
      createdAt,
      updatedAt: createdAt,
    },
  ];

  const classRecurrenceSlots: ClassRecurrenceSlot[] = [
    { id: 'slt_n_ref_1', classSeriesId: 'cls_n_reformer', dayOfWeek: 1, localStartTime: '06:30', durationMinutesOverride: null, locationOverride: null, leaderOverride: null, isActive: true, createdAt, updatedAt: createdAt },
    { id: 'slt_n_ref_3', classSeriesId: 'cls_n_reformer', dayOfWeek: 3, localStartTime: '06:30', durationMinutesOverride: null, locationOverride: null, leaderOverride: null, isActive: true, createdAt, updatedAt: createdAt },
    { id: 'slt_n_ref_5', classSeriesId: 'cls_n_reformer', dayOfWeek: 5, localStartTime: '06:30', durationMinutesOverride: null, locationOverride: null, leaderOverride: null, isActive: true, createdAt, updatedAt: createdAt },
    { id: 'slt_n_mat_2', classSeriesId: 'cls_n_mat', dayOfWeek: 2, localStartTime: '18:00', durationMinutesOverride: null, locationOverride: null, leaderOverride: null, isActive: true, createdAt, updatedAt: createdAt },
    { id: 'slt_n_mat_4', classSeriesId: 'cls_n_mat', dayOfWeek: 4, localStartTime: '18:00', durationMinutesOverride: null, locationOverride: null, leaderOverride: null, isActive: true, createdAt, updatedAt: createdAt },
    { id: 'slt_n_mat_6', classSeriesId: 'cls_n_mat', dayOfWeek: 6, localStartTime: '09:00', durationMinutesOverride: 60, locationOverride: null, leaderOverride: 'Maya Okafor', isActive: true, createdAt, updatedAt: createdAt },
    { id: 'slt_n_pas_0', classSeriesId: 'cls_n_paused', dayOfWeek: 0, localStartTime: '10:00', durationMinutesOverride: null, locationOverride: null, leaderOverride: null, isActive: true, createdAt, updatedAt: createdAt },
    { id: 'slt_c_whl_3', classSeriesId: 'cls_c_wheel', dayOfWeek: 3, localStartTime: '18:30', durationMinutesOverride: null, locationOverride: null, leaderOverride: null, isActive: true, createdAt, updatedAt: createdAt },
    { id: 'slt_c_whl_0', classSeriesId: 'cls_c_wheel', dayOfWeek: 0, localStartTime: '10:00', durationMinutesOverride: 180, locationOverride: 'Main studio', leaderOverride: null, isActive: true, createdAt, updatedAt: createdAt },
  ];

  // Generate 21 days (-2 to +18) for active series cleanly in Host's IANA timezone, with zero fake allocations.
  const seriesMap = new Map(classSeries.map((s) => [s.id, s]));
  const classSessions: ClassSession[] = [];
  let cancelledOneFuture = false;

  for (let offset = -2; offset < 19; offset++) {
    const dStr = addDaysDateStr(todayMelb, offset);
    const dow = weekdayOfDateStr(dStr);
    for (const slot of classRecurrenceSlots) {
      const series = seriesMap.get(slot.classSeriesId);
      if (!series || series.status !== 'active' || !slot.isActive || slot.dayOfWeek !== dow) continue;
      const startsAt = localDateTimeToUtcIso(dStr, slot.localStartTime, series.timezone);
      const dur = slot.durationMinutesOverride ?? series.defaultDurationMinutes;
      const endsAt = new Date(Date.parse(startsAt) + dur * 60_000).toISOString();
      const shouldCancel = !cancelledOneFuture && series.id === 'cls_n_mat' && Date.parse(startsAt) > now.getTime();
      if (shouldCancel) cancelledOneFuture = true;

      classSessions.push({
        id: `ses_${slot.id}_${dStr.replace(/-/g, '')}`,
        classSeriesId: series.id,
        hostId: series.hostId,
        recurrenceSlotId: slot.id,
        startsAt,
        durationMinutes: dur,
        endsAt,
        capacityOverride: null,
        effectiveCapacity: series.defaultCapacity,
        spotsAllocated: 0,
        locationOverride: slot.locationOverride,
        leaderOverride: slot.leaderOverride,
        dropInPriceOverrideCents: null,
        status: shouldCancel ? 'cancelled' : 'scheduled',
        cancellationReason: shouldCancel ? 'Coach away — studio maintenance' : null,
        cancelledAt: shouldCancel ? ago(1) : null,
        createdBy: series.createdBy,
        createdAt,
        updatedAt: createdAt,
      });
    }
  }

  return { events, eventTicketTypes, classSeries, classRecurrenceSlots, classSessions };
}

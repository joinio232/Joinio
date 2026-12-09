import type { Activity, AuditEntry, Database, Host, Invitation, Membership, OutboxEmail, Profile, UserRecord } from './types';

export const DB_VERSION = 4;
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

  return { version: DB_VERSION, users, profiles, hosts, memberships, invitations, audit, outbox, resetTokens: [], activities: seedActivities(now) };
}

// ─── Demo timetable ──────────────────────────────────────────────────────────

type Template = {
  hostId: string;
  owner: string;
  kind: Activity['kind'];
  title: string;
  /** 0 = Sunday … 6 = Saturday */
  days: number[];
  time: [hour: number, minute: number];
  durationMinutes: number;
  capacity: number | null;
  location: string;
  leader: string;
};

const TEMPLATES: Template[] = [
  { hostId: 'hst_northside', owner: 'usr_maya', kind: 'class', title: 'Reformer Foundations', days: [1, 3, 5], time: [6, 30], durationMinutes: 50, capacity: 8, location: 'Reformer room', leader: 'Maya Okafor' },
  { hostId: 'hst_northside', owner: 'usr_maya', kind: 'class', title: 'Mat Pilates', days: [2, 4], time: [18, 0], durationMinutes: 45, capacity: 12, location: 'Mat studio', leader: 'Jordan Lee' },
  { hostId: 'hst_northside', owner: 'usr_maya', kind: 'class', title: 'Reformer Flow', days: [1, 3], time: [18, 30], durationMinutes: 50, capacity: 8, location: 'Reformer room', leader: 'Jordan Lee' },
  { hostId: 'hst_northside', owner: 'usr_maya', kind: 'class', title: 'Saturday Stretch & Strength', days: [6], time: [9, 0], durationMinutes: 60, capacity: 12, location: 'Mat studio', leader: 'Maya Okafor' },
  { hostId: 'hst_brunswick', owner: 'usr_tom', kind: 'event', title: 'Tuesday Tempo', days: [2], time: [18, 15], durationMinutes: 60, capacity: null, location: 'Gilpin Park, Brunswick', leader: 'Tom Reilly' },
  { hostId: 'hst_brunswick', owner: 'usr_tom', kind: 'event', title: 'Thursday Social 5K', days: [4], time: [18, 30], durationMinutes: 45, capacity: null, location: 'Brunswick Baths', leader: 'Maya Okafor' },
  { hostId: 'hst_brunswick', owner: 'usr_tom', kind: 'event', title: 'Saturday Long Run', days: [6], time: [7, 0], durationMinutes: 90, capacity: null, location: 'Merri Creek Trail, meet at CERES', leader: 'Tom Reilly' },
  { hostId: 'hst_clay', owner: 'usr_ines', kind: 'class', title: 'Wheel Throwing: Six-Week Course', days: [3], time: [18, 30], durationMinutes: 150, capacity: 8, location: 'Wheel room', leader: 'Inês Costa' },
  { hostId: 'hst_clay', owner: 'usr_ines', kind: 'class', title: 'Hand-Building Basics', days: [2], time: [18, 30], durationMinutes: 120, capacity: 10, location: 'Main studio', leader: 'Inês Costa' },
  { hostId: 'hst_clay', owner: 'usr_ines', kind: 'event', title: 'Date-Night Wheel Workshop', days: [5], time: [19, 0], durationMinutes: 120, capacity: 10, location: 'Wheel room', leader: 'Inês Costa' },
  { hostId: 'hst_clay', owner: 'usr_ines', kind: 'class', title: 'Open Studio', days: [0], time: [10, 0], durationMinutes: 180, capacity: 12, location: 'Main studio', leader: 'Inês Costa' },
];

/** Three weeks of sessions from the start of `now`'s day, in local time. */
function seedActivities(now: Date): Activity[] {
  const activities: Activity[] = [];
  const createdAt = new Date(now.getTime() - 14 * DAY).toISOString();
  let cancelledOne = false;
  for (let d = 0; d < 21; d++) {
    const day = new Date(now);
    day.setHours(0, 0, 0, 0);
    day.setDate(day.getDate() + d);
    TEMPLATES.forEach((t, ti) => {
      if (!t.days.includes(day.getDay())) return;
      const start = new Date(day);
      start.setHours(t.time[0], t.time[1], 0, 0);
      // Deterministic, varied demo numbers: some sessions full, some nearly.
      const spotsTaken =
        t.capacity === null ? 9 + ((ti * 7 + d * 5) % 23) : (ti + d) % 6 === 0 ? t.capacity : (ti * 5 + d * 3 + 2) % t.capacity;
      const cancel = !cancelledOne && t.title === 'Thursday Social 5K' && start > now;
      if (cancel) cancelledOne = true;
      activities.push({
        id: `act_${ti}_${d}`,
        hostId: t.hostId,
        kind: t.kind,
        title: t.title,
        startsAt: start.toISOString(),
        durationMinutes: t.durationMinutes,
        capacity: t.capacity,
        spotsTaken,
        location: t.location,
        leader: t.leader,
        status: cancel ? 'cancelled' : 'scheduled',
        createdBy: t.owner,
        createdAt,
      });
    });
  }
  return activities;
}

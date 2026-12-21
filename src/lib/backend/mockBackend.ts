/**
 * Mock backend for Joinio Module 1.
 *
 * This class plays the role of the server. The UI never touches stored records
 * directly: every call goes through a method here that checks the session and the
 * permission for the specific host action (default deny), mirroring how Supabase
 * RLS policies + RPCs will behave. Swap this for a Supabase-backed implementation
 * with the same method signatures when the database is introduced.
 */
import { ApiError, FieldErrors } from './errors';
import {
  can,
  configuredPermissions,
  grantedPermissions,
  isGrantablePermission,
  overridesFor,
  permissionsFor,
  type GrantablePermission,
  type HostAction,
} from './permissions';
import { createSeed, DB_VERSION, DEFAULT_CATEGORIES, demoHash } from './seed';
import {
  ACTIVITY_FOCUS,
  ACTIVITY_KINDS,
  HOST_COLORS,
  HOST_TYPES,
  INVITABLE_ROLES,
  RECURRENCE_FREQUENCIES,
  type ActivityKind,
  type ActivityView,
  type AuditAction,
  type AuditView,
  type Category,
  type CategoryScope,
  type ClassRecurrenceSlot,
  type ClassSeries,
  type ClassSeriesStatus,
  type ClassSeriesView,
  type ClassSession,
  type Database,
  type EventRecord,
  type EventTicketType,
  type EventView,
  type GenerateSessionsResult,
  type Host,
  type HostColor,
  type HostSummary,
  type HostType,
  type ID,
  type InvitableRole,
  type Invitation,
  type InvitationReview,
  type InvitationStatus,
  type InvitationView,
  type Membership,
  type MyHost,
  type MyInvitation,
  type OutboxEmail,
  type PublicHostView,
  type PublicScheduleItemView,
  type RecurrenceFrequency,
  type ScheduleItemView,
  type SessionUser,
  type TeamMember,
  type UserRecord,
  type Workspace,
} from './types';
import { ROLE_LABELS } from '../labels';
import {
  addDaysDateStr,
  diffDaysDateStr,
  formatMoneyCents,
  isValidDateStr,
  isValidTimeStr,
  isValidTimeZone,
  localDateTimeToUtcIso,
  weekdayOfDateStr,
} from '../timezone';
import {
  PASSWORD_MIN,
  isValidEmail,
  normaliseEmail,
  normaliseInstagram,
  normaliseUrl,
  validateHandle,
} from '../validation';

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function memoryStore(): KeyValueStore {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

export interface MockBackendOptions {
  store: KeyValueStore;
  /** Simulated network latency range in ms. Use [0, 0] in tests. */
  latencyMs?: readonly [number, number];
  now?: () => Date;
}

export interface SignUpInput { fullName: string; email: string; password: string }
export interface SignInInput { email: string; password: string }
export interface CreateHostInput {
  name: string;
  handle: string;
  hostType: HostType;
  activityFocus: import('./types').ActivityFocus;
  city?: string;
  suburb?: string;
  timezone?: string;
}
export interface HostProfilePatch {
  name?: string;
  handle?: string;
  description?: string;
  city?: string;
  suburb?: string;
  website?: string;
  instagram?: string;
  publicEmail?: string;
  logoUrl?: string | null;
  coverUrl?: string | null;
}
export interface ScheduleInput {
  kind: ActivityKind;
  title: string;
  /** Local date, YYYY-MM-DD */
  date: string;
  /** Local time, HH:MM */
  time: string;
  durationMinutes: number;
  capacity: number | null;
  location: string;
  leader: string;
  imageUrl?: string | null;
}
export const SCHEDULE_LIMITS = { titleMin: 2, titleMax: 80, durationMin: 15, durationMax: 600, capacityMax: 1000, textMax: 80, daysAhead: 365 };

export const EVENT_LIMITS = {
  titleMin: 2,
  titleMax: 120,
  descriptionMax: 4000,
  placeMax: 60,
  venueMax: 120,
  addressMax: 160,
  organizerMax: 80,
  ticketNameMin: 1,
  ticketNameMax: 80,
  ticketDescMax: 500,
  policySummaryMax: 500,
} as const;

export interface HostSettingsPatch {
  hostType?: HostType;
  activityFocus?: import('./types').ActivityFocus;
  color?: HostColor;
  timezone?: string;
}

export interface CreateEventInput {
  categoryId: ID;
  title: string;
  description?: string;
  coverUrl?: string | null;
  startsAt: string;
  endsAt: string;
  timezone?: string;
  city?: string;
  suburb?: string;
  venueName?: string;
  streetAddress?: string;
  organizerName?: string;
  overallCapacity?: number | null;
}

export type UpdateEventInput = Partial<CreateEventInput>;

export interface UpsertTicketTypeInput {
  id?: ID;
  name: string;
  description?: string;
  sortOrder?: number;
  /** Integer minor units (cents). 0 = free. */
  priceCents: number;
  currency?: string | null;
  capacity?: number | null;
  minPerOrder?: number;
  maxPerOrder?: number | null;
  salesStartAt?: string | null;
  salesEndAt?: string | null;
  isActive?: boolean;
}

export interface CreateClassSeriesInput {
  categoryId: ID;
  title: string;
  description?: string;
  coverUrl?: string | null;
  timezone?: string;
  defaultDurationMinutes: number;
  defaultCapacity?: number | null;
  defaultLocation?: string;
  defaultLeader?: string;
  city?: string;
  suburb?: string;
  isRecurring: boolean;
  recurrenceFrequency?: RecurrenceFrequency | null;
  recurrenceInterval?: number | null;
  seriesStartsOn?: string | null;
  seriesEndsOn?: string | null;
  dropInPriceCents?: number;
  currency?: string | null;
  cancellationPolicySummary?: string;
}

export type UpdateClassSeriesInput = Partial<CreateClassSeriesInput>;

export interface RecurrenceSlotInput {
  dayOfWeek: number;
  localStartTime: string;
  durationMinutesOverride?: number | null;
  locationOverride?: string | null;
  leaderOverride?: string | null;
}

export interface CreateClassSessionInput {
  startsAt: string;
  durationMinutes?: number;
  capacityOverride?: number | null;
  locationOverride?: string | null;
  leaderOverride?: string | null;
  dropInPriceOverrideCents?: number | null;
}

export type UpdateClassSessionInput = Partial<CreateClassSessionInput>;

const DB_KEY = 'joinio.demo.db';
const SESSION_KEY = 'joinio.demo.session';
const DAY = 86_400_000;
const RESET_TTL_MS = 60 * 60 * 1000;

/** ASSUMPTION pending confirmation: the brief says "expiry if used" without a duration. */
export const INVITATION_TTL_DAYS = 7;

export const LIMITS = {
  nameMin: 2,
  nameMax: 80,
  description: 600,
  place: 60,
  imageChars: 500_000,
} as const;

const INVITE_STATUS_MESSAGES: Record<Exclude<InvitationStatus, 'pending'>, string> = {
  accepted: 'This invitation has already been accepted.',
  declined: 'This invitation was declined.',
  revoked: 'This invitation was withdrawn by the host.',
  expired: 'This invitation has expired. Ask the host to send a new one.',
};

function uid(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

function secureToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '•••';
  return `${local[0]}•••@${domain}`;
}

export class MockBackend {
  private db: Database;
  /** The last database state that was actually written to storage. */
  private persisted: string;
  private sessionUserId: ID | null;
  private readonly store: KeyValueStore;
  private readonly latency: readonly [number, number];
  private readonly clock: () => Date;

  constructor(options: MockBackendOptions) {
    this.store = options.store;
    this.latency = options.latencyMs ?? [0, 0];
    this.clock = options.now ?? (() => new Date());
    this.db = this.load();
    this.persisted = JSON.stringify(this.db);
    const stored = this.store.getItem(SESSION_KEY);
    this.sessionUserId = stored && this.db.users.some((u) => u.id === stored) ? stored : null;
  }

  // ─── Infrastructure ────────────────────────────────────────────────────────

  private load(): Database {
    const raw = this.store.getItem(DB_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Partial<Database> & { version?: number };
        if (parsed.version === DB_VERSION) return parsed as Database;
        // Migrate v4 / v5 / v6 localStorage data to v7 normalized schema without discarding accounts or hosts.
        if (parsed.version === 4 || parsed.version === 5 || parsed.version === 6) {
          const seeded = createSeed(this.clock());
          const migrated: Database = {
            version: DB_VERSION,
            users: parsed.users ?? seeded.users,
            profiles: parsed.profiles ?? seeded.profiles,
            hosts: (parsed.hosts ?? seeded.hosts).map((h) => ({
              ...h,
              timezone: h.timezone || 'Australia/Melbourne',
            })),
            memberships: parsed.memberships ?? seeded.memberships,
            invitations: parsed.invitations ?? seeded.invitations,
            audit: parsed.audit ?? seeded.audit,
            outbox: parsed.outbox ?? seeded.outbox,
            resetTokens: parsed.resetTokens ?? [],
            categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
            events: seeded.events,
            eventTicketTypes: seeded.eventTicketTypes,
            classSeries: seeded.classSeries,
            classRecurrenceSlots: seeded.classRecurrenceSlots,
            classSessions: seeded.classSessions,
          };
          this.store.setItem(DB_KEY, JSON.stringify(migrated));
          return migrated;
        }
      } catch {
        /* fall through to reseed */
      }
    }
    const seeded = createSeed(this.clock());
    this.store.setItem(DB_KEY, JSON.stringify(seeded));
    return seeded;
  }

  /**
   * Saves the database. If storage rejects the write (e.g. a full localStorage),
   * the in-memory changes are discarded so nothing appears saved that wasn't.
   */
  private commit() {
    const next = JSON.stringify(this.db);
    try {
      this.store.setItem(DB_KEY, next);
    } catch {
      this.db = JSON.parse(this.persisted) as Database;
      throw new ApiError('unavailable', "We couldn't save that because this browser's storage is full. Remove a large photo or reset the demo data, then try again.");
    }
    this.persisted = next;
  }

  private async network() {
    const [min, max] = this.latency;
    if (max <= 0) return;
    const ms = min + Math.random() * (max - min);
    await new Promise((resolve) => setTimeout(resolve, ms));
  }

  private nowIso() {
    return this.clock().toISOString();
  }

  private setSession(userId: ID | null) {
    this.sessionUserId = userId;
    if (userId) this.store.setItem(SESSION_KEY, userId);
    else this.store.removeItem(SESSION_KEY);
  }

  private requireUser(): UserRecord {
    const user = this.sessionUserId ? this.db.users.find((u) => u.id === this.sessionUserId) : undefined;
    if (!user) {
      this.setSession(null);
      throw new ApiError('unauthenticated', 'Please sign in to continue.');
    }
    return user;
  }

  private nameOf(userId: ID): string {
    return this.db.profiles.find((p) => p.userId === userId)?.fullName ?? 'A Joinio member';
  }

  /** The user's current (non-removed) membership of a host. At most one exists. */
  private liveMembership(hostId: ID, userId: ID): Membership | undefined {
    return this.db.memberships.find((m) => m.hostId === hostId && m.userId === userId && m.status !== 'removed');
  }

  /** The host's active Owner. Owners can't be suspended or removed, so every host has one. */
  private ownerMembership(hostId: ID): Membership | undefined {
    return this.db.memberships.find((m) => m.hostId === hostId && m.role === 'owner' && m.status === 'active');
  }

  /** Who holds Stripe payment settings access. Hosts saved before the field existed default to their Owner. */
  private paymentSettingsHolder(host: Host): ID | null {
    return host.paymentSettingsHolderId ?? this.ownerMembership(host.id)?.id ?? null;
  }

  private hostByHandle(handle: string): Host | undefined {
    const h = handle.trim().toLowerCase();
    return this.db.hosts.find((host) => host.handle === h);
  }

  /**
   * Host-scoped authorisation. Validates the session, an active membership of
   * this exact host, and the specific action. Unknown hosts are reported as
   * forbidden too, so probing IDs reveals nothing.
   */
  private authorise(hostId: ID, action: HostAction) {
    const user = this.requireUser();
    const host = this.db.hosts.find((h) => h.id === hostId);
    const membership = host ? this.liveMembership(host.id, user.id) : undefined;
    if (!host || !membership || !can(membership, this.paymentSettingsHolder(host), action)) {
      throw new ApiError('forbidden', "You don't have permission to do that for this host.");
    }
    return { user, host, membership };
  }

  private effectiveStatus(inv: Invitation): InvitationStatus {
    if (inv.status === 'pending' && Date.parse(inv.expiresAt) <= this.clock().getTime()) return 'expired';
    return inv.status;
  }

  private audit(hostId: ID, actorId: ID, action: AuditAction, subject: string, detail: string | null = null, entityId?: ID) {
    this.db.audit.push({
      id: uid('aud'),
      hostId,
      actorId,
      action,
      subject,
      detail,
      createdAt: this.nowIso(),
      ...(entityId ? { entityId } : {}),
    });
  }

  private sendEmail(email: Omit<OutboxEmail, 'id' | 'createdAt'>) {
    this.db.outbox.unshift({ ...email, id: uid('out'), createdAt: this.nowIso() });
  }

  private summary(host: Host): HostSummary {
    return {
      id: host.id,
      handle: host.handle,
      name: host.name,
      color: host.color,
      logoUrl: host.logoUrl,
      coverUrl: host.coverUrl,
      hostType: host.hostType,
      activityFocus: host.activityFocus,
      city: host.city,
      suburb: host.suburb,
      timezone: host.timezone ?? 'Australia/Melbourne',
    };
  }

  private toPublicHostView(host: Host): PublicHostView {
    const viewer = this.sessionUserId;
    const membership = viewer ? this.liveMembership(host.id, viewer) : undefined;
    return {
      handle: host.handle,
      name: host.name,
      hostType: host.hostType,
      activityFocus: host.activityFocus,
      color: host.color,
      logoUrl: host.logoUrl,
      coverUrl: host.coverUrl,
      description: host.description,
      city: host.city,
      suburb: host.suburb,
      website: host.website,
      instagram: host.instagram,
      publicEmail: host.publicEmail,
      createdAt: host.createdAt,
      viewerCanManage: can(membership, this.paymentSettingsHolder(host), 'profile.edit'),
    };
  }

  private toSessionUser(user: UserRecord): SessionUser {
    const profile = this.db.profiles.find((p) => p.userId === user.id);
    return { id: user.id, email: user.email, fullName: profile?.fullName ?? '', avatarUrl: profile?.avatarUrl ?? null };
  }

  private toInvitationView(inv: Invitation): InvitationView {
    return {
      id: inv.id,
      email: inv.email,
      role: inv.role,
      status: this.effectiveStatus(inv),
      invitedByName: this.nameOf(inv.invitedBy),
      createdAt: inv.createdAt,
      expiresAt: inv.expiresAt,
      respondedAt: inv.respondedAt,
    };
  }

  private findInvitation(token: string): Invitation {
    const inv = this.db.invitations.find((i) => i.token === token);
    if (!inv) throw new ApiError('not_found', "This invitation link isn't valid.");
    return inv;
  }

  // ─── Authentication ────────────────────────────────────────────────────────

  currentUser(): SessionUser | null {
    const user = this.sessionUserId ? this.db.users.find((u) => u.id === this.sessionUserId) : undefined;
    return user ? this.toSessionUser(user) : null;
  }

  async signUp(input: SignUpInput): Promise<SessionUser> {
    await this.network();
    const fullName = input.fullName.trim();
    const email = normaliseEmail(input.email);
    const errors = new FieldErrors();
    if (fullName.length < LIMITS.nameMin) errors.add('fullName', 'Enter your name.');
    else if (fullName.length > LIMITS.nameMax) errors.add('fullName', `Keep your name under ${LIMITS.nameMax} characters.`);
    if (!isValidEmail(email)) errors.add('email', 'Enter a valid email address.');
    if (input.password.length < PASSWORD_MIN) errors.add('password', `Use at least ${PASSWORD_MIN} characters.`);
    errors.throwIfAny();
    if (this.db.users.some((u) => u.email === email)) {
      throw new ApiError('conflict', 'An account with this email already exists. Try signing in instead.', {
        email: 'An account with this email already exists.',
      });
    }
    const now = this.nowIso();
    const user: UserRecord = { id: uid('usr'), email, passwordHash: demoHash(input.password), createdAt: now };
    this.db.users.push(user);
    this.db.profiles.push({ userId: user.id, fullName, avatarUrl: null, updatedAt: now });
    this.commit();
    this.setSession(user.id);
    return this.toSessionUser(user);
  }

  async signIn(input: SignInInput): Promise<SessionUser> {
    await this.network();
    const email = normaliseEmail(input.email);
    const user = this.db.users.find((u) => u.email === email);
    if (!user || user.passwordHash !== demoHash(input.password)) {
      throw new ApiError('validation', 'That email and password combination is not right.');
    }
    this.setSession(user.id);
    return this.toSessionUser(user);
  }

  async signOut(): Promise<void> {
    await this.network();
    this.setSession(null);
  }

  /** Always resolves, so the response never reveals whether an account exists. */
  async requestPasswordReset(rawEmail: string): Promise<void> {
    await this.network();
    const email = normaliseEmail(rawEmail);
    if (!isValidEmail(email)) throw new ApiError('validation', 'Enter a valid email address.', { email: 'Enter a valid email address.' });
    const user = this.db.users.find((u) => u.email === email);
    if (!user) return;
    const token = secureToken();
    this.db.resetTokens.push({ token, userId: user.id, expiresAt: new Date(this.clock().getTime() + RESET_TTL_MS).toISOString(), usedAt: null });
    this.sendEmail({
      to: user.email,
      subject: 'Reset your Joinio password',
      body: 'Someone asked to reset the password for your Joinio account. If that was you, use the link below within the next hour. If not, you can ignore this email and your password will stay the same.',
      actionLabel: 'Choose a new password',
      actionPath: `/reset-password?token=${token}`,
    });
    this.commit();
  }

  async resetPassword(token: string, password: string): Promise<SessionUser> {
    await this.network();
    const record = this.db.resetTokens.find((t) => t.token === token);
    if (!record || record.usedAt || Date.parse(record.expiresAt) <= this.clock().getTime()) {
      throw new ApiError('expired', 'This reset link has expired or already been used. Request a new one.');
    }
    if (password.length < PASSWORD_MIN) {
      throw new ApiError('validation', `Use at least ${PASSWORD_MIN} characters.`, { password: `Use at least ${PASSWORD_MIN} characters.` });
    }
    const user = this.db.users.find((u) => u.id === record.userId);
    if (!user) throw new ApiError('expired', 'This reset link is no longer valid.');
    user.passwordHash = demoHash(password);
    this.voidResetTokens(user.id);
    this.commit();
    this.setSession(user.id);
    return this.toSessionUser(user);
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    await this.network();
    const user = this.requireUser();
    if (user.passwordHash !== demoHash(currentPassword)) {
      throw new ApiError('validation', 'Your current password is not right.', { currentPassword: 'Your current password is not right.' });
    }
    if (newPassword.length < PASSWORD_MIN) {
      throw new ApiError('validation', `Use at least ${PASSWORD_MIN} characters.`, { newPassword: `Use at least ${PASSWORD_MIN} characters.` });
    }
    user.passwordHash = demoHash(newPassword);
    this.voidResetTokens(user.id);
    this.commit();
  }

  /** After any password change, every reset link already sent for that account stops working. */
  private voidResetTokens(userId: ID) {
    const now = this.nowIso();
    for (const t of this.db.resetTokens) {
      if (t.userId === userId && !t.usedAt) t.usedAt = now;
    }
  }

  // ─── Personal profile (private to the user) ───────────────────────────────

  async getMyProfile(): Promise<SessionUser & { memberSince: string }> {
    await this.network();
    const user = this.requireUser();
    return { ...this.toSessionUser(user), memberSince: user.createdAt };
  }

  async updateMyProfile(patch: { fullName?: string; avatarUrl?: string | null }): Promise<SessionUser> {
    await this.network();
    const user = this.requireUser();
    const profile = this.db.profiles.find((p) => p.userId === user.id);
    if (!profile) throw new ApiError('not_found', 'Profile not found.');
    const errors = new FieldErrors();
    if (patch.fullName !== undefined) {
      const name = patch.fullName.trim();
      if (name.length < LIMITS.nameMin) errors.add('fullName', 'Enter your name.');
      else if (name.length > LIMITS.nameMax) errors.add('fullName', `Keep your name under ${LIMITS.nameMax} characters.`);
    }
    if (patch.avatarUrl !== undefined && patch.avatarUrl !== null) {
      if (!patch.avatarUrl.startsWith('data:image/') || patch.avatarUrl.length > LIMITS.imageChars) errors.add('avatarUrl', 'That image could not be used.');
    }
    errors.throwIfAny();
    if (patch.fullName !== undefined) profile.fullName = patch.fullName.trim();
    if (patch.avatarUrl !== undefined) profile.avatarUrl = patch.avatarUrl;
    profile.updatedAt = this.nowIso();
    this.commit();
    return this.toSessionUser(user);
  }

  // ─── Hosts ─────────────────────────────────────────────────────────────────

  async isHandleAvailable(rawHandle: string, exceptHostId?: ID): Promise<{ available: boolean; reason: string | null }> {
    await this.network();
    const handle = rawHandle.trim().toLowerCase();
    const invalid = validateHandle(handle);
    if (invalid) return { available: false, reason: invalid };
    const taken = this.db.hosts.some((h) => h.handle === handle && h.id !== exceptHostId);
    return taken ? { available: false, reason: 'That address is already taken.' } : { available: true, reason: null };
  }

  async createHost(input: CreateHostInput): Promise<HostSummary> {
    await this.network();
    const user = this.requireUser();
    const name = input.name.trim();
    const handle = input.handle.trim().toLowerCase();
    const errors = new FieldErrors();
    if (name.length < LIMITS.nameMin) errors.add('name', 'Enter a host name.');
    else if (name.length > LIMITS.nameMax) errors.add('name', `Keep the name under ${LIMITS.nameMax} characters.`);
    const handleError = validateHandle(handle);
    if (handleError) errors.add('handle', handleError);
    else if (this.db.hosts.some((h) => h.handle === handle)) errors.add('handle', 'That address is already taken.');
    if (!HOST_TYPES.includes(input.hostType)) errors.add('hostType', 'Choose who is hosting.');
    if (!ACTIVITY_FOCUS.includes(input.activityFocus)) errors.add('activityFocus', 'Choose what you will run.');
    const city = (input.city ?? '').trim();
    const suburb = (input.suburb ?? '').trim();
    const timezone = (input.timezone ?? 'Australia/Melbourne').trim();
    if (city.length > LIMITS.place) errors.add('city', `Keep this under ${LIMITS.place} characters.`);
    if (suburb.length > LIMITS.place) errors.add('suburb', `Keep this under ${LIMITS.place} characters.`);
    if (!isValidTimeZone(timezone)) errors.add('timezone', 'Choose a valid IANA time zone.');
    errors.throwIfAny();

    // Give each of the user's hosts a different workspace colour where possible.
    const usedColors = new Set(
      this.db.memberships
        .filter((m) => m.userId === user.id && m.status !== 'removed')
        .map((m) => this.db.hosts.find((h) => h.id === m.hostId)?.color),
    );
    const color = HOST_COLORS.find((c) => !usedColors.has(c)) ?? HOST_COLORS[this.db.hosts.length % HOST_COLORS.length];

    const now = this.nowIso();
    const host: Host = {
      id: uid('hst'),
      handle,
      name,
      hostType: input.hostType,
      activityFocus: input.activityFocus,
      color,
      logoUrl: null,
      coverUrl: null,
      description: '',
      city,
      suburb,
      timezone,
      website: '',
      instagram: '',
      publicEmail: '',
      createdBy: user.id,
      createdAt: now,
      updatedAt: now,
    };
    this.db.hosts.push(host);
    // The creator becomes the initial Owner (confirmed requirement §4.3), and starts as the one person who
    // can manage Stripe payment settings, so a solo owner never needs anyone else.
    const ownerMembershipId = uid('mem');
    host.paymentSettingsHolderId = ownerMembershipId;
    this.db.memberships.push({
      id: ownerMembershipId,
      hostId: host.id,
      userId: user.id,
      role: 'owner',
      status: 'active',
      invitedBy: null,
      createdAt: now,
      updatedAt: now,
    });
    this.audit(host.id, user.id, 'host.created', host.name);
    this.commit();
    return this.summary(host);
  }

  async listMyHosts(): Promise<MyHost[]> {
    await this.network();
    const user = this.requireUser();
    return this.db.memberships
      .filter((m) => m.userId === user.id && (m.status === 'active' || m.status === 'suspended'))
      .flatMap((m) => {
        const host = this.db.hosts.find((h) => h.id === m.hostId);
        if (!host) return [];
        return [{ membershipId: m.id, role: m.role, status: m.status as 'active' | 'suspended', joinedAt: m.createdAt, host: this.summary(host) }];
      })
      .sort((a, b) => (a.status === b.status ? a.host.name.localeCompare(b.host.name) : a.status === 'active' ? -1 : 1));
  }

  async getWorkspace(handle: string): Promise<Workspace> {
    await this.network();
    const user = this.requireUser();
    const host = this.hostByHandle(handle);
    const membership = host ? this.liveMembership(host.id, user.id) : undefined;
    if (!host || !membership || !can(membership, this.paymentSettingsHolder(host), 'workspace.view')) {
      throw new ApiError('forbidden', "You don't have access to this host.");
    }
    const { createdBy: _omit, paymentSettingsHolderId: _holder, ...rest } = host;
    void _omit;
    void _holder;
    return {
      host: { ...rest },
      membership: { id: membership.id, role: membership.role, status: membership.status },
      permissions: permissionsFor(membership, this.paymentSettingsHolder(host)),
    };
  }

  async updateHostProfile(hostId: ID, patch: HostProfilePatch): Promise<HostSummary> {
    await this.network();
    const { host } = this.authorise(hostId, 'profile.edit');
    const errors = new FieldErrors();
    const next: Partial<Host> = {};

    if (patch.name !== undefined) {
      const name = patch.name.trim();
      if (name.length < LIMITS.nameMin) errors.add('name', 'Enter a host name.');
      else if (name.length > LIMITS.nameMax) errors.add('name', `Keep the name under ${LIMITS.nameMax} characters.`);
      else next.name = name;
    }
    if (patch.handle !== undefined) {
      const handle = patch.handle.trim().toLowerCase();
      const handleError = validateHandle(handle);
      if (handleError) errors.add('handle', handleError);
      else if (this.db.hosts.some((h) => h.handle === handle && h.id !== host.id)) errors.add('handle', 'That address is already taken.');
      else next.handle = handle;
    }
    if (patch.description !== undefined) {
      const description = patch.description.trim();
      if (description.length > LIMITS.description) errors.add('description', `Keep this under ${LIMITS.description} characters.`);
      else next.description = description;
    }
    for (const field of ['city', 'suburb'] as const) {
      const value = patch[field];
      if (value === undefined) continue;
      if (value.trim().length > LIMITS.place) errors.add(field, `Keep this under ${LIMITS.place} characters.`);
      else next[field] = value.trim();
    }
    if (patch.website !== undefined) {
      const website = normaliseUrl(patch.website);
      if (website === null) errors.add('website', 'Enter a web address like northsidepilates.com.au');
      else next.website = website;
    }
    if (patch.instagram !== undefined) {
      const instagram = normaliseInstagram(patch.instagram);
      if (instagram === null) errors.add('instagram', 'Enter an Instagram username, like @yourstudio');
      else next.instagram = instagram;
    }
    if (patch.publicEmail !== undefined) {
      const email = patch.publicEmail.trim() ? normaliseEmail(patch.publicEmail) : '';
      if (email && !isValidEmail(email)) errors.add('publicEmail', 'Enter a valid email address.');
      else next.publicEmail = email;
    }
    if (patch.logoUrl !== undefined) {
      // Same rule as covers: uploads arrive as data URLs; a seeded demo logo is kept only if left unchanged.
      const unchanged = patch.logoUrl === host.logoUrl;
      const validUpload = patch.logoUrl?.startsWith('data:image/') && patch.logoUrl.length <= LIMITS.imageChars;
      if (patch.logoUrl !== null && !unchanged && !validUpload) {
        errors.add('logoUrl', 'That image could not be used. Try a smaller PNG or JPG.');
      } else next.logoUrl = patch.logoUrl;
    }
    if (patch.coverUrl !== undefined) {
      // Uploads arrive as data URLs; the seeded demo covers are kept only if left unchanged.
      const unchanged = patch.coverUrl === host.coverUrl;
      const validUpload = patch.coverUrl?.startsWith('data:image/') && patch.coverUrl.length <= LIMITS.imageChars;
      if (patch.coverUrl !== null && !unchanged && !validUpload) {
        errors.add('coverUrl', 'That image could not be used. Try a smaller PNG or JPG.');
      } else next.coverUrl = patch.coverUrl;
    }
    errors.throwIfAny();

    Object.assign(host, next, { updatedAt: this.nowIso() });
    this.commit();
    return this.summary(host);
  }

  async updateHostSettings(hostId: ID, patch: HostSettingsPatch): Promise<HostSummary> {
    await this.network();
    const { host } = this.authorise(hostId, 'settings.edit');
    if (patch.hostType !== undefined && !HOST_TYPES.includes(patch.hostType)) throw new ApiError('validation', 'Choose who is hosting.');
    if (patch.activityFocus !== undefined && !ACTIVITY_FOCUS.includes(patch.activityFocus)) throw new ApiError('validation', 'Choose what you run.');
    if (patch.color !== undefined && !HOST_COLORS.includes(patch.color)) throw new ApiError('validation', 'Choose a colour.');
    if (patch.timezone !== undefined && !isValidTimeZone(patch.timezone)) {
      throw new ApiError('validation', 'Choose a valid IANA time zone.', { timezone: 'Choose a valid IANA time zone.' });
    }
    Object.assign(host, {
      ...(patch.hostType ? { hostType: patch.hostType } : {}),
      ...(patch.activityFocus ? { activityFocus: patch.activityFocus } : {}),
      ...(patch.color ? { color: patch.color } : {}),
      ...(patch.timezone ? { timezone: patch.timezone.trim() } : {}),
      updatedAt: this.nowIso(),
    });
    this.commit();
    return this.summary(host);
  }

  /** Public, unauthenticated read. Returns public fields only. */
  async getPublicHost(handle: string): Promise<PublicHostView> {
    await this.network();
    const host = this.hostByHandle(handle);
    if (!host) throw new ApiError('not_found', "We couldn't find that host.");
    return this.toPublicHostView(host);
  }

  /** Public, unauthenticated list of hosts on Joinio. Returns public fields only. */
  async listPublicHosts(): Promise<PublicHostView[]> {
    await this.network();
    return [...this.db.hosts]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((host) => this.toPublicHostView(host));
  }

  // ─── Team (host-scoped) ────────────────────────────────────────────────────

  async listMembers(hostId: ID): Promise<TeamMember[]> {
    await this.network();
    const { user, host, membership } = this.authorise(hostId, 'team.view');
    // Decision F-2 (2026-12-09): only the host's Owners see teammates' sign-in emails. Everyone else gets
    // names and roles, and the addresses are left out of the response itself, not just hidden in the UI.
    // This is about visibility only; who may invite is still decided by 'team.invite'.
    const seesTeamEmails = membership.role === 'owner';
    // Each member's permissions go to whoever can change them (the Owner), and to the member themselves.
    const holder = this.paymentSettingsHolder(host);
    const seesPermissions = can(membership, holder, 'team.permissions');
    const rank = { owner: 0, admin: 1, manager: 2, staff: 3 } as const;
    return this.db.memberships
      .filter((m) => m.hostId === hostId && (m.status === 'active' || m.status === 'suspended'))
      .map((m) => {
        const record = this.db.users.find((u) => u.id === m.userId);
        const profile = this.db.profiles.find((p) => p.userId === m.userId);
        return {
          membershipId: m.id,
          fullName: profile?.fullName ?? 'Unknown member',
          email: seesTeamEmails || m.userId === user.id ? (record?.email ?? '') : null,
          avatarUrl: profile?.avatarUrl ?? null,
          role: m.role,
          status: m.status as 'active' | 'suspended',
          joinedAt: m.createdAt,
          isYou: m.userId === user.id,
          permissions: seesPermissions || m.userId === user.id ? configuredPermissions(m, holder) : null,
        };
      })
      .sort((a, b) => rank[a.role] - rank[b.role] || a.fullName.localeCompare(b.fullName));
  }

  /** Loads a membership that the acting user is allowed to change. Scoped to hostId. */
  private changeableMembership(hostId: ID, membershipId: ID, actorId: ID): Membership {
    const target = this.db.memberships.find((m) => m.id === membershipId && m.hostId === hostId && m.status !== 'removed');
    if (!target) throw new ApiError('not_found', 'That team member could not be found.');
    if (target.userId === actorId) throw new ApiError('forbidden', "You can't change your own access.");
    if (target.role === 'owner') throw new ApiError('forbidden', "Owner access can't be changed yet.");
    return target;
  }

  /**
   * A role sets default permissions, so changing it is a permission change and stays with the Owner
   * ('team.permissions'). The member's individual changes carry over, re-based on the new role's defaults.
   */
  async changeMemberRole(hostId: ID, membershipId: ID, role: InvitableRole): Promise<void> {
    await this.network();
    const { user } = this.authorise(hostId, 'team.permissions');
    if (!INVITABLE_ROLES.includes(role)) throw new ApiError('validation', 'Choose a role.');
    const target = this.changeableMembership(hostId, membershipId, user.id);
    if (target.role === role) return;
    const wanted = grantedPermissions(target.role, target.permissionOverrides);
    target.role = role;
    target.permissionOverrides = overridesFor(role, wanted);
    target.updatedAt = this.nowIso();
    this.audit(hostId, user.id, 'member.role_changed', this.nameOf(target.userId), role);
    this.commit();
  }

  async setMemberStatus(hostId: ID, membershipId: ID, status: 'active' | 'suspended'): Promise<void> {
    await this.network();
    const { user } = this.authorise(hostId, 'team.manage');
    const target = this.changeableMembership(hostId, membershipId, user.id);
    if (target.status === status) return;
    target.status = status;
    target.updatedAt = this.nowIso();
    this.audit(hostId, user.id, status === 'suspended' ? 'member.suspended' : 'member.reactivated', this.nameOf(target.userId));
    this.commit();
  }

  /** Ends the membership but keeps the record for history. The user's account is untouched. */
  async removeMember(hostId: ID, membershipId: ID): Promise<void> {
    await this.network();
    const { user, host } = this.authorise(hostId, 'team.manage');
    const target = this.changeableMembership(hostId, membershipId, user.id);
    const heldPaymentSettings = this.paymentSettingsHolder(host) === target.id;
    target.status = 'removed';
    target.updatedAt = this.nowIso();
    this.audit(hostId, user.id, 'member.removed', this.nameOf(target.userId));
    // ASSUMPTION pending confirmation: when the Stripe settings holder leaves, the access returns to the
    // Owner rather than staying with nobody.
    const owner = this.ownerMembership(hostId);
    if (heldPaymentSettings && owner) {
      host.paymentSettingsHolderId = owner.id;
      this.audit(hostId, user.id, 'payments.holder_changed', this.nameOf(owner.userId), this.nameOf(target.userId));
    }
    this.commit();
  }

  /**
   * Replaces a member's grantable permissions with exactly the ones given (the Owner's choice, confirmed
   * 2026-12-09). Stored as differences from the role's defaults. Takes effect on the member's next request,
   * because every call is authorised against the stored permissions.
   */
  async setMemberPermissions(hostId: ID, membershipId: ID, permissions: readonly GrantablePermission[]): Promise<HostAction[]> {
    await this.network();
    const { user, host } = this.authorise(hostId, 'team.permissions');
    if (!Array.isArray(permissions) || !permissions.every(isGrantablePermission)) {
      throw new ApiError('validation', "Some of those permissions can't be given to team members.");
    }
    const target = this.changeableMembership(hostId, membershipId, user.id);
    const holder = this.paymentSettingsHolder(host);
    const before = configuredPermissions(target, holder);
    target.permissionOverrides = overridesFor(target.role, permissions);
    const after = configuredPermissions(target, holder);
    const added = after.filter((p) => !before.includes(p));
    const removed = before.filter((p) => !after.includes(p));
    if (added.length === 0 && removed.length === 0) return after;
    target.updatedAt = this.nowIso();
    const detail = [...added.map((p) => `+${p}`), ...removed.map((p) => `-${p}`)].join(' ');
    this.audit(hostId, user.id, 'member.permissions_changed', this.nameOf(target.userId), detail);
    this.commit();
    return after;
  }

  /**
   * Moves Stripe payment settings access to one active member, the Owner included. The host stores a single
   * holder, so the previous holder loses it in the same write. Owner-only ('team.permissions').
   */
  async setPaymentSettingsHolder(hostId: ID, membershipId: ID): Promise<void> {
    await this.network();
    const { user, host } = this.authorise(hostId, 'team.permissions');
    const target = this.db.memberships.find((m) => m.id === membershipId && m.hostId === hostId && m.status !== 'removed');
    if (!target) throw new ApiError('not_found', 'That team member could not be found.');
    if (target.status !== 'active') {
      throw new ApiError('conflict', 'Reactivate this person before giving them Stripe settings access.');
    }
    const previous = this.paymentSettingsHolder(host);
    if (previous === target.id) return;
    const previousMember = previous ? this.db.memberships.find((m) => m.id === previous) : undefined;
    host.paymentSettingsHolderId = target.id;
    host.updatedAt = this.nowIso();
    this.audit(hostId, user.id, 'payments.holder_changed', this.nameOf(target.userId), previousMember ? this.nameOf(previousMember.userId) : null);
    this.commit();
  }

  async listInvitations(hostId: ID): Promise<InvitationView[]> {
    await this.network();
    this.authorise(hostId, 'team.invite');
    return this.db.invitations
      .filter((i) => i.hostId === hostId)
      .map((i) => this.toInvitationView(i))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async createInvitation(hostId: ID, input: { email: string; role: InvitableRole }): Promise<InvitationView> {
    await this.network();
    const { user, host } = this.authorise(hostId, 'team.invite');
    const email = normaliseEmail(input.email);
    const errors = new FieldErrors();
    if (!isValidEmail(email)) errors.add('email', 'Enter a valid email address.');
    if (!INVITABLE_ROLES.includes(input.role)) errors.add('role', 'Choose a role.');
    errors.throwIfAny();

    const existingUser = this.db.users.find((u) => u.email === email);
    const existing = existingUser ? this.liveMembership(hostId, existingUser.id) : undefined;
    if (existing?.status === 'active') {
      throw new ApiError('conflict', 'This person is already on the team.', { email: 'This person is already on the team.' });
    }
    if (existing?.status === 'suspended') {
      throw new ApiError('conflict', 'This person is on the team but suspended. Reactivate them instead.', {
        email: 'Already on the team, but suspended. Reactivate them instead.',
      });
    }
    if (this.db.invitations.some((i) => i.hostId === hostId && i.email === email && this.effectiveStatus(i) === 'pending')) {
      throw new ApiError('conflict', 'There is already a pending invitation for this email.', {
        email: 'There is already a pending invitation for this email.',
      });
    }

    const now = this.clock();
    const invitation: Invitation = {
      id: uid('inv'),
      hostId,
      email,
      role: input.role,
      status: 'pending',
      token: secureToken(),
      invitedBy: user.id,
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + INVITATION_TTL_DAYS * DAY).toISOString(),
      respondedAt: null,
      respondedBy: null,
    };
    this.db.invitations.push(invitation);
    this.audit(hostId, user.id, 'invitation.sent', email, input.role);
    const inviter = this.nameOf(user.id);
    this.sendEmail({
      to: email,
      subject: `${inviter} invited you to join ${host.name} on Joinio`,
      body: `${inviter} has invited you to join ${host.name} as ${ROLE_LABELS[input.role]}.\n\nSign in or create a Joinio account with this email address, then review the invitation. Nothing changes until you accept. The invitation expires in ${INVITATION_TTL_DAYS} days.`,
      actionLabel: 'Review invitation',
      actionPath: `/invite/${invitation.token}`,
    });
    this.commit();
    return this.toInvitationView(invitation);
  }

  async revokeInvitation(hostId: ID, invitationId: ID): Promise<void> {
    await this.network();
    const { user } = this.authorise(hostId, 'team.invite');
    const inv = this.db.invitations.find((i) => i.id === invitationId && i.hostId === hostId);
    if (!inv) throw new ApiError('not_found', 'That invitation could not be found.');
    if (this.effectiveStatus(inv) !== 'pending') throw new ApiError('conflict', 'Only pending invitations can be revoked.');
    inv.status = 'revoked';
    inv.respondedAt = this.nowIso();
    inv.respondedBy = user.id;
    this.audit(hostId, user.id, 'invitation.revoked', inv.email);
    this.commit();
  }

  async listAudit(hostId: ID): Promise<AuditView[]> {
    await this.network();
    this.authorise(hostId, 'team.manage');
    // Newest first. Entries from the same moment keep the order they happened in (later ones first).
    return this.db.audit
      .map((entry, index) => ({ entry, index }))
      .filter(({ entry }) => entry.hostId === hostId)
      .sort((a, b) => b.entry.createdAt.localeCompare(a.entry.createdAt) || b.index - a.index)
      .map(({ entry }) => entry)
      .slice(0, 25)
      .map((a) => ({
        id: a.id,
        actorName: this.nameOf(a.actorId),
        action: a.action,
        subject: a.subject,
        detail: a.detail,
        createdAt: a.createdAt,
        ...(a.entityId ? { entityId: a.entityId } : {}),
      }));
  }

  // ─── Categories & Validation Helpers (Module 2) ─────────────────────────────

  private authoriseAny(hostId: ID, actions: readonly HostAction[]) {
    const user = this.requireUser();
    const host = this.db.hosts.find((h) => h.id === hostId);
    const membership = host ? this.liveMembership(host.id, user.id) : undefined;
    const holder = host ? this.paymentSettingsHolder(host) : null;
    if (!host || !membership || !actions.some((action) => can(membership, holder, action))) {
      throw new ApiError('forbidden', "You don't have permission to do that for this host.");
    }
    return { user, host, membership };
  }

  private categoryById(categoryId: ID): Category {
    return (
      this.db.categories.find((c) => c.id === categoryId) ??
      this.db.categories.find((c) => c.slug === 'general') ??
      this.db.categories[0]
    );
  }

  private validateCoverImage(errors: FieldErrors, field: string, value: string | null | undefined) {
    if (value === undefined || value === null || value === '') return;
    const isSeedAsset = value.startsWith('/images/') && value.length < 260;
    const isDataImg = value.startsWith('data:image/') && value.length <= LIMITS.imageChars;
    if (!isSeedAsset && !isDataImg) {
      errors.add(field, 'Upload an image file under 5 MB or choose a preset photo.');
    }
  }

  async listCategories(scope?: CategoryScope): Promise<Category[]> {
    await this.network();
    return this.db.categories
      .filter((c) => c.isActive && (!scope || scope === 'both' || c.kindScope === 'both' || c.kindScope === scope))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
      .map((c) => ({ ...c }));
  }

  // ─── Events & Ticket Types (Module 2) ──────────────────────────────────────

  private toEventView(ev: EventRecord): EventView {
    const { hostId: _hostId, createdBy: _createdBy, ...rest } = ev;
    void _hostId;
    void _createdBy;
    const ticketTypes = this.db.eventTicketTypes
      .filter((t) => t.eventId === ev.id)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      .map((t) => ({ ...t }));
    return {
      ...rest,
      category: { ...this.categoryById(ev.categoryId) },
      ticketTypes,
    };
  }

  private validateTicketAggregateCapacity(
    event: EventRecord,
    tiers: EventTicketType[],
    errors: FieldErrors,
    targetField: string,
  ) {
    if (event.overallCapacity === null) return;
    const activeTiers = tiers.filter((t) => t.isActive);
    for (const tier of activeTiers) {
      if (tier.capacity !== null && tier.capacity > event.overallCapacity) {
        errors.add(
          targetField,
          `"${tier.name}" capacity (${tier.capacity}) cannot exceed the event's overall capacity (${event.overallCapacity}).`,
        );
        return;
      }
    }
  }

  async listHostEvents(hostId: ID): Promise<EventView[]> {
    await this.network();
    this.authorise(hostId, 'workspace.view');
    return this.db.events
      .filter((e) => e.hostId === hostId)
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
      .map((e) => this.toEventView(e));
  }

  async getHostEvent(hostId: ID, eventId: ID): Promise<EventView> {
    await this.network();
    this.authorise(hostId, 'workspace.view');
    const ev = this.db.events.find((e) => e.id === eventId && e.hostId === hostId);
    if (!ev) throw new ApiError('not_found', "We couldn't find that event.");
    return this.toEventView(ev);
  }

  async createEventDraft(hostId: ID, input: CreateEventInput): Promise<EventView> {
    await this.network();
    const { user, host } = this.authorise(hostId, 'events.manage');
    const errors = new FieldErrors();

    const category = this.db.categories.find(
      (c) => c.id === input.categoryId && c.isActive && (c.kindScope === 'event' || c.kindScope === 'both'),
    );
    if (!category) errors.add('categoryId', 'Choose an active event category.');

    const title = (input.title ?? '').trim().replace(/\s+/g, ' ');
    if (title.length < EVENT_LIMITS.titleMin) errors.add('title', 'Enter an event title.');
    else if (title.length > EVENT_LIMITS.titleMax) errors.add('title', `Keep the title under ${EVENT_LIMITS.titleMax} characters.`);

    const description = (input.description ?? '').trim();
    if (description.length > EVENT_LIMITS.descriptionMax) {
      errors.add('description', `Keep the description under ${EVENT_LIMITS.descriptionMax} characters.`);
    }

    const timezone = (input.timezone ?? host.timezone ?? 'Australia/Melbourne').trim();
    if (!isValidTimeZone(timezone)) errors.add('timezone', 'Choose a valid IANA time zone.');

    const startsMs = Date.parse(input.startsAt);
    const endsMs = Date.parse(input.endsAt);
    if (Number.isNaN(startsMs)) errors.add('startsAt', 'Enter a valid start date and time.');
    if (Number.isNaN(endsMs)) errors.add('endsAt', 'Enter a valid end date and time.');
    if (!Number.isNaN(startsMs) && !Number.isNaN(endsMs) && endsMs <= startsMs) {
      errors.add('endsAt', 'End time must be later than start time.');
    }

    const overallCapacity = input.overallCapacity === undefined ? null : input.overallCapacity;
    if (overallCapacity !== null && (!Number.isInteger(overallCapacity) || overallCapacity <= 0)) {
      errors.add('overallCapacity', 'Capacity must be a whole number above 0, or leave empty for unlimited.');
    }

    const city = (input.city ?? '').trim();
    const suburb = (input.suburb ?? '').trim();
    const venueName = (input.venueName ?? '').trim();
    const streetAddress = (input.streetAddress ?? '').trim();
    const organizerName = (input.organizerName ?? '').trim();
    if (city.length > EVENT_LIMITS.placeMax) errors.add('city', `Keep this under ${EVENT_LIMITS.placeMax} characters.`);
    if (suburb.length > EVENT_LIMITS.placeMax) errors.add('suburb', `Keep this under ${EVENT_LIMITS.placeMax} characters.`);
    if (venueName.length > EVENT_LIMITS.venueMax) errors.add('venueName', `Keep this under ${EVENT_LIMITS.venueMax} characters.`);
    if (streetAddress.length > EVENT_LIMITS.addressMax) errors.add('streetAddress', `Keep this under ${EVENT_LIMITS.addressMax} characters.`);
    if (organizerName.length > EVENT_LIMITS.organizerMax) errors.add('organizerName', `Keep this under ${EVENT_LIMITS.organizerMax} characters.`);
    this.validateCoverImage(errors, 'coverUrl', input.coverUrl);

    errors.throwIfAny();

    const now = this.nowIso();
    const ev: EventRecord = {
      id: uid('evt'),
      hostId,
      categoryId: category!.id,
      title,
      description,
      coverUrl: input.coverUrl ?? null,
      startsAt: new Date(startsMs).toISOString(),
      endsAt: new Date(endsMs).toISOString(),
      timezone,
      city,
      suburb,
      venueName,
      streetAddress,
      organizerName,
      overallCapacity,
      totalAllocated: 0,
      status: 'draft',
      cancellationReason: null,
      cancelledAt: null,
      createdBy: user.id,
      createdAt: now,
      updatedAt: now,
    };

    this.db.events.push(ev);
    this.audit(hostId, user.id, 'event.created', ev.title, 'draft', ev.id);
    this.commit();
    return this.toEventView(ev);
  }

  async updateEvent(hostId: ID, eventId: ID, patch: UpdateEventInput): Promise<EventView> {
    await this.network();
    const { user } = this.authorise(hostId, 'events.manage');
    const ev = this.db.events.find((e) => e.id === eventId && e.hostId === hostId);
    if (!ev) throw new ApiError('not_found', "We couldn't find that event.");
    if (ev.status === 'cancelled' || ev.status === 'completed') {
      throw new ApiError('conflict', 'Cancelled or completed events cannot be edited.');
    }

    const errors = new FieldErrors();

    let nextCategoryId = ev.categoryId;
    if (patch.categoryId !== undefined) {
      const cat = this.db.categories.find(
        (c) => c.id === patch.categoryId && c.isActive && (c.kindScope === 'event' || c.kindScope === 'both'),
      );
      if (!cat) errors.add('categoryId', 'Choose an active event category.');
      else nextCategoryId = cat.id;
    }

    const nextTitle = patch.title !== undefined ? patch.title.trim().replace(/\s+/g, ' ') : ev.title;
    if (nextTitle.length < EVENT_LIMITS.titleMin) errors.add('title', 'Enter an event title.');
    else if (nextTitle.length > EVENT_LIMITS.titleMax) errors.add('title', `Keep the title under ${EVENT_LIMITS.titleMax} characters.`);

    const nextDescription = patch.description !== undefined ? patch.description.trim() : ev.description;
    if (nextDescription.length > EVENT_LIMITS.descriptionMax) {
      errors.add('description', `Keep the description under ${EVENT_LIMITS.descriptionMax} characters.`);
    }

    const nextTimezone = patch.timezone !== undefined ? patch.timezone.trim() : ev.timezone;
    if (!isValidTimeZone(nextTimezone)) errors.add('timezone', 'Choose a valid IANA time zone.');

    const startsMs = Date.parse(patch.startsAt !== undefined ? patch.startsAt : ev.startsAt);
    const endsMs = Date.parse(patch.endsAt !== undefined ? patch.endsAt : ev.endsAt);
    if (Number.isNaN(startsMs)) errors.add('startsAt', 'Enter a valid start date and time.');
    if (Number.isNaN(endsMs)) errors.add('endsAt', 'Enter a valid end date and time.');
    if (!Number.isNaN(startsMs) && !Number.isNaN(endsMs) && endsMs <= startsMs) {
      errors.add('endsAt', 'End time must be later than start time.');
    }

    const nextOverallCap = patch.overallCapacity !== undefined ? patch.overallCapacity : ev.overallCapacity;
    if (nextOverallCap !== null) {
      if (!Number.isInteger(nextOverallCap) || nextOverallCap <= 0) {
        errors.add('overallCapacity', 'Capacity must be a whole number above 0, or leave empty for unlimited.');
      } else if (nextOverallCap < ev.totalAllocated) {
        errors.add('overallCapacity', `Capacity cannot be lower than already allocated tickets (${ev.totalAllocated}).`);
      } else {
        const tiers = this.db.eventTicketTypes.filter((t) => t.eventId === ev.id);
        this.validateTicketAggregateCapacity({ ...ev, overallCapacity: nextOverallCap }, tiers, errors, 'overallCapacity');
      }
    }

    const nextCity = patch.city !== undefined ? patch.city.trim() : ev.city;
    const nextSuburb = patch.suburb !== undefined ? patch.suburb.trim() : ev.suburb;
    const nextVenue = patch.venueName !== undefined ? patch.venueName.trim() : ev.venueName;
    const nextAddress = patch.streetAddress !== undefined ? patch.streetAddress.trim() : ev.streetAddress;
    const nextOrg = patch.organizerName !== undefined ? patch.organizerName.trim() : ev.organizerName;
    if (nextCity.length > EVENT_LIMITS.placeMax) errors.add('city', `Keep this under ${EVENT_LIMITS.placeMax} characters.`);
    if (nextSuburb.length > EVENT_LIMITS.placeMax) errors.add('suburb', `Keep this under ${EVENT_LIMITS.placeMax} characters.`);
    if (nextVenue.length > EVENT_LIMITS.venueMax) errors.add('venueName', `Keep this under ${EVENT_LIMITS.venueMax} characters.`);
    if (nextAddress.length > EVENT_LIMITS.addressMax) errors.add('streetAddress', `Keep this under ${EVENT_LIMITS.addressMax} characters.`);
    if (nextOrg.length > EVENT_LIMITS.organizerMax) errors.add('organizerName', `Keep this under ${EVENT_LIMITS.organizerMax} characters.`);
    if (ev.status === 'published') {
      if (!nextCity) errors.add('city', 'City cannot be removed from a published event.');
      if (!nextVenue && !nextAddress) {
        errors.add('venueName', 'Venue or street address is required for a published event.');
      }
    }
    if (patch.coverUrl !== undefined) this.validateCoverImage(errors, 'coverUrl', patch.coverUrl);

    errors.throwIfAny();

    Object.assign(ev, {
      categoryId: nextCategoryId,
      title: nextTitle,
      description: nextDescription,
      coverUrl: patch.coverUrl !== undefined ? patch.coverUrl : ev.coverUrl,
      startsAt: new Date(startsMs).toISOString(),
      endsAt: new Date(endsMs).toISOString(),
      timezone: nextTimezone,
      city: nextCity,
      suburb: nextSuburb,
      venueName: nextVenue,
      streetAddress: nextAddress,
      organizerName: nextOrg,
      overallCapacity: nextOverallCap,
      updatedAt: this.nowIso(),
    });

    this.audit(hostId, user.id, 'event.updated', ev.title, ev.status, ev.id);
    this.commit();
    return this.toEventView(ev);
  }

  async upsertEventTicketType(hostId: ID, eventId: ID, input: UpsertTicketTypeInput): Promise<EventTicketType> {
    await this.network();
    const { user } = this.authorise(hostId, 'tickets.manage');
    const ev = this.db.events.find((e) => e.id === eventId && e.hostId === hostId);
    if (!ev) throw new ApiError('not_found', "We couldn't find that event.");
    if (ev.status === 'cancelled' || ev.status === 'completed') {
      throw new ApiError('conflict', 'Ticket types cannot be changed on cancelled or completed events.');
    }

    const existing = input.id
      ? this.db.eventTicketTypes.find((t) => t.id === input.id && t.eventId === ev.id)
      : undefined;
    if (input.id && !existing) throw new ApiError('not_found', "We couldn't find that ticket type.");

    const errors = new FieldErrors();
    const name = input.name.trim().replace(/\s+/g, ' ');
    if (name.length < EVENT_LIMITS.ticketNameMin) errors.add('name', 'Enter a ticket name.');
    else if (name.length > EVENT_LIMITS.ticketNameMax) errors.add('name', `Keep this under ${EVENT_LIMITS.ticketNameMax} characters.`);

    const description = (input.description ?? '').trim();
    if (description.length > EVENT_LIMITS.ticketDescMax) errors.add('description', `Keep this under ${EVENT_LIMITS.ticketDescMax} characters.`);

    if (!Number.isInteger(input.priceCents) || input.priceCents < 0) {
      errors.add('priceCents', 'Ticket price must be a non-negative whole number of cents.');
    }

    const currency =
      input.currency !== undefined
        ? input.currency?.trim().toUpperCase() || null
        : input.priceCents > 0
          ? 'AUD'
          : 'AUD';
    if (currency !== null && !/^[A-Z]{3}$/.test(currency)) {
      errors.add('currency', 'Use a valid 3-letter currency code such as AUD.');
    }
    if (input.priceCents > 0 && !currency) {
      errors.add('currency', 'Paid ticket types require a currency.');
    }

    const capacity = input.capacity === undefined ? null : input.capacity;
    if (capacity !== null) {
      if (!Number.isInteger(capacity) || capacity <= 0) {
        errors.add('capacity', 'Ticket capacity must be a whole number above 0, or leave empty for unlimited.');
      } else if (existing && capacity < existing.quantityAllocated) {
        errors.add('capacity', `Capacity cannot be below already allocated tickets (${existing.quantityAllocated}).`);
      }
    }

    const minPerOrder = input.minPerOrder ?? existing?.minPerOrder ?? 1;
    const maxPerOrder = input.maxPerOrder === undefined ? (existing?.maxPerOrder ?? null) : input.maxPerOrder;
    if (!Number.isInteger(minPerOrder) || minPerOrder < 1) {
      errors.add('minPerOrder', 'Minimum per order must be at least 1.');
    }
    if (maxPerOrder !== null && (!Number.isInteger(maxPerOrder) || maxPerOrder < minPerOrder)) {
      errors.add('maxPerOrder', 'Maximum per order must be at least the minimum.');
    }

    const salesStartAt = input.salesStartAt === undefined ? (existing?.salesStartAt ?? null) : input.salesStartAt;
    const salesEndAt = input.salesEndAt === undefined ? (existing?.salesEndAt ?? null) : input.salesEndAt;
    if (salesStartAt && Number.isNaN(Date.parse(salesStartAt))) errors.add('salesStartAt', 'Enter a valid sales start date.');
    if (salesEndAt && Number.isNaN(Date.parse(salesEndAt))) errors.add('salesEndAt', 'Enter a valid sales end date.');
    if (salesStartAt && salesEndAt && Date.parse(salesEndAt) <= Date.parse(salesStartAt)) {
      errors.add('salesEndAt', 'Ticket sales end time must be after start time.');
    }

    const isActive = input.isActive ?? existing?.isActive ?? true;
    const sortOrder = input.sortOrder ?? existing?.sortOrder ?? this.db.eventTicketTypes.filter((t) => t.eventId === ev.id).length;

    const now = this.nowIso();
    const candidate: EventTicketType = {
      id: existing?.id ?? uid('tkt'),
      eventId: ev.id,
      name,
      description,
      sortOrder,
      priceCents: input.priceCents,
      currency,
      earlyBirdPriceCents: existing?.earlyBirdPriceCents ?? null,
      earlyBirdStartsAt: existing?.earlyBirdStartsAt ?? null,
      earlyBirdEndsAt: existing?.earlyBirdEndsAt ?? null,
      earlyBirdMaxQuantity: existing?.earlyBirdMaxQuantity ?? null,
      capacity,
      quantityAllocated: existing?.quantityAllocated ?? 0,
      minPerOrder,
      maxPerOrder,
      salesStartAt: salesStartAt ? new Date(salesStartAt).toISOString() : null,
      salesEndAt: salesEndAt ? new Date(salesEndAt).toISOString() : null,
      isActive,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    const otherTiers = this.db.eventTicketTypes.filter((t) => t.eventId === ev.id && t.id !== candidate.id);
    if (
      isActive &&
      otherTiers.some((t) => t.isActive && t.name.trim().toLowerCase() === name.toLowerCase())
    ) {
      errors.add('name', `An active ticket type named "${name}" already exists for this event.`);
    }
    if (ev.status === 'published' && existing?.isActive && !isActive && !otherTiers.some((t) => t.isActive)) {
      errors.add('isActive', 'Published events must keep at least one active ticket type.');
    }
    this.validateTicketAggregateCapacity(ev, [...otherTiers, candidate], errors, 'capacity');

    errors.throwIfAny();

    if (existing) {
      Object.assign(existing, candidate);
    } else {
      this.db.eventTicketTypes.push(candidate);
    }

    this.audit(hostId, user.id, 'ticket_type.upserted', `${ev.title}: ${candidate.name}`, formatMoneyCents(candidate.priceCents, candidate.currency ?? 'AUD'), ev.id);
    this.commit();
    return { ...candidate };
  }

  async deleteEventTicketType(hostId: ID, eventId: ID, ticketTypeId: ID): Promise<void> {
    await this.network();
    const { user } = this.authorise(hostId, 'tickets.manage');
    const ev = this.db.events.find((e) => e.id === eventId && e.hostId === hostId);
    if (!ev) throw new ApiError('not_found', "We couldn't find that event.");
    if (ev.status !== 'draft') {
      throw new ApiError('conflict', 'Ticket types can only be deleted while an event is in draft. Deactivate it instead.');
    }
    const idx = this.db.eventTicketTypes.findIndex((t) => t.id === ticketTypeId && t.eventId === ev.id);
    if (idx === -1) throw new ApiError('not_found', "We couldn't find that ticket type.");
    const removed = this.db.eventTicketTypes[idx];
    if (removed.quantityAllocated > 0) throw new ApiError('conflict', 'Allocated ticket types cannot be deleted.');
    this.db.eventTicketTypes.splice(idx, 1);
    this.audit(hostId, user.id, 'ticket_type.deleted', `${ev.title}: ${removed.name}`, null, ev.id);
    this.commit();
  }

  async publishEvent(hostId: ID, eventId: ID): Promise<EventView> {
    await this.network();
    const { user } = this.authorise(hostId, 'events.manage');
    const ev = this.db.events.find((e) => e.id === eventId && e.hostId === hostId);
    if (!ev) throw new ApiError('not_found', "We couldn't find that event.");
    if (ev.status !== 'draft') throw new ApiError('conflict', 'Only draft events can be published.');

    const errors = new FieldErrors();
    if (ev.title.trim().length < EVENT_LIMITS.titleMin) errors.add('title', 'Enter an event title before publishing.');
    if (!ev.city.trim()) errors.add('city', 'City is required before publishing.');
    if (!ev.venueName.trim() && !ev.streetAddress.trim()) {
      errors.add('venueName', 'Enter a venue or street address before publishing.');
    }
    if (Date.parse(ev.endsAt) <= Date.parse(ev.startsAt)) {
      errors.add('endsAt', 'End time must be later than start time.');
    }
    if (!isValidTimeZone(ev.timezone)) {
      errors.add('timezone', 'Choose a valid IANA time zone.');
    }
    const tiers = this.db.eventTicketTypes.filter((t) => t.eventId === ev.id);
    if (!tiers.some((t) => t.isActive)) {
      errors.add('tickets', 'Configure at least one active ticket type before publishing.');
    }
    this.validateTicketAggregateCapacity(ev, tiers, errors, 'tickets');
    errors.throwIfAny('Complete the required event details and ticket configuration before publishing.');

    ev.status = 'published';
    ev.updatedAt = this.nowIso();
    this.audit(hostId, user.id, 'event.published', ev.title, null, ev.id);
    this.commit();
    return this.toEventView(ev);
  }

  async unpublishEvent(hostId: ID, eventId: ID): Promise<EventView> {
    await this.network();
    const { user } = this.authorise(hostId, 'events.manage');
    const ev = this.db.events.find((e) => e.id === eventId && e.hostId === hostId);
    if (!ev) throw new ApiError('not_found', "We couldn't find that event.");
    if (ev.status !== 'published') throw new ApiError('conflict', 'Only published events can be moved back to draft.');
    if (ev.totalAllocated > 0) {
      throw new ApiError('conflict', 'Cannot unpublish an event with existing ticket allocations. Cancel the event instead.');
    }

    ev.status = 'draft';
    ev.updatedAt = this.nowIso();
    this.audit(hostId, user.id, 'event.unpublished', ev.title, null, ev.id);
    this.commit();
    return this.toEventView(ev);
  }

  async cancelEvent(hostId: ID, eventId: ID, reason?: string): Promise<EventView> {
    await this.network();
    const { user } = this.authoriseAny(hostId, ['events.manage', 'schedule.manage']);
    const ev = this.db.events.find((e) => e.id === eventId && e.hostId === hostId);
    if (!ev) throw new ApiError('not_found', "We couldn't find that event.");
    if (ev.status === 'cancelled') throw new ApiError('conflict', 'This event is already cancelled.');
    if (ev.status === 'completed') throw new ApiError('conflict', 'Completed events cannot be cancelled.');
    const trimmedReason = reason?.trim() ?? '';
    if (!trimmedReason) {
      throw new ApiError('validation', 'Enter a cancellation reason.', { reason: 'Enter a cancellation reason.' });
    }

    const now = this.nowIso();
    ev.status = 'cancelled';
    ev.cancelledAt = now;
    ev.cancellationReason = trimmedReason;
    ev.updatedAt = now;
    this.audit(hostId, user.id, 'event.cancelled', ev.title, ev.cancellationReason, ev.id);
    this.commit();
    return this.toEventView(ev);
  }

  // ─── Classes, Recurrence & Individual Sessions (Module 2) ──────────────────

  private toClassSeriesView(s: ClassSeries): ClassSeriesView {
    const { hostId: _hostId, createdBy: _createdBy, ...rest } = s;
    void _hostId;
    void _createdBy;
    const slots = this.db.classRecurrenceSlots
      .filter((sl) => sl.classSeriesId === s.id && sl.isActive)
      .sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.localStartTime.localeCompare(b.localStartTime))
      .map((sl) => ({ ...sl }));
    const sessions = this.db.classSessions
      .filter((cs) => cs.classSeriesId === s.id)
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
      .map((cs) => ({ ...cs }));
    return {
      ...rest,
      category: { ...this.categoryById(s.categoryId) },
      slots,
      sessions,
    };
  }

  async listHostClassSeries(hostId: ID): Promise<ClassSeriesView[]> {
    await this.network();
    this.authorise(hostId, 'workspace.view');
    return this.db.classSeries
      .filter((s) => s.hostId === hostId)
      .sort((a, b) => a.title.localeCompare(b.title))
      .map((s) => this.toClassSeriesView(s));
  }

  async getHostClassSeries(hostId: ID, seriesId: ID): Promise<ClassSeriesView> {
    await this.network();
    this.authorise(hostId, 'workspace.view');
    const s = this.db.classSeries.find((c) => c.id === seriesId && c.hostId === hostId);
    if (!s) throw new ApiError('not_found', "We couldn't find that class offering.");
    return this.toClassSeriesView(s);
  }

  async createClassSeries(hostId: ID, input: CreateClassSeriesInput): Promise<ClassSeriesView> {
    await this.network();
    const { user, host } = this.authorise(hostId, 'classes.manage');
    const errors = new FieldErrors();

    const cat = this.db.categories.find(
      (c) => c.id === input.categoryId && c.isActive && (c.kindScope === 'class' || c.kindScope === 'both'),
    );
    if (!cat) errors.add('categoryId', 'Choose an active class category.');

    const title = (input.title ?? '').trim().replace(/\s+/g, ' ');
    if (title.length < SCHEDULE_LIMITS.titleMin) errors.add('title', 'Enter a class name.');
    else if (title.length > SCHEDULE_LIMITS.titleMax) errors.add('title', `Keep this under ${SCHEDULE_LIMITS.titleMax} characters.`);

    const description = (input.description ?? '').trim();
    if (description.length > EVENT_LIMITS.descriptionMax) errors.add('description', `Keep this under ${EVENT_LIMITS.descriptionMax} characters.`);

    const timezone = (input.timezone ?? host.timezone ?? 'Australia/Melbourne').trim();
    if (!isValidTimeZone(timezone)) errors.add('timezone', 'Choose a valid IANA time zone.');

    if (
      !Number.isInteger(input.defaultDurationMinutes) ||
      input.defaultDurationMinutes < SCHEDULE_LIMITS.durationMin ||
      input.defaultDurationMinutes > SCHEDULE_LIMITS.durationMax
    ) {
      errors.add('defaultDurationMinutes', 'Choose a duration between 15 minutes and 10 hours.');
    }

    const defaultCapacity = input.defaultCapacity === undefined ? null : input.defaultCapacity;
    if (defaultCapacity !== null && (!Number.isInteger(defaultCapacity) || defaultCapacity < 1 || defaultCapacity > SCHEDULE_LIMITS.capacityMax)) {
      errors.add('defaultCapacity', `Capacity must be 1–${SCHEDULE_LIMITS.capacityMax}, or empty for unlimited.`);
    }

    const defaultLocation = (input.defaultLocation ?? '').trim();
    const defaultLeader = (input.defaultLeader ?? '').trim();
    const city = (input.city ?? '').trim();
    const suburb = (input.suburb ?? '').trim();
    if (defaultLocation.length > SCHEDULE_LIMITS.textMax) errors.add('defaultLocation', `Keep this under ${SCHEDULE_LIMITS.textMax} characters.`);
    if (defaultLeader.length > SCHEDULE_LIMITS.textMax) errors.add('defaultLeader', `Keep this under ${SCHEDULE_LIMITS.textMax} characters.`);
    if (city.length > EVENT_LIMITS.placeMax) errors.add('city', `Keep this under ${EVENT_LIMITS.placeMax} characters.`);
    if (suburb.length > EVENT_LIMITS.placeMax) errors.add('suburb', `Keep this under ${EVENT_LIMITS.placeMax} characters.`);

    const recurrenceFrequency = input.isRecurring ? (input.recurrenceFrequency ?? 'weekly') : null;
    const recurrenceInterval = input.isRecurring ? (input.recurrenceInterval ?? 1) : null;
    if (input.isRecurring) {
      if (!recurrenceFrequency || !RECURRENCE_FREQUENCIES.includes(recurrenceFrequency)) {
        errors.add('recurrenceFrequency', 'Choose weekly, every 2 weeks, or monthly.');
      }
      if (recurrenceInterval === null || !Number.isInteger(recurrenceInterval) || recurrenceInterval < 1) {
        errors.add('recurrenceInterval', 'Recurrence interval must be a positive whole number.');
      }
    }

    const seriesStartsOn = input.seriesStartsOn?.trim() || null;
    const seriesEndsOn = input.seriesEndsOn?.trim() || null;
    if (seriesStartsOn && !isValidDateStr(seriesStartsOn)) errors.add('seriesStartsOn', 'Enter a valid start date.');
    if (seriesEndsOn && !isValidDateStr(seriesEndsOn)) errors.add('seriesEndsOn', 'Enter a valid end date.');
    if (seriesStartsOn && seriesEndsOn && seriesEndsOn < seriesStartsOn) {
      errors.add('seriesEndsOn', 'Series end date cannot be before start date.');
    }

    const dropInPriceCents = input.dropInPriceCents ?? 0;
    if (!Number.isInteger(dropInPriceCents) || dropInPriceCents < 0) {
      errors.add('dropInPriceCents', 'Drop-in price must be a non-negative whole number of cents.');
    }
    const currency =
      input.currency !== undefined
        ? input.currency?.trim().toUpperCase() || null
        : dropInPriceCents > 0
          ? 'AUD'
          : 'AUD';
    if (currency !== null && !/^[A-Z]{3}$/.test(currency)) errors.add('currency', 'Use a valid 3-letter currency code.');

    const cancellationPolicySummary = (input.cancellationPolicySummary ?? '').trim();
    if (cancellationPolicySummary.length > EVENT_LIMITS.policySummaryMax) {
      errors.add('cancellationPolicySummary', `Keep this under ${EVENT_LIMITS.policySummaryMax} characters.`);
    }
    this.validateCoverImage(errors, 'coverUrl', input.coverUrl);

    errors.throwIfAny();

    const now = this.nowIso();
    const series: ClassSeries = {
      id: uid('cls'),
      hostId,
      categoryId: cat!.id,
      title,
      description,
      coverUrl: input.coverUrl ?? null,
      timezone,
      defaultDurationMinutes: input.defaultDurationMinutes,
      defaultCapacity,
      defaultLocation,
      defaultLeader,
      city,
      suburb,
      isRecurring: input.isRecurring,
      recurrenceFrequency,
      recurrenceInterval,
      seriesStartsOn,
      seriesEndsOn,
      dropInPriceCents,
      currency,
      acceptsClassPass: false,
      creditsRequired: null,
      cancellationPolicySummary,
      status: 'active',
      createdBy: user.id,
      createdAt: now,
      updatedAt: now,
    };

    this.db.classSeries.push(series);
    this.audit(hostId, user.id, 'class_series.created', series.title, series.isRecurring ? series.recurrenceFrequency : 'one-off', series.id);
    this.commit();
    return this.toClassSeriesView(series);
  }

  async updateClassSeries(hostId: ID, seriesId: ID, patch: UpdateClassSeriesInput): Promise<ClassSeriesView> {
    await this.network();
    const { user } = this.authorise(hostId, 'classes.manage');
    const series = this.db.classSeries.find((c) => c.id === seriesId && c.hostId === hostId);
    if (!series) throw new ApiError('not_found', "We couldn't find that class offering.");
    if (series.status === 'archived') throw new ApiError('conflict', 'Archived class offerings cannot be edited.');

    const errors = new FieldErrors();

    let nextCategoryId = series.categoryId;
    if (patch.categoryId !== undefined) {
      const cat = this.db.categories.find(
        (c) => c.id === patch.categoryId && c.isActive && (c.kindScope === 'class' || c.kindScope === 'both'),
      );
      if (!cat) errors.add('categoryId', 'Choose an active class category.');
      else nextCategoryId = cat.id;
    }

    const nextTitle = patch.title !== undefined ? patch.title.trim().replace(/\s+/g, ' ') : series.title;
    if (nextTitle.length < SCHEDULE_LIMITS.titleMin) errors.add('title', 'Enter a class name.');
    else if (nextTitle.length > SCHEDULE_LIMITS.titleMax) errors.add('title', `Keep this under ${SCHEDULE_LIMITS.titleMax} characters.`);

    const nextDescription = patch.description !== undefined ? patch.description.trim() : series.description;
    if (nextDescription.length > EVENT_LIMITS.descriptionMax) errors.add('description', `Keep this under ${EVENT_LIMITS.descriptionMax} characters.`);

    const nextTimezone = patch.timezone !== undefined ? patch.timezone.trim() : series.timezone;
    if (!isValidTimeZone(nextTimezone)) errors.add('timezone', 'Choose a valid IANA time zone.');

    const nextDuration = patch.defaultDurationMinutes ?? series.defaultDurationMinutes;
    if (!Number.isInteger(nextDuration) || nextDuration < SCHEDULE_LIMITS.durationMin || nextDuration > SCHEDULE_LIMITS.durationMax) {
      errors.add('defaultDurationMinutes', 'Choose a duration between 15 minutes and 10 hours.');
    }

    const nextCapacity = patch.defaultCapacity !== undefined ? patch.defaultCapacity : series.defaultCapacity;
    if (nextCapacity !== null && (!Number.isInteger(nextCapacity) || nextCapacity < 1 || nextCapacity > SCHEDULE_LIMITS.capacityMax)) {
      errors.add('defaultCapacity', `Capacity must be 1–${SCHEDULE_LIMITS.capacityMax}, or empty for unlimited.`);
    }

    const nextLocation = patch.defaultLocation !== undefined ? patch.defaultLocation.trim() : series.defaultLocation;
    const nextLeader = patch.defaultLeader !== undefined ? patch.defaultLeader.trim() : series.defaultLeader;
    const nextCity = patch.city !== undefined ? patch.city.trim() : series.city;
    const nextSuburb = patch.suburb !== undefined ? patch.suburb.trim() : series.suburb;
    if (nextLocation.length > SCHEDULE_LIMITS.textMax) errors.add('defaultLocation', `Keep this under ${SCHEDULE_LIMITS.textMax} characters.`);
    if (nextLeader.length > SCHEDULE_LIMITS.textMax) errors.add('defaultLeader', `Keep this under ${SCHEDULE_LIMITS.textMax} characters.`);
    if (nextCity.length > EVENT_LIMITS.placeMax) errors.add('city', `Keep this under ${EVENT_LIMITS.placeMax} characters.`);
    if (nextSuburb.length > EVENT_LIMITS.placeMax) errors.add('suburb', `Keep this under ${EVENT_LIMITS.placeMax} characters.`);

    const nextIsRecurring = patch.isRecurring ?? series.isRecurring;
    const nextFreq = nextIsRecurring ? (patch.recurrenceFrequency ?? series.recurrenceFrequency ?? 'weekly') : null;
    const nextInterval = nextIsRecurring ? (patch.recurrenceInterval ?? series.recurrenceInterval ?? 1) : null;
    if (nextIsRecurring) {
      if (!nextFreq || !RECURRENCE_FREQUENCIES.includes(nextFreq)) errors.add('recurrenceFrequency', 'Choose a valid frequency.');
      if (nextInterval === null || !Number.isInteger(nextInterval) || nextInterval < 1) errors.add('recurrenceInterval', 'Interval must be >= 1.');
    }

    const nextStartsOn = patch.seriesStartsOn === undefined ? series.seriesStartsOn : patch.seriesStartsOn?.trim() || null;
    const nextEndsOn = patch.seriesEndsOn === undefined ? series.seriesEndsOn : patch.seriesEndsOn?.trim() || null;
    if (nextStartsOn && !isValidDateStr(nextStartsOn)) errors.add('seriesStartsOn', 'Enter a valid start date.');
    if (nextEndsOn && !isValidDateStr(nextEndsOn)) errors.add('seriesEndsOn', 'Enter a valid end date.');
    if (nextStartsOn && nextEndsOn && nextEndsOn < nextStartsOn) errors.add('seriesEndsOn', 'Series end date cannot be before start date.');

    const nextPrice = patch.dropInPriceCents ?? series.dropInPriceCents;
    if (!Number.isInteger(nextPrice) || nextPrice < 0) errors.add('dropInPriceCents', 'Price must be non-negative whole cents.');
    const nextCurrency = patch.currency !== undefined ? patch.currency?.trim().toUpperCase() || null : series.currency;
    if (nextPrice > 0 && !nextCurrency) errors.add('currency', 'Paid classes require a currency.');

    if (patch.coverUrl !== undefined) this.validateCoverImage(errors, 'coverUrl', patch.coverUrl);

    errors.throwIfAny();

    const capacityChanged = nextCapacity !== series.defaultCapacity;
    const nowIso = this.nowIso();

    Object.assign(series, {
      categoryId: nextCategoryId,
      title: nextTitle,
      description: nextDescription,
      coverUrl: patch.coverUrl !== undefined ? patch.coverUrl : series.coverUrl,
      timezone: nextTimezone,
      defaultDurationMinutes: nextDuration,
      defaultCapacity: nextCapacity,
      defaultLocation: nextLocation,
      defaultLeader: nextLeader,
      city: nextCity,
      suburb: nextSuburb,
      isRecurring: nextIsRecurring,
      recurrenceFrequency: nextFreq,
      recurrenceInterval: nextInterval,
      seriesStartsOn: nextStartsOn,
      seriesEndsOn: nextEndsOn,
      dropInPriceCents: nextPrice,
      currency: nextCurrency,
      cancellationPolicySummary: patch.cancellationPolicySummary !== undefined ? patch.cancellationPolicySummary.trim() : series.cancellationPolicySummary,
      updatedAt: nowIso,
    });

    // Propagate updated default_capacity to future scheduled sessions without manual overrides (mirrors SQL trigger).
    if (capacityChanged) {
      const nowMs = this.clock().getTime();
      for (const cs of this.db.classSessions) {
        if (cs.classSeriesId === series.id && cs.status === 'scheduled' && cs.capacityOverride === null && Date.parse(cs.startsAt) > nowMs) {
          cs.effectiveCapacity = nextCapacity;
          cs.updatedAt = nowIso;
        }
      }
    }

    this.audit(hostId, user.id, 'class_series.updated', series.title, null, series.id);
    this.commit();
    return this.toClassSeriesView(series);
  }

  async setClassSeriesStatus(hostId: ID, seriesId: ID, status: ClassSeriesStatus): Promise<ClassSeriesView> {
    await this.network();
    const { user } = this.authorise(hostId, 'classes.manage');
    const series = this.db.classSeries.find((c) => c.id === seriesId && c.hostId === hostId);
    if (!series) throw new ApiError('not_found', "We couldn't find that class offering.");
    if (series.status === status) return this.toClassSeriesView(series);
    series.status = status;
    series.updatedAt = this.nowIso();
    this.audit(hostId, user.id, 'class_series.status_changed', series.title, status, series.id);
    this.commit();
    return this.toClassSeriesView(series);
  }

  async replaceClassRecurrenceSlots(hostId: ID, seriesId: ID, slots: RecurrenceSlotInput[]): Promise<ClassRecurrenceSlot[]> {
    await this.network();
    const { user } = this.authorise(hostId, 'classes.manage');
    const series = this.db.classSeries.find((c) => c.id === seriesId && c.hostId === hostId);
    if (!series) throw new ApiError('not_found', "We couldn't find that class offering.");
    if (series.status === 'archived') {
      throw new ApiError('conflict', 'Archived class offerings cannot modify recurrence slots.');
    }
    if (slots.length > 0 && !series.isRecurring) {
      throw new ApiError('validation', 'Enable recurring schedule on this class before adding weekday slots.');
    }

    const errors = new FieldErrors();
    const seen = new Set<string>();
    const prepared: Array<{
      dayOfWeek: number;
      localStartTime: string;
      durationMinutesOverride: number | null;
      locationOverride: string | null;
      leaderOverride: string | null;
    }> = [];

    slots.forEach((slot, idx) => {
      if (!Number.isInteger(slot.dayOfWeek) || slot.dayOfWeek < 0 || slot.dayOfWeek > 6) {
        errors.add(`slots.${idx}`, 'Choose a valid day of the week.');
      }
      if (!isValidTimeStr(slot.localStartTime)) {
        errors.add(`slots.${idx}`, 'Enter a valid local start time (HH:MM).');
      }
      const key = `${slot.dayOfWeek}|${slot.localStartTime.trim()}`;
      if (seen.has(key)) errors.add(`slots.${idx}`, 'Duplicate weekday and time slot.');
      seen.add(key);

      const dur = slot.durationMinutesOverride ?? null;
      if (dur !== null && (!Number.isInteger(dur) || dur < SCHEDULE_LIMITS.durationMin || dur > SCHEDULE_LIMITS.durationMax)) {
        errors.add(`slots.${idx}`, 'Slot duration must be between 15 minutes and 10 hours.');
      }
      const loc = slot.locationOverride?.trim() || null;
      const leader = slot.leaderOverride?.trim() || null;
      if (loc && loc.length > SCHEDULE_LIMITS.textMax) errors.add(`slots.${idx}`, `Keep location under ${SCHEDULE_LIMITS.textMax} characters.`);
      if (leader && leader.length > SCHEDULE_LIMITS.textMax) errors.add(`slots.${idx}`, `Keep leader under ${SCHEDULE_LIMITS.textMax} characters.`);

      prepared.push({
        dayOfWeek: slot.dayOfWeek,
        localStartTime: slot.localStartTime.trim(),
        durationMinutesOverride: dur,
        locationOverride: loc,
        leaderOverride: leader,
      });
    });

    errors.throwIfAny();

    const now = this.nowIso();
    // Preserve previous slot rows referenced by historical sessions; mark old active ones inactive.
    for (const existing of this.db.classRecurrenceSlots) {
      if (existing.classSeriesId === series.id && existing.isActive) {
        existing.isActive = false;
        existing.updatedAt = now;
      }
    }

    const created: ClassRecurrenceSlot[] = prepared.map((p) => {
      const row: ClassRecurrenceSlot = {
        id: uid('slt'),
        classSeriesId: series.id,
        dayOfWeek: p.dayOfWeek,
        localStartTime: p.localStartTime,
        durationMinutesOverride: p.durationMinutesOverride,
        locationOverride: p.locationOverride,
        leaderOverride: p.leaderOverride,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };
      this.db.classRecurrenceSlots.push(row);
      return row;
    });

    this.audit(hostId, user.id, 'class_slots.updated', series.title, `${created.length} slots`, series.id);
    this.commit();
    return created.map((s) => ({ ...s }));
  }

  async upsertClassRecurrenceSlot(
    hostId: ID,
    seriesId: ID,
    slot: RecurrenceSlotInput & { id?: ID },
  ): Promise<ClassRecurrenceSlot> {
    await this.network();
    const { user } = this.authorise(hostId, 'classes.manage');
    const series = this.db.classSeries.find((c) => c.id === seriesId && c.hostId === hostId);
    if (!series) throw new ApiError('not_found', "We couldn't find that class offering.");
    if (series.status === 'archived') {
      throw new ApiError('conflict', 'Archived class offerings cannot modify recurrence slots.');
    }
    if (!series.isRecurring) {
      throw new ApiError('validation', 'Enable recurring schedule on this class before adding or editing weekday slots.');
    }

    const errors = new FieldErrors();
    if (!Number.isInteger(slot.dayOfWeek) || slot.dayOfWeek < 0 || slot.dayOfWeek > 6) {
      errors.add('dayOfWeek', 'Choose a valid day of the week.');
    }
    const time = slot.localStartTime.trim();
    if (!isValidTimeStr(time)) errors.add('localStartTime', 'Enter a valid local start time (HH:MM).');
    const dur = slot.durationMinutesOverride ?? null;
    if (dur !== null && (!Number.isInteger(dur) || dur < SCHEDULE_LIMITS.durationMin || dur > SCHEDULE_LIMITS.durationMax)) {
      errors.add('durationMinutesOverride', 'Slot duration must be between 15 minutes and 10 hours.');
    }
    const loc = slot.locationOverride?.trim() || null;
    const leader = slot.leaderOverride?.trim() || null;
    if (loc && loc.length > SCHEDULE_LIMITS.textMax) errors.add('locationOverride', `Keep location under ${SCHEDULE_LIMITS.textMax} characters.`);
    if (leader && leader.length > SCHEDULE_LIMITS.textMax) errors.add('leaderOverride', `Keep leader under ${SCHEDULE_LIMITS.textMax} characters.`);
    errors.throwIfAny();

    const existing = slot.id
      ? this.db.classRecurrenceSlots.find((s) => s.id === slot.id && s.classSeriesId === series.id)
      : undefined;
    if (slot.id && !existing) throw new ApiError('not_found', "We couldn't find that recurrence slot.");
    if (existing && !existing.isActive) {
      throw new ApiError('conflict', 'Inactive recurrence slots cannot be edited; add a new active slot instead.');
    }

    const dup = this.db.classRecurrenceSlots.find(
      (s) =>
        s.classSeriesId === series.id &&
        s.isActive &&
        s.id !== existing?.id &&
        s.dayOfWeek === slot.dayOfWeek &&
        s.localStartTime === time,
    );
    if (dup) throw new ApiError('conflict', 'An active slot already exists for that weekday and start time.');

    const now = this.nowIso();
    let saved: ClassRecurrenceSlot;
    if (existing) {
      Object.assign(existing, {
        dayOfWeek: slot.dayOfWeek,
        localStartTime: time,
        durationMinutesOverride: dur,
        locationOverride: loc,
        leaderOverride: leader,
        updatedAt: now,
      });
      saved = existing;
    } else {
      saved = {
        id: uid('slt'),
        classSeriesId: series.id,
        dayOfWeek: slot.dayOfWeek,
        localStartTime: time,
        durationMinutesOverride: dur,
        locationOverride: loc,
        leaderOverride: leader,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };
      this.db.classRecurrenceSlots.push(saved);
    }

    this.audit(hostId, user.id, 'class_slot.upserted', series.title, `${slot.dayOfWeek} ${time}`, saved.id);
    this.commit();
    return { ...saved };
  }

  async deactivateClassRecurrenceSlot(hostId: ID, seriesId: ID, slotId: ID): Promise<ClassRecurrenceSlot> {
    await this.network();
    const { user } = this.authorise(hostId, 'classes.manage');
    const series = this.db.classSeries.find((c) => c.id === seriesId && c.hostId === hostId);
    if (!series) throw new ApiError('not_found', "We couldn't find that class offering.");
    if (series.status === 'archived') {
      throw new ApiError('conflict', 'Archived class offerings cannot modify recurrence slots.');
    }
    const existing = this.db.classRecurrenceSlots.find((s) => s.id === slotId && s.classSeriesId === series.id);
    if (!existing) throw new ApiError('not_found', "We couldn't find that recurrence slot.");
    if (!existing.isActive) return { ...existing };

    existing.isActive = false;
    existing.updatedAt = this.nowIso();
    this.audit(hostId, user.id, 'class_slot.deactivated', series.title, `${existing.dayOfWeek} ${existing.localStartTime}`, existing.id);
    this.commit();
    return { ...existing };
  }

  async generateClassSessions(
    hostId: ID,
    seriesId: ID,
    range: { fromDate: string; untilDate: string },
  ): Promise<GenerateSessionsResult> {
    await this.network();
    const { user } = this.authoriseAny(hostId, ['classes.manage', 'schedule.manage']);
    const series = this.db.classSeries.find((c) => c.id === seriesId && c.hostId === hostId);
    if (!series) throw new ApiError('not_found', "We couldn't find that class offering.");
    if (series.status !== 'active') {
      throw new ApiError('conflict', 'Only active class series can generate upcoming sessions. Resume the class first.');
    }
    if (!series.isRecurring) {
      throw new ApiError('validation', 'Enable a recurring schedule on this class before generating sessions.');
    }

    const fromDate = range.fromDate.trim();
    const untilDate = range.untilDate.trim();
    if (!isValidDateStr(fromDate) || !isValidDateStr(untilDate) || untilDate < fromDate) {
      throw new ApiError('validation', 'End date must be on or after start date.', { untilDate: 'Choose a valid date range.' });
    }
    const span = diffDaysDateStr(fromDate, untilDate);
    if (span > 366) {
      throw new ApiError('validation', 'Generate at most 366 days of sessions at a time.', { untilDate: 'Use a range of 366 days or less.' });
    }

    const activeSlots = this.db.classRecurrenceSlots
      .filter((sl) => sl.classSeriesId === series.id && sl.isActive)
      .sort((a, b) => a.localStartTime.localeCompare(b.localStartTime) || a.id.localeCompare(b.id));
    if (activeSlots.length === 0) {
      throw new ApiError('validation', 'Add at least one weekly time slot before generating sessions.');
    }

    const effectiveStart = series.seriesStartsOn && series.seriesStartsOn > fromDate ? series.seriesStartsOn : fromDate;
    const effectiveEnd = series.seriesEndsOn && series.seriesEndsOn < untilDate ? series.seriesEndsOn : untilDate;
    if (effectiveEnd < effectiveStart) {
      return { created: [], skippedCount: 0 };
    }

    const anchorDate = series.seriesStartsOn ?? fromDate;
    const anchorParts = anchorDate.split('-').map(Number);
    const baseInterval = Math.max(1, series.recurrenceInterval ?? 1);
    const weekStep = series.recurrenceFrequency === 'biweekly' ? 2 * baseInterval : baseInterval;

    const existingStarts = new Set(
      this.db.classSessions.filter((cs) => cs.classSeriesId === series.id).map((cs) => Date.parse(cs.startsAt)),
    );

    const created: ClassSession[] = [];
    let skippedCount = 0;
    const now = this.nowIso();
    const totalDays = diffDaysDateStr(effectiveStart, effectiveEnd);

    for (let offset = 0; offset <= totalDays; offset++) {
      const dStr = addDaysDateStr(effectiveStart, offset);
      let matchesCadence = false;

      if (series.recurrenceFrequency === 'weekly' || series.recurrenceFrequency === 'biweekly') {
        const diff = diffDaysDateStr(anchorDate, dStr);
        const weekIdx = Math.floor(diff / 7);
        matchesCadence = weekIdx >= 0 && weekIdx % weekStep === 0;
      } else if (series.recurrenceFrequency === 'monthly') {
        const [y, m, d] = dStr.split('-').map(Number);
        const monthsDiff = (y - anchorParts[0]) * 12 + (m - anchorParts[1]);
        const targetWeekOfMonth = Math.floor((anchorParts[2] - 1) / 7);
        const curWeekOfMonth = Math.floor((d - 1) / 7);
        matchesCadence = monthsDiff >= 0 && monthsDiff % baseInterval === 0 && curWeekOfMonth === targetWeekOfMonth;
      }

      if (!matchesCadence) continue;

      const dow = weekdayOfDateStr(dStr);
      for (const slot of activeSlots) {
        if (slot.dayOfWeek !== dow) continue;
        const startsAt = localDateTimeToUtcIso(dStr, slot.localStartTime, series.timezone);
        const startsMs = Date.parse(startsAt);
        if (existingStarts.has(startsMs)) {
          skippedCount += 1;
          continue;
        }
        existingStarts.add(startsMs);

        const durationMinutes = slot.durationMinutesOverride ?? series.defaultDurationMinutes;
        const session: ClassSession = {
          id: uid('ses'),
          classSeriesId: series.id,
          hostId,
          recurrenceSlotId: slot.id,
          startsAt,
          durationMinutes,
          endsAt: new Date(startsMs + durationMinutes * 60_000).toISOString(),
          capacityOverride: null,
          effectiveCapacity: series.defaultCapacity,
          spotsAllocated: 0,
          locationOverride: slot.locationOverride,
          leaderOverride: slot.leaderOverride,
          dropInPriceOverrideCents: null,
          status: 'scheduled',
          cancellationReason: null,
          cancelledAt: null,
          createdBy: user.id,
          createdAt: now,
          updatedAt: now,
        };
        this.db.classSessions.push(session);
        created.push({ ...session });
      }
    }

    if (created.length > 0) {
      this.audit(hostId, user.id, 'class_sessions.generated', series.title, `${created.length} sessions`, series.id);
      this.commit();
    }

    return { created, skippedCount };
  }

  async createClassSession(hostId: ID, seriesId: ID, input: CreateClassSessionInput): Promise<ClassSession> {
    await this.network();
    const { user } = this.authoriseAny(hostId, ['classes.manage', 'schedule.manage']);
    const series = this.db.classSeries.find((c) => c.id === seriesId && c.hostId === hostId);
    if (!series) throw new ApiError('not_found', "We couldn't find that class offering.");
    if (series.status !== 'active') throw new ApiError('conflict', 'Resume this class offering before adding sessions.');

    const errors = new FieldErrors();
    const startsMs = Date.parse(input.startsAt);
    if (Number.isNaN(startsMs)) errors.add('startsAt', 'Enter a valid start date and time.');

    const durationMinutes = input.durationMinutes ?? series.defaultDurationMinutes;
    if (!Number.isInteger(durationMinutes) || durationMinutes < SCHEDULE_LIMITS.durationMin || durationMinutes > SCHEDULE_LIMITS.durationMax) {
      errors.add('durationMinutes', 'Duration must be between 15 minutes and 10 hours.');
    }

    const capacityOverride = input.capacityOverride === undefined ? null : input.capacityOverride;
    if (capacityOverride !== null && (!Number.isInteger(capacityOverride) || capacityOverride < 1 || capacityOverride > SCHEDULE_LIMITS.capacityMax)) {
      errors.add('capacityOverride', `Capacity must be 1–${SCHEDULE_LIMITS.capacityMax}.`);
    }

    const dropInPriceOverrideCents = input.dropInPriceOverrideCents === undefined ? null : input.dropInPriceOverrideCents;
    if (dropInPriceOverrideCents !== null && (!Number.isInteger(dropInPriceOverrideCents) || dropInPriceOverrideCents < 0)) {
      errors.add('dropInPriceOverrideCents', 'Price override must be a non-negative whole number of cents.');
    }

    const locationOverride = input.locationOverride?.trim() || null;
    const leaderOverride = input.leaderOverride?.trim() || null;
    if (locationOverride && locationOverride.length > SCHEDULE_LIMITS.textMax) {
      errors.add('locationOverride', `Keep this under ${SCHEDULE_LIMITS.textMax} characters.`);
    }
    if (leaderOverride && leaderOverride.length > SCHEDULE_LIMITS.textMax) {
      errors.add('leaderOverride', `Keep this under ${SCHEDULE_LIMITS.textMax} characters.`);
    }
    errors.throwIfAny();

    if (this.db.classSessions.some((cs) => cs.classSeriesId === series.id && Date.parse(cs.startsAt) === startsMs)) {
      throw new ApiError('conflict', 'A session for this class is already scheduled at that start time.');
    }

    const now = this.nowIso();
    const session: ClassSession = {
      id: uid('ses'),
      classSeriesId: series.id,
      hostId,
      recurrenceSlotId: null,
      startsAt: new Date(startsMs).toISOString(),
      durationMinutes,
      endsAt: new Date(startsMs + durationMinutes * 60_000).toISOString(),
      capacityOverride,
      effectiveCapacity: capacityOverride ?? series.defaultCapacity,
      spotsAllocated: 0,
      locationOverride,
      leaderOverride,
      dropInPriceOverrideCents,
      status: 'scheduled',
      cancellationReason: null,
      cancelledAt: null,
      createdBy: user.id,
      createdAt: now,
      updatedAt: now,
    };

    this.db.classSessions.push(session);
    this.audit(hostId, user.id, 'class_session.created', series.title, session.startsAt, session.id);
    this.commit();
    return { ...session };
  }

  async updateClassSession(hostId: ID, sessionId: ID, patch: UpdateClassSessionInput): Promise<ClassSession> {
    await this.network();
    const { user } = this.authoriseAny(hostId, ['classes.manage', 'schedule.manage']);
    const session = this.db.classSessions.find((cs) => cs.id === sessionId && cs.hostId === hostId);
    if (!session) throw new ApiError('not_found', "We couldn't find that class session.");
    if (session.status === 'cancelled' || session.status === 'completed') {
      throw new ApiError('conflict', 'Cancelled or completed sessions cannot be edited.');
    }
    const series = this.db.classSeries.find((s) => s.id === session.classSeriesId);
    if (!series) throw new ApiError('not_found', "We couldn't find that class offering.");

    const errors = new FieldErrors();
    const startsMs = Date.parse(patch.startsAt !== undefined ? patch.startsAt : session.startsAt);
    if (Number.isNaN(startsMs)) errors.add('startsAt', 'Enter a valid start date and time.');

    const durationMinutes = patch.durationMinutes ?? session.durationMinutes;
    if (!Number.isInteger(durationMinutes) || durationMinutes < SCHEDULE_LIMITS.durationMin || durationMinutes > SCHEDULE_LIMITS.durationMax) {
      errors.add('durationMinutes', 'Duration must be between 15 minutes and 10 hours.');
    }

    const capacityOverride = patch.capacityOverride === undefined ? session.capacityOverride : patch.capacityOverride;
    if (capacityOverride !== null) {
      if (!Number.isInteger(capacityOverride) || capacityOverride < 1 || capacityOverride > SCHEDULE_LIMITS.capacityMax) {
        errors.add('capacityOverride', `Capacity must be 1–${SCHEDULE_LIMITS.capacityMax}.`);
      } else if (capacityOverride < session.spotsAllocated) {
        errors.add('capacityOverride', `Capacity cannot be below already allocated spots (${session.spotsAllocated}).`);
      }
    }

    const dropInPriceOverrideCents =
      patch.dropInPriceOverrideCents === undefined ? session.dropInPriceOverrideCents : patch.dropInPriceOverrideCents;
    if (dropInPriceOverrideCents !== null && (!Number.isInteger(dropInPriceOverrideCents) || dropInPriceOverrideCents < 0)) {
      errors.add('dropInPriceOverrideCents', 'Price override must be non-negative whole cents.');
    }

    const locationOverride =
      patch.locationOverride === undefined ? session.locationOverride : patch.locationOverride?.trim() || null;
    const leaderOverride =
      patch.leaderOverride === undefined ? session.leaderOverride : patch.leaderOverride?.trim() || null;
    if (locationOverride && locationOverride.length > SCHEDULE_LIMITS.textMax) {
      errors.add('locationOverride', `Keep this under ${SCHEDULE_LIMITS.textMax} characters.`);
    }
    if (leaderOverride && leaderOverride.length > SCHEDULE_LIMITS.textMax) {
      errors.add('leaderOverride', `Keep this under ${SCHEDULE_LIMITS.textMax} characters.`);
    }

    errors.throwIfAny();

    if (
      patch.startsAt !== undefined &&
      this.db.classSessions.some((cs) => cs.classSeriesId === series.id && cs.id !== session.id && Date.parse(cs.startsAt) === startsMs)
    ) {
      throw new ApiError('conflict', 'Another session for this class is already scheduled at that start time.');
    }

    Object.assign(session, {
      startsAt: new Date(startsMs).toISOString(),
      durationMinutes,
      endsAt: new Date(startsMs + durationMinutes * 60_000).toISOString(),
      capacityOverride,
      effectiveCapacity: capacityOverride ?? series.defaultCapacity,
      locationOverride,
      leaderOverride,
      dropInPriceOverrideCents,
      updatedAt: this.nowIso(),
    });

    this.audit(hostId, user.id, 'class_session.updated', series.title, session.startsAt, session.id);
    this.commit();
    return { ...session };
  }

  async cancelClassSession(hostId: ID, sessionId: ID, reason?: string): Promise<ClassSession> {
    await this.network();
    const { user } = this.authoriseAny(hostId, ['classes.manage', 'schedule.manage']);
    const session = this.db.classSessions.find((cs) => cs.id === sessionId && cs.hostId === hostId);
    if (!session) throw new ApiError('not_found', "We couldn't find that class session.");
    if (session.status === 'cancelled') throw new ApiError('conflict', 'This session is already cancelled.');
    if (Date.parse(session.startsAt) <= this.clock().getTime()) {
      throw new ApiError('conflict', 'This session has already started.');
    }

    const now = this.nowIso();
    const series = this.db.classSeries.find((s) => s.id === session.classSeriesId);
    session.status = 'cancelled';
    session.cancelledAt = now;
    session.cancellationReason = reason?.trim() || null;
    session.updatedAt = now;
    this.audit(hostId, user.id, 'class_session.cancelled', series?.title ?? 'Class', session.cancellationReason ?? session.startsAt, session.id);
    this.commit();
    return { ...session };
  }

  // ─── Unified Schedule Projections (Canonical Single Model) ──────────────────

  private eventPriceSummary(eventId: ID): string {
    const active = this.db.eventTicketTypes.filter((t) => t.eventId === eventId && t.isActive);
    if (active.length === 0) return 'No active tickets';
    const min = Math.min(...active.map((t) => t.priceCents));
    const max = Math.max(...active.map((t) => t.priceCents));
    const currency = active[0].currency ?? 'AUD';
    if (max === 0) return 'Free';
    if (min === 0) return `Free – ${formatMoneyCents(max, currency)}`;
    return active.length > 1 && max > min ? `From ${formatMoneyCents(min, currency)}` : formatMoneyCents(min, currency);
  }

  private toScheduleItemFromEvent(ev: EventRecord): ScheduleItemView {
    const cat = this.categoryById(ev.categoryId);
    const dur = Math.max(1, Math.round((Date.parse(ev.endsAt) - Date.parse(ev.startsAt)) / 60_000));
    const location = [ev.venueName, ev.suburb || ev.city].filter(Boolean).join(', ');
    return {
      id: ev.id,
      sourceKind: 'event',
      sourceId: ev.id,
      parentSeriesId: null,
      title: ev.title,
      categoryName: cat.name,
      startsAt: ev.startsAt,
      endsAt: ev.endsAt,
      durationMinutes: dur,
      timezone: ev.timezone,
      location,
      city: ev.city,
      suburb: ev.suburb,
      leader: ev.organizerName,
      coverUrl: ev.coverUrl,
      capacity: ev.overallCapacity,
      spotsAllocated: ev.totalAllocated,
      status: ev.status,
      cancellationReason: ev.cancellationReason,
      priceSummary: this.eventPriceSummary(ev.id),
      isRecurringInstance: false,
    };
  }

  private toScheduleItemFromSession(cs: ClassSession, series: ClassSeries): ScheduleItemView {
    const cat = this.categoryById(series.categoryId);
    const price = cs.dropInPriceOverrideCents ?? series.dropInPriceCents;
    return {
      id: cs.id,
      sourceKind: 'class_session',
      sourceId: cs.id,
      parentSeriesId: series.id,
      title: series.title,
      categoryName: cat.name,
      startsAt: cs.startsAt,
      endsAt: cs.endsAt,
      durationMinutes: cs.durationMinutes,
      timezone: series.timezone,
      location: cs.locationOverride ?? series.defaultLocation,
      city: series.city,
      suburb: series.suburb,
      leader: cs.leaderOverride ?? series.defaultLeader,
      coverUrl: series.coverUrl,
      capacity: cs.effectiveCapacity,
      spotsAllocated: cs.spotsAllocated,
      status: cs.status,
      cancellationReason: cs.cancellationReason,
      priceSummary: formatMoneyCents(price, series.currency ?? 'AUD'),
      isRecurringInstance: cs.recurrenceSlotId !== null,
    };
  }

  async listHostSchedule(hostId: ID): Promise<ScheduleItemView[]> {
    await this.network();
    this.authorise(hostId, 'workspace.view');
    const seriesById = new Map(this.db.classSeries.filter((s) => s.hostId === hostId).map((s) => [s.id, s]));
    const items: ScheduleItemView[] = [];

    for (const ev of this.db.events) {
      if (ev.hostId === hostId) items.push(this.toScheduleItemFromEvent(ev));
    }
    for (const cs of this.db.classSessions) {
      if (cs.hostId !== hostId) continue;
      const series = seriesById.get(cs.classSeriesId);
      if (series) items.push(this.toScheduleItemFromSession(cs, series));
    }

    return items.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  }

  async listPublicHostSchedule(handle: string): Promise<PublicScheduleItemView[]> {
    await this.network();
    const host = this.hostByHandle(handle);
    if (!host) throw new ApiError('not_found', "We couldn't find that host.");
    const nowMs = this.clock().getTime();
    const seriesById = new Map(
      this.db.classSeries.filter((s) => s.hostId === host.id && s.status === 'active').map((s) => [s.id, s]),
    );

    const out: PublicScheduleItemView[] = [];
    for (const ev of this.db.events) {
      if (ev.hostId !== host.id || ev.status !== 'published' || Date.parse(ev.endsAt) <= nowMs) continue;
      const view = this.toScheduleItemFromEvent(ev);
      out.push({
        id: view.id,
        sourceKind: 'event',
        sourceId: view.sourceId,
        parentSeriesId: null,
        title: view.title,
        categoryName: view.categoryName,
        startsAt: view.startsAt,
        endsAt: view.endsAt,
        durationMinutes: view.durationMinutes,
        timezone: view.timezone,
        location: view.location,
        city: view.city,
        suburb: view.suburb,
        leader: view.leader,
        coverUrl: view.coverUrl,
        capacity: view.capacity,
        priceSummary: view.priceSummary,
        status: 'published',
      });
    }

    for (const cs of this.db.classSessions) {
      if (cs.hostId !== host.id || cs.status !== 'scheduled' || Date.parse(cs.endsAt) <= nowMs) continue;
      const series = seriesById.get(cs.classSeriesId);
      if (!series) continue;
      const view = this.toScheduleItemFromSession(cs, series);
      out.push({
        id: view.id,
        sourceKind: 'class_session',
        sourceId: view.sourceId,
        parentSeriesId: view.parentSeriesId,
        title: view.title,
        categoryName: view.categoryName,
        startsAt: view.startsAt,
        endsAt: view.endsAt,
        durationMinutes: view.durationMinutes,
        timezone: view.timezone,
        location: view.location,
        city: view.city,
        suburb: view.suburb,
        leader: view.leader,
        coverUrl: view.coverUrl,
        capacity: view.capacity,
        priceSummary: view.priceSummary,
        status: 'scheduled',
      });
    }

    return out.sort((a, b) => a.startsAt.localeCompare(b.startsAt)).slice(0, 150);
  }

  // ─── Module 1 Schedule Adapter Methods (projected over single canonical model) ─

  private toLegacyActivityViewFromItem(item: ScheduleItemView): ActivityView {
    return {
      id: item.sourceId,
      kind: item.sourceKind === 'event' ? 'event' : 'class',
      title: item.title,
      startsAt: item.startsAt,
      durationMinutes: item.durationMinutes,
      capacity: item.capacity,
      spotsTaken: item.spotsAllocated,
      location: item.location,
      leader: item.leader,
      imageUrl: item.coverUrl,
      status: item.status === 'cancelled' ? 'cancelled' : 'scheduled',
      createdAt: item.startsAt,
    };
  }

  /** Public, unauthenticated upcoming schedule for a host (published events & scheduled active-series sessions). */
  async listPublicSchedule(handle: string): Promise<ActivityView[]> {
    const items = await this.listPublicHostSchedule(handle);
    return items.map((item) => ({
      id: item.sourceId,
      kind: item.sourceKind === 'event' ? 'event' : 'class',
      title: item.title,
      startsAt: item.startsAt,
      durationMinutes: item.durationMinutes,
      capacity: item.capacity,
      spotsTaken: 0,
      location: item.location,
      leader: item.leader,
      imageUrl: item.coverUrl,
      status: 'scheduled',
      createdAt: item.startsAt,
    }));
  }

  async listSchedule(hostId: ID): Promise<ActivityView[]> {
    const items = await this.listHostSchedule(hostId);
    const startOfToday = new Date(this.clock());
    startOfToday.setHours(0, 0, 0, 0);
    return items
      .filter((i) => Date.parse(i.startsAt) >= startOfToday.getTime())
      .map((i) => this.toLegacyActivityViewFromItem(i));
  }

  async scheduleActivity(hostId: ID, input: ScheduleInput): Promise<ActivityView> {
    await this.network();
    const { user, host } = this.authorise(hostId, 'schedule.manage');
    const L = SCHEDULE_LIMITS;
    const errors = new FieldErrors();

    const allowedKinds: readonly ActivityKind[] =
      host.activityFocus === 'classes' ? ['class'] : host.activityFocus === 'events' ? ['event'] : ACTIVITY_KINDS;
    if (!allowedKinds.includes(input.kind)) errors.add('kind', `${host.name} is set up for ${host.activityFocus} only. Change that in Settings first.`);

    const title = input.title.trim().replace(/\s+/g, ' ');
    if (title.length < L.titleMin) errors.add('title', 'Give it a name.');
    else if (title.length > L.titleMax) errors.add('title', `Keep the name under ${L.titleMax} characters.`);

    const tz = host.timezone ?? 'Australia/Melbourne';
    let startsIso = '';
    if (!isValidDateStr(input.date) || !isValidTimeStr(input.time)) {
      errors.add('date', 'Choose a date and start time.');
    } else {
      startsIso = localDateTimeToUtcIso(input.date, input.time, tz);
      const startMs = Date.parse(startsIso);
      const now = this.clock().getTime();
      if (startMs <= now) errors.add('date', 'Choose a time in the future.');
      else if (startMs > now + L.daysAhead * 86_400_000) errors.add('date', 'You can schedule up to a year ahead.');
    }

    if (!Number.isInteger(input.durationMinutes) || input.durationMinutes < L.durationMin || input.durationMinutes > L.durationMax) {
      errors.add('durationMinutes', 'Choose a length between 15 minutes and 10 hours.');
    }
    if (input.capacity !== null && (!Number.isInteger(input.capacity) || input.capacity < 1 || input.capacity > L.capacityMax)) {
      errors.add('capacity', `Enter a number from 1 to ${L.capacityMax}, or leave it empty for no limit.`);
    }
    const location = input.location.trim();
    const leader = input.leader.trim();
    if (location.length > L.textMax) errors.add('location', `Keep this under ${L.textMax} characters.`);
    if (leader.length > L.textMax) errors.add('leader', `Keep this under ${L.textMax} characters.`);
    if (input.imageUrl !== undefined && input.imageUrl !== null) {
      if (!input.imageUrl.startsWith('data:image/') || input.imageUrl.length > LIMITS.imageChars) {
        errors.add('imageUrl', 'That image could not be used. Try a smaller PNG or JPG.');
      }
    }
    errors.throwIfAny();

    const nowIso = this.nowIso();
    const endsIso = new Date(Date.parse(startsIso) + input.durationMinutes * 60_000).toISOString();

    if (input.kind === 'event') {
      const cat = this.db.categories.find((c) => c.kindScope === 'event' || c.kindScope === 'both') ?? this.db.categories[0];
      const ev: EventRecord = {
        id: uid('evt'),
        hostId,
        categoryId: cat.id,
        title,
        description: '',
        coverUrl: input.imageUrl ?? host.coverUrl ?? null,
        startsAt: startsIso,
        endsAt: endsIso,
        timezone: tz,
        city: host.city,
        suburb: host.suburb,
        venueName: location,
        streetAddress: '',
        organizerName: leader,
        overallCapacity: input.capacity,
        totalAllocated: 0,
        status: 'published',
        cancellationReason: null,
        cancelledAt: null,
        createdBy: user.id,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.db.events.push(ev);
      this.db.eventTicketTypes.push({
        id: uid('tkt'),
        eventId: ev.id,
        name: 'General Admission',
        description: '',
        sortOrder: 0,
        priceCents: 0,
        currency: 'AUD',
        earlyBirdPriceCents: null,
        earlyBirdStartsAt: null,
        earlyBirdEndsAt: null,
        earlyBirdMaxQuantity: null,
        capacity: input.capacity,
        quantityAllocated: 0,
        minPerOrder: 1,
        maxPerOrder: null,
        salesStartAt: null,
        salesEndAt: null,
        isActive: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      this.audit(hostId, user.id, 'activity.scheduled', title, startsIso, ev.id);
      this.commit();
      return this.toLegacyActivityViewFromItem(this.toScheduleItemFromEvent(ev));
    }

    let series = this.db.classSeries.find((s) => s.hostId === hostId && s.title.toLowerCase() === title.toLowerCase());
    if (!series) {
      const cat = this.db.categories.find((c) => c.kindScope === 'class' || c.kindScope === 'both') ?? this.db.categories[0];
      series = {
        id: uid('cls'),
        hostId,
        categoryId: cat.id,
        title,
        description: '',
        coverUrl: input.imageUrl ?? host.coverUrl ?? null,
        timezone: tz,
        defaultDurationMinutes: input.durationMinutes,
        defaultCapacity: input.capacity,
        defaultLocation: location,
        defaultLeader: leader,
        city: host.city,
        suburb: host.suburb,
        isRecurring: false,
        recurrenceFrequency: null,
        recurrenceInterval: null,
        seriesStartsOn: null,
        seriesEndsOn: null,
        dropInPriceCents: 0,
        currency: 'AUD',
        acceptsClassPass: false,
        creditsRequired: null,
        cancellationPolicySummary: '',
        status: 'active',
        createdBy: user.id,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.db.classSeries.push(series);
    }

    const session: ClassSession = {
      id: uid('ses'),
      classSeriesId: series.id,
      hostId,
      recurrenceSlotId: null,
      startsAt: startsIso,
      durationMinutes: input.durationMinutes,
      endsAt: endsIso,
      capacityOverride: input.capacity,
      effectiveCapacity: input.capacity,
      spotsAllocated: 0,
      locationOverride: location || null,
      leaderOverride: leader || null,
      dropInPriceOverrideCents: null,
      status: 'scheduled',
      cancellationReason: null,
      cancelledAt: null,
      createdBy: user.id,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.db.classSessions.push(session);
    this.audit(hostId, user.id, 'activity.scheduled', title, startsIso, session.id);
    this.commit();
    return this.toLegacyActivityViewFromItem(this.toScheduleItemFromSession(session, series));
  }

  async cancelActivity(hostId: ID, activityId: ID): Promise<ActivityView> {
    await this.network();
    const { user } = this.authorise(hostId, 'schedule.manage');
    const session = this.db.classSessions.find((cs) => cs.id === activityId && cs.hostId === hostId);
    if (session) {
      if (session.status === 'cancelled') throw new ApiError('conflict', 'This session is already cancelled.');
      if (Date.parse(session.startsAt) <= this.clock().getTime()) throw new ApiError('conflict', 'This session has already started.');
      session.status = 'cancelled';
      session.cancelledAt = this.nowIso();
      session.updatedAt = session.cancelledAt;
      const series = this.db.classSeries.find((s) => s.id === session.classSeriesId)!;
      this.audit(hostId, user.id, 'activity.cancelled', series.title, session.startsAt, session.id);
      this.commit();
      return this.toLegacyActivityViewFromItem(this.toScheduleItemFromSession(session, series));
    }

    const ev = this.db.events.find((e) => e.id === activityId && e.hostId === hostId);
    if (!ev) throw new ApiError('not_found', "We couldn't find that session.");
    if (ev.status === 'cancelled') throw new ApiError('conflict', 'This session is already cancelled.');
    if (Date.parse(ev.startsAt) <= this.clock().getTime()) throw new ApiError('conflict', 'This session has already started.');
    ev.status = 'cancelled';
    ev.cancelledAt = this.nowIso();
    ev.updatedAt = ev.cancelledAt;
    this.audit(hostId, user.id, 'activity.cancelled', ev.title, ev.startsAt, ev.id);
    this.commit();
    return this.toLegacyActivityViewFromItem(this.toScheduleItemFromEvent(ev));
  }

  // ─── Invitations (invitee side) ────────────────────────────────────────────

  async listMyInvitations(): Promise<MyInvitation[]> {
    await this.network();
    const user = this.requireUser();
    return this.db.invitations
      .filter((i) => i.email === user.email && this.effectiveStatus(i) === 'pending')
      .flatMap((i) => {
        const host = this.db.hosts.find((h) => h.id === i.hostId);
        if (!host) return [];
        return [{ token: i.token, role: i.role, host: this.summary(host), invitedByName: this.nameOf(i.invitedBy), createdAt: i.createdAt, expiresAt: i.expiresAt }];
      });
  }

  /** Reviewing an invitation never grants access. Details are only shown to the invited email. */
  async reviewInvitation(token: string): Promise<InvitationReview> {
    await this.network();
    const user = this.requireUser();
    const inv = this.findInvitation(token);
    if (inv.email !== user.email) return { kind: 'email_mismatch', maskedEmail: maskEmail(inv.email) };
    const host = this.db.hosts.find((h) => h.id === inv.hostId);
    if (!host) throw new ApiError('not_found', "This invitation link isn't valid.");
    const existing = this.liveMembership(host.id, user.id);
    return {
      kind: 'ok',
      status: this.effectiveStatus(inv),
      role: inv.role,
      host: this.summary(host),
      invitedByName: this.nameOf(inv.invitedBy),
      createdAt: inv.createdAt,
      expiresAt: inv.expiresAt,
      existingMembership: existing ? (existing.status as 'active' | 'suspended') : null,
    };
  }

  private assertCanRespond(inv: Invitation, user: UserRecord) {
    if (inv.email !== user.email) {
      throw new ApiError('forbidden', 'This invitation was sent to a different email address.');
    }
    const status = this.effectiveStatus(inv);
    if (status !== 'pending') throw new ApiError(status === 'expired' ? 'expired' : 'conflict', INVITE_STATUS_MESSAGES[status]);
  }

  async acceptInvitation(token: string): Promise<HostSummary> {
    await this.network();
    const user = this.requireUser();
    const inv = this.findInvitation(token);
    this.assertCanRespond(inv, user);
    const host = this.db.hosts.find((h) => h.id === inv.hostId);
    if (!host) throw new ApiError('not_found', "This invitation link isn't valid.");
    const existing = this.liveMembership(host.id, user.id);
    if (existing?.status === 'active') throw new ApiError('conflict', "You're already a member of this host.");
    if (existing?.status === 'suspended') {
      throw new ApiError('forbidden', 'Your access to this host is suspended. Contact the host Owner.');
    }
    const now = this.nowIso();
    this.db.memberships.push({
      id: uid('mem'),
      hostId: host.id,
      userId: user.id,
      role: inv.role,
      status: 'active',
      invitedBy: inv.invitedBy,
      createdAt: now,
      updatedAt: now,
    });
    inv.status = 'accepted';
    inv.respondedAt = now;
    inv.respondedBy = user.id;
    this.audit(host.id, user.id, 'invitation.accepted', this.nameOf(user.id), inv.role);
    this.commit();
    return this.summary(host);
  }

  async declineInvitation(token: string): Promise<void> {
    await this.network();
    const user = this.requireUser();
    const inv = this.findInvitation(token);
    this.assertCanRespond(inv, user);
    inv.status = 'declined';
    inv.respondedAt = this.nowIso();
    inv.respondedBy = user.id;
    this.audit(inv.hostId, user.id, 'invitation.declined', this.nameOf(user.id));
    this.commit();
  }

  // ─── Demo utilities ────────────────────────────────────────────────────────

  async listOutbox(): Promise<OutboxEmail[]> {
    return this.db.outbox.map((e) => ({ ...e }));
  }

  async resetDemo(): Promise<void> {
    this.db = createSeed(this.clock());
    this.commit();
    this.setSession(null);
  }
}

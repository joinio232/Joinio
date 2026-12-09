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
import { createSeed, DB_VERSION, demoHash } from './seed';
import {
  ACTIVITY_FOCUS,
  ACTIVITY_KINDS,
  HOST_COLORS,
  HOST_TYPES,
  INVITABLE_ROLES,
  type Activity,
  type ActivityFocus,
  type ActivityKind,
  type ActivityView,
  type AuditAction,
  type AuditView,
  type Database,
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
  type SessionUser,
  type TeamMember,
  type UserRecord,
  type Workspace,
} from './types';
import { ROLE_LABELS } from '../labels';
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
  activityFocus: ActivityFocus;
  city?: string;
  suburb?: string;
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
}
export const SCHEDULE_LIMITS = { titleMin: 2, titleMax: 80, durationMin: 15, durationMax: 600, capacityMax: 1000, textMax: 80, daysAhead: 365 };

export interface HostSettingsPatch {
  hostType?: HostType;
  activityFocus?: ActivityFocus;
  color?: HostColor;
}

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
        const parsed = JSON.parse(raw) as Database;
        if (parsed.version === DB_VERSION) return parsed;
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

  private audit(hostId: ID, actorId: ID, action: AuditAction, subject: string, detail: string | null = null) {
    this.db.audit.push({ id: uid('aud'), hostId, actorId, action, subject, detail, createdAt: this.nowIso() });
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
    if (city.length > LIMITS.place) errors.add('city', `Keep this under ${LIMITS.place} characters.`);
    if (suburb.length > LIMITS.place) errors.add('suburb', `Keep this under ${LIMITS.place} characters.`);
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
    Object.assign(host, {
      ...(patch.hostType ? { hostType: patch.hostType } : {}),
      ...(patch.activityFocus ? { activityFocus: patch.activityFocus } : {}),
      ...(patch.color ? { color: patch.color } : {}),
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
      .map((a) => ({ id: a.id, actorName: this.nameOf(a.actorId), action: a.action, subject: a.subject, detail: a.detail, createdAt: a.createdAt }));
  }

  // ─── Schedule ──────────────────────────────────────────────────────────────

  private activityView(a: Activity): ActivityView {
    const { hostId: _hostId, createdBy: _createdBy, ...view } = a;
    return view;
  }

  private endsAt(a: Activity) {
    return Date.parse(a.startsAt) + a.durationMinutes * 60_000;
  }

  /** Public timetable: anything not yet finished, cancelled sessions included so regulars see them. */
  async listPublicSchedule(handle: string): Promise<ActivityView[]> {
    await this.network();
    const host = this.hostByHandle(handle);
    if (!host) throw new ApiError('not_found', "We couldn't find that host.");
    const now = this.clock().getTime();
    return this.db.activities
      .filter((a) => a.hostId === host.id && this.endsAt(a) > now)
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
      .slice(0, 150)
      .map((a) => this.activityView(a));
  }

  async listSchedule(hostId: ID): Promise<ActivityView[]> {
    await this.network();
    this.authorise(hostId, 'workspace.view');
    const startOfToday = new Date(this.clock());
    startOfToday.setHours(0, 0, 0, 0);
    return this.db.activities
      .filter((a) => a.hostId === hostId && Date.parse(a.startsAt) >= startOfToday.getTime())
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
      .map((a) => this.activityView(a));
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

    const start = /^\d{4}-\d{2}-\d{2}$/.test(input.date) && /^\d{2}:\d{2}$/.test(input.time) ? new Date(`${input.date}T${input.time}`) : null;
    const now = this.clock().getTime();
    if (!start || Number.isNaN(start.getTime())) errors.add('date', 'Choose a date and start time.');
    else if (start.getTime() <= now) errors.add('date', 'Choose a time in the future.');
    else if (start.getTime() > now + L.daysAhead * 86_400_000) errors.add('date', 'You can schedule up to a year ahead.');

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
    errors.throwIfAny();

    const activity: Activity = {
      id: uid('act'),
      hostId,
      kind: input.kind,
      title,
      startsAt: start!.toISOString(),
      durationMinutes: input.durationMinutes,
      capacity: input.capacity,
      spotsTaken: 0,
      location,
      leader,
      status: 'scheduled',
      createdBy: user.id,
      createdAt: this.nowIso(),
    };
    this.db.activities.push(activity);
    this.audit(hostId, user.id, 'activity.scheduled', title, activity.startsAt);
    this.commit();
    return this.activityView(activity);
  }

  async cancelActivity(hostId: ID, activityId: ID): Promise<ActivityView> {
    await this.network();
    const { user } = this.authorise(hostId, 'schedule.manage');
    // Scoped to this host: another host's activity is simply not found.
    const activity = this.db.activities.find((a) => a.id === activityId && a.hostId === hostId);
    if (!activity) throw new ApiError('not_found', "We couldn't find that session.");
    if (activity.status === 'cancelled') throw new ApiError('conflict', 'This session is already cancelled.');
    if (Date.parse(activity.startsAt) <= this.clock().getTime()) throw new ApiError('conflict', 'This session has already started.');
    activity.status = 'cancelled';
    this.audit(hostId, user.id, 'activity.cancelled', activity.title, activity.startsAt);
    this.commit();
    return this.activityView(activity);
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

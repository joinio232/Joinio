/**
 * Mock backend for Joinio Modules 1–4 (demo localStorage layer; NOT live Supabase or real Stripe).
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
  type AttendanceStatus,
  type AttendanceTrackingMode,
  type AuditAction,
  type AuditView,
  type BookingDetailView,
  type BookingItemRecord,
  type BookingItemView,
  type BookingPaymentStatus,
  type BookingRecord,
  type BookingStatus,
  type CancellationCreditOutcome,
  type Category,
  type CategoryScope,
  type ClassCreditLedgerEntry,
  type ClassPassStatus,
  type ClassRecurrenceSlot,
  type ClassSeries,
  type ClassSeriesStatus,
  type ClassSeriesView,
  type ClassSession,
  type ClassSettlementMethod,
  type Database,
  type DiscountCode,
  type DiscountRedemption,
  type DiscountScopeType,
  type DiscountType,
  type DiscoveryFacets,
  type DiscoveryFilters,
  type DiscoveryItemView,
  type EligibleClassPassView,
  type EventPricingPreviewLine,
  type EventPricingPreviewView,
  type EventRecord,
  type EventTicketType,
  type EventView,
  type ExternalEventDetailView,
  type FollowedHostView,
  type GenerateSessionsResult,
  type Host,
  type HostBookingItemView,
  type HostBookingView,
  type HostClassPassView,
  type HostColor,
  type HostFinancialSummaryView,
  type HostFollowStatus,
  type HostKnownParticipantView,
  type HostNoShowPolicy,
  type HostNoShowPolicyView,
  type HostOperationalReportView,
  type HostParticipantRestriction,
  type HostParticipantRestrictionView,
  type HostPaymentAccount,
  type HostPaymentAccountView,
  type HostPaymentView,
  type HostSummary,
  type HostType,
  type ID,
  type InvitableRole,
  type Invitation,
  type InvitationReview,
  type InvitationStatus,
  type InvitationView,
  type ManualPaymentInstructionsView,
  type Membership,
  type MyHost,
  type MyInvitation,
  type MyPaymentTransactionView,
  type MyRefundSummary,
  type NotificationCategory,
  type NotificationView,
  type NoShowPenaltyType,
  type OfflineFeeView,
  type OfflinePlatformFeeRecord,
  type OperationalActivitySummary,
  type OutboxEmail,
  type ParticipantClassPass,
  type PayIdIdentifierType,
  type PaymentMethod,
  type PaymentRecord,
  type PolicyAppliesTo,
  type PricingTierSnapshot,
  type PublicClassSeriesDetailView,
  type PublicClassSessionView,
  type PublicEventDetailView,
  type PublicHostView,
  type PublicScheduleItemView,
  type PublicTicketTypeView,
  type RecurrenceFrequency,
  type RefundMethod,
  type RefundReason,
  type RefundRecord,
  type RefundStatus,
  type RefundView,
  type RestrictionSourceReason,
  type RestrictionStatus,
  type RestrictionType,
  type ScheduleItemView,
  type SessionUser,
  type TeamMember,
  type UserRecord,
  type Workspace,
} from './types';
import { ROLE_LABELS } from '../labels';
import {
  STRIPE_FEE_DISCLOSURE,
  calculateDiscountTotalCents,
  computeLinePlatformFeeCents,
  distributeDiscountAcrossLines,
  earlyBirdRemaining,
  isEarlyBirdActive,
  resolveEventFeeRule,
  splitTicketQuantityByTier,
} from '../pricing';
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
  attendanceTrackingMode?: AttendanceTrackingMode;
  acceptsStripe?: boolean;
  acceptsManualPayment?: boolean;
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
  earlyBirdPriceCents?: number | null;
  earlyBirdStartsAt?: string | null;
  earlyBirdEndsAt?: string | null;
  earlyBirdMaxQuantity?: number | null;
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
  acceptsClassPass?: boolean;
  creditsRequired?: number | null;
  attendanceTrackingMode?: AttendanceTrackingMode;
  acceptsStripe?: boolean;
  acceptsManualPayment?: boolean;
  lateCancelCutoffMinutes?: number | null;
  lateCancelForfeitsCredit?: boolean;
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

export interface EventTicketLineInput {
  ticketTypeId: ID;
  quantity: number;
}

export interface CreateEventBookingInput {
  eventId: ID;
  ticketLines: EventTicketLineInput[];
  paymentMethod?: PaymentMethod;
  discountCode?: string;
  idempotencyKey?: string;
}

export interface PreviewEventPricingInput {
  eventId: ID;
  ticketLines: EventTicketLineInput[];
  paymentMethod?: PaymentMethod;
  discountCode?: string;
}

export interface HostPaymentAccountPatch {
  cashEnabled?: boolean;
  cashInstructions?: string;
  payidEnabled?: boolean;
  payidIdentifierType?: PayIdIdentifierType | null;
  payidIdentifier?: string;
  payidAccountName?: string;
  payidInstructions?: string;
  manualPaymentAutoExpireEnabled?: boolean;
  manualPaymentHoldMinutes?: number | null;
}

export interface RequestRefundInput {
  paymentId: ID;
  amountCents: number;
  platformFeeRefundedCents?: number;
  reason: RefundReason;
  reasonDetail?: string;
}

export interface UpsertDiscountCodeInput {
  id?: ID;
  code: string;
  discountType: DiscountType;
  percentBps?: number | null;
  amountOffCents?: number | null;
  currency?: string | null;
  scopeType: Extract<DiscountScopeType, 'all_eligible' | 'events_only' | 'specific_event'>;
  targetEventId?: ID | null;
  maxRedemptions?: number | null;
  maxRedemptionsPerUser?: number | null;
  startsAt?: string | null;
  expiresAt?: string | null;
  isActive?: boolean;
}

export interface HostBookingsFilter {
  targetKind?: 'all' | 'event' | 'class';
  eventId?: ID;
  seriesId?: ID;
  classSessionId?: ID;
  status?: BookingStatus | 'all';
  paymentStatus?: BookingPaymentStatus | 'all';
  attendanceStatus?: AttendanceStatus | 'all';
  query?: string;
}

export interface RecordAttendanceInput {
  attendanceStatus: Exclude<AttendanceStatus, 'not_applicable'>;
  checkedInCount?: number;
}

export interface CreateHostRestrictionInput {
  userId: ID;
  restrictionType: RestrictionType;
  sourceReason?: RestrictionSourceReason;
  startsAt?: string | null;
  endsAt?: string | null;
  internalNote: string;
}

export interface CreateDraftNoShowPolicyInput {
  policyName?: string;
  appliesTo: PolicyAppliesTo;
  penaltyType: NoShowPenaltyType;
  noShowStrikeThreshold?: number | null;
  rollingWindowDays?: number | null;
  restrictionDurationDays?: number | null;
  notes?: string;
  attemptActivation?: boolean;
}

export interface AdjustClassPassCreditsInput {
  creditsDelta: number;
  reason: string;
  idempotencyKey?: string;
}

export interface StripeWebhookPayload {
  id: string;
  type:
    | 'checkout.session.completed'
    | 'checkout.session.expired'
    | 'payment_intent.succeeded'
    | 'payment_intent.payment_failed'
    | 'refund.updated'
    | 'charge.refunded';
  account?: string | null;
  api_version?: string | null;
  livemode: boolean;
  data: {
    object: Record<string, unknown>;
  };
}

export const DEMO_WEBHOOK_SECRET = 'whsec_joinio_local_demo_only';

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Signs a raw webhook payload using Stripe's `t=<ts>,v1=<hex>` HMAC-SHA256 format via Web Crypto.
 * Test-mode helper matching Supabase Edge Function verification logic.
 */
export async function signStripeWebhookPayload(
  rawBody: string,
  secret: string,
  timestampSec = Math.floor(Date.now() / 1000),
): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, enc.encode(`${timestampSec}.${rawBody}`));
  return `t=${timestampSec},v1=${bytesToHex(new Uint8Array(mac))}`;
}

/**
 * Verifies Stripe's `Stripe-Signature` header (HMAC-SHA256 + timestamp tolerance) via Web Crypto.
 */
export async function verifyStripeWebhookSignature(
  rawBody: string,
  signatureHeader: string,
  secret: string,
  nowSec = Math.floor(Date.now() / 1000),
  toleranceSec = 300,
): Promise<boolean> {
  if (!secret || !signatureHeader) return false;
  const parts = signatureHeader.split(',').map((p) => p.trim());
  const tsPart = parts.find((p) => p.startsWith('t='))?.slice(2);
  const v1Sigs = parts.filter((p) => p.startsWith('v1=')).map((p) => p.slice(3).toLowerCase());
  if (!tsPart || v1Sigs.length === 0) return false;
  const ts = Number(tsPart);
  if (!Number.isInteger(ts) || Math.abs(nowSec - ts) > toleranceSec) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, enc.encode(`${tsPart}.${rawBody}`));
  const expected = bytesToHex(new Uint8Array(mac)).toLowerCase();
  return v1Sigs.some((sig) => constantTimeEqualHex(sig, expected));
}

export interface CreateClassBookingInput {
  classSessionId: ID;
  /** 'free' | 'drop_in' | 'class_credit'. Inferred as 'class_credit' if classPassId is supplied without settlement. */
  settlement?: ClassSettlementMethod;
  classPassId?: ID;
  paymentMethod?: PaymentMethod;
  idempotencyKey?: string;
}

const ACTIVE_BOOKING_STATUSES: ReadonlySet<BookingStatus> = new Set([
  'pending_payment',
  'awaiting_manual_confirmation',
  'confirmed',
]);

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
        // Migrate v4..v10 localStorage data to v11 schema without discarding accounts, hosts, events, classes or bookings.
        if (
          parsed.version === 4 ||
          parsed.version === 5 ||
          parsed.version === 6 ||
          parsed.version === 7 ||
          parsed.version === 8 ||
          parsed.version === 9 ||
          parsed.version === 10
        ) {
          const seeded = createSeed(this.clock());
          const existingAccounts = new Map((parsed.hostPaymentAccounts ?? []).map((a) => [a.hostId, a]));
          const seededAccounts = new Map(seeded.hostPaymentAccounts.map((a) => [a.hostId, a]));
          const hosts = (parsed.hosts ?? seeded.hosts).map((h) => ({
            ...h,
            timezone: h.timezone || 'Australia/Melbourne',
          }));
          const nowIso = this.nowIso();
          const hostPaymentAccounts: HostPaymentAccount[] = hosts.map((h) => {
            const prev = existingAccounts.get(h.id);
            if (prev) return prev;
            const sAcc = seededAccounts.get(h.id);
            if (sAcc) return sAcc;
            return {
              hostId: h.id,
              stripeAccountId: null,
              stripeOnboardingStatus: 'not_connected',
              chargesEnabled: false,
              payoutsEnabled: false,
              detailsSubmitted: false,
              defaultCurrency: 'AUD',
              cashEnabled: true,
              cashInstructions: '',
              payidEnabled: false,
              payidIdentifierType: null,
              payidIdentifier: '',
              payidAccountName: '',
              payidInstructions: '',
              manualPaymentAutoExpireEnabled: false,
              manualPaymentHoldMinutes: null,
              updatedAt: nowIso,
            };
          });
          const events = (parsed.events ?? seeded.events).map((ev) => ({
            ...ev,
            attendanceTrackingMode: ev.attendanceTrackingMode ?? 'optional',
          }));
          const classSeries = (parsed.classSeries ?? seeded.classSeries).map((cs) => ({
            ...cs,
            acceptsClassPass: cs.acceptsClassPass ?? false,
            creditsRequired: cs.creditsRequired ?? null,
            lateCancelCutoffMinutes: cs.lateCancelCutoffMinutes ?? null,
            lateCancelForfeitsCredit: cs.lateCancelForfeitsCredit ?? false,
            attendanceTrackingMode: cs.attendanceTrackingMode ?? 'optional',
          }));
          const classSessions = parsed.classSessions ?? seeded.classSessions;
          const eventMap = new Map(events.map((e) => [e.id, e]));
          const sessionMap = new Map(classSessions.map((s) => [s.id, s]));
          const seriesMap = new Map(classSeries.map((c) => [c.id, c]));
          const bookings = (parsed.bookings ?? []).map((b) => {
            let mode: AttendanceTrackingMode = 'optional';
            if (b.targetKind === 'event' && b.eventId) {
              mode = eventMap.get(b.eventId)?.attendanceTrackingMode ?? 'optional';
            } else if (b.targetKind === 'class' && b.classSessionId) {
              const cs = sessionMap.get(b.classSessionId);
              if (cs) mode = seriesMap.get(cs.classSeriesId)?.attendanceTrackingMode ?? 'optional';
            }
            const defaultAtt: AttendanceStatus =
              b.status === 'confirmed' ? (mode === 'disabled' ? 'not_applicable' : 'unrecorded') : 'not_applicable';
            return {
              ...b,
              attendanceStatus: b.attendanceStatus ?? defaultAtt,
              checkedInCount: b.checkedInCount ?? 0,
              attendanceRecordedAt: b.attendanceRecordedAt ?? null,
              attendanceRecordedBy: b.attendanceRecordedBy ?? null,
            };
          });
          const migrated: Database = {
            version: DB_VERSION,
            users: parsed.users ?? seeded.users,
            profiles: parsed.profiles ?? seeded.profiles,
            hosts,
            hostFollows: parsed.hostFollows ?? seeded.hostFollows,
            memberships: parsed.memberships ?? seeded.memberships,
            invitations: parsed.invitations ?? seeded.invitations,
            audit: parsed.audit ?? seeded.audit,
            outbox: parsed.outbox ?? seeded.outbox,
            resetTokens: parsed.resetTokens ?? [],
            categories: parsed.categories && parsed.categories.length > 0 ? parsed.categories : DEFAULT_CATEGORIES.map((c) => ({ ...c })),
            events,
            eventTicketTypes: parsed.eventTicketTypes ?? seeded.eventTicketTypes,
            externalEventListings: parsed.externalEventListings ?? seeded.externalEventListings,
            classSeries,
            classRecurrenceSlots: parsed.classRecurrenceSlots ?? seeded.classRecurrenceSlots,
            classSessions,
            classPassProducts: parsed.classPassProducts ?? seeded.classPassProducts,
            classPassEligibleSeries: parsed.classPassEligibleSeries ?? seeded.classPassEligibleSeries,
            participantClassPasses: parsed.participantClassPasses ?? seeded.participantClassPasses,
            passRefundHolds: parsed.passRefundHolds ?? [],
            classCreditLedgerEntries: parsed.classCreditLedgerEntries ?? seeded.classCreditLedgerEntries,
            hostParticipantRestrictions: parsed.hostParticipantRestrictions ?? [],
            hostNoShowPolicies: parsed.hostNoShowPolicies ?? [],
            hostPaymentAccounts,
            eventPlatformFeeRules:
              parsed.eventPlatformFeeRules && parsed.eventPlatformFeeRules.length > 0
                ? parsed.eventPlatformFeeRules
                : seeded.eventPlatformFeeRules,
            discountCodes: parsed.discountCodes ?? seeded.discountCodes,
            discountRedemptions: parsed.discountRedemptions ?? [],
            bookings,
            bookingItems: parsed.bookingItems ?? [],
            payments: parsed.payments ?? [],
            refunds: parsed.refunds ?? [],
            offlinePlatformFeeRecords: parsed.offlinePlatformFeeRecords ?? [],
            stripeWebhookEvents: parsed.stripeWebhookEvents ?? [],
            notifications: parsed.notifications ?? [],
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
   * Re-reads the backing store if another instance wrote a newer snapshot since our last commit.
   *
   * IMPORTANT LIMITATION: localStorage has NO transactions, NO compare-and-swap, and NO row locks.
   * Calling syncFromStore() before commit() alone does NOT prevent race conditions or overselling
   * across simultaneous browser tabs. True ACID multi-user/multi-device concurrency safety requires
   * PostgreSQL/Supabase RPCs (SELECT ... FOR UPDATE + CHECK constraints).
   */
  private syncFromStore() {
    const raw = this.store.getItem(DB_KEY);
    if (!raw || raw === this.persisted) return;
    try {
      const parsed = JSON.parse(raw) as Database;
      if (parsed.version === DB_VERSION) {
        this.db = parsed;
        this.persisted = raw;
      }
    } catch {
      /* ignore corrupted concurrent read and keep last valid snapshot */
    }
  }

  /**
   * Best-effort same-origin serialization using the browser Web Locks API when available.
   * Falls back to a single-event-loop synchronous execution when navigator.locks is unavailable
   * (e.g. Node/Vitest or older browsers). Even with Web Locks, client-side storage is NOT durable,
   * NOT tamper-proof, and NOT safe across separate devices/browsers.
   */
  private async withStorageLock<T>(fn: () => T): Promise<T> {
    const locks = typeof globalThis !== 'undefined' ? (globalThis as { navigator?: { locks?: { request: <R>(name: string, options: { mode: 'exclusive' }, cb: () => Promise<R>) => Promise<R> } } }).navigator?.locks : undefined;
    if (locks && typeof locks.request === 'function') {
      return locks.request(DB_KEY, { mode: 'exclusive' }, async () => fn());
    }
    return fn();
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

  private authoriseAny(hostId: ID, actions: readonly HostAction[]) {
    const user = this.requireUser();
    const host = this.db.hosts.find((h) => h.id === hostId);
    const membership = host ? this.liveMembership(host.id, user.id) : undefined;
    const holderId = host ? this.paymentSettingsHolder(host) : null;
    if (!host || !membership || !actions.some((a) => can(membership, holderId, a))) {
      throw new ApiError('forbidden', "You don't have permission to do that for this host.");
    }
    return { user, host, membership, holderId };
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

  /** Appends an in-app notification with dedupKey guard to prevent duplicate delivery. */
  private emitNotification(params: {
    recipientUserId: ID;
    hostId?: ID | null;
    category: NotificationCategory;
    title: string;
    body: string;
    actionPath?: string | null;
    relatedEntityType?: string | null;
    relatedEntityId?: ID | null;
    dedupKey?: string | null;
  }) {
    const key = params.dedupKey?.trim() || null;
    if (key && this.db.notifications.some((n) => n.dedupKey === key)) {
      return;
    }
    this.db.notifications.unshift({
      id: uid('ntf'),
      recipientUserId: params.recipientUserId,
      hostId: params.hostId ?? null,
      category: params.category,
      channel: 'in_app',
      title: params.title,
      body: params.body,
      actionPath: params.actionPath ?? null,
      relatedEntityType: params.relatedEntityType ?? null,
      relatedEntityId: params.relatedEntityId ?? null,
      dedupKey: key,
      readAt: null,
      createdAt: this.nowIso(),
    });
  }

  private resolveBookingAttendanceMode(booking: BookingRecord): AttendanceTrackingMode {
    if (booking.targetKind === 'event' && booking.eventId) {
      return this.db.events.find((e) => e.id === booking.eventId)?.attendanceTrackingMode ?? 'optional';
    }
    if (booking.targetKind === 'class' && booking.classSessionId) {
      const cs = this.db.classSessions.find((s) => s.id === booking.classSessionId);
      if (cs) {
        return this.db.classSeries.find((c) => c.id === cs.classSeriesId)?.attendanceTrackingMode ?? 'optional';
      }
    }
    return 'optional';
  }

  private effectiveBookingAttendanceStatus(booking: BookingRecord): AttendanceStatus {
    const mode = this.resolveBookingAttendanceMode(booking);
    if (booking.status !== 'confirmed') return booking.attendanceStatus ?? 'not_applicable';
    if (mode === 'disabled') {
      return booking.attendanceStatus && booking.attendanceStatus !== 'unrecorded'
        ? booking.attendanceStatus
        : 'not_applicable';
    }
    return booking.attendanceStatus && booking.attendanceStatus !== 'not_applicable'
      ? booking.attendanceStatus
      : 'unrecorded';
  }

  private userHasHostRelationship(hostId: ID, userId: ID): boolean {
    return (
      this.db.bookings.some((b) => b.hostId === hostId && b.userId === userId) ||
      this.db.participantClassPasses.some((p) => p.hostId === hostId && p.userId === userId)
    );
  }

  private isRestrictionCurrentlyEnforced(r: HostParticipantRestriction, nowMs: number): boolean {
    if (r.status !== 'active') return false;
    const startsMs = Date.parse(r.startsAt);
    const endsMs = r.endsAt === null ? null : Date.parse(r.endsAt);
    const started = !Number.isFinite(startsMs) || startsMs <= nowMs;
    const notEnded = endsMs === null || !Number.isFinite(endsMs) || endsMs > nowMs;
    return started && notEnded;
  }

  private effectiveRestrictionStatus(r: HostParticipantRestriction, nowMs: number): RestrictionStatus {
    if (r.status === 'lifted') return 'lifted';
    if (r.endsAt !== null) {
      const endsMs = Date.parse(r.endsAt);
      if (Number.isFinite(endsMs) && endsMs <= nowMs) return 'expired';
    }
    return r.status;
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
    this.ensureHostPaymentAccount(host.id);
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
    if (existingUser) {
      this.emitNotification({
        recipientUserId: existingUser.id,
        hostId,
        category: 'team_invite',
        title: `Team invitation from ${host.name}`,
        body: `${inviter} invited you to join as ${ROLE_LABELS[input.role]}.`,
        actionPath: `/invite/${invitation.token}`,
        relatedEntityType: 'invitation',
        relatedEntityId: invitation.id,
        dedupKey: `inv_${invitation.id}`,
      });
    }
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
      attendanceTrackingMode: ev.attendanceTrackingMode ?? 'optional',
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
    const attendanceTrackingMode: AttendanceTrackingMode = input.attendanceTrackingMode ?? 'optional';
    if (attendanceTrackingMode !== 'disabled' && attendanceTrackingMode !== 'optional') {
      errors.add('attendanceTrackingMode', 'Choose disabled or optional attendance tracking.');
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
    const acc = this.ensureHostPaymentAccount(hostId);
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
      attendanceTrackingMode,
      acceptsStripe: input.acceptsStripe ?? (acc.stripeOnboardingStatus === 'enabled' && acc.chargesEnabled),
      acceptsManualPayment: input.acceptsManualPayment ?? true,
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
    const nextAttendanceMode: AttendanceTrackingMode =
      patch.attendanceTrackingMode !== undefined
        ? patch.attendanceTrackingMode
        : (ev.attendanceTrackingMode ?? 'optional');
    if (nextAttendanceMode !== 'disabled' && nextAttendanceMode !== 'optional') {
      errors.add('attendanceTrackingMode', 'Choose disabled or optional attendance tracking.');
    }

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
      attendanceTrackingMode: nextAttendanceMode,
      acceptsStripe: patch.acceptsStripe !== undefined ? patch.acceptsStripe : ev.acceptsStripe,
      acceptsManualPayment:
        patch.acceptsManualPayment !== undefined ? patch.acceptsManualPayment : ev.acceptsManualPayment,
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

    const ebPrice =
      input.earlyBirdPriceCents === undefined ? (existing?.earlyBirdPriceCents ?? null) : input.earlyBirdPriceCents;
    const ebStartsAt =
      ebPrice === null
        ? null
        : input.earlyBirdStartsAt === undefined
          ? (existing?.earlyBirdStartsAt ?? null)
          : input.earlyBirdStartsAt;
    const ebEndsAt =
      ebPrice === null
        ? null
        : input.earlyBirdEndsAt === undefined
          ? (existing?.earlyBirdEndsAt ?? null)
          : input.earlyBirdEndsAt;
    const ebMaxQty =
      ebPrice === null
        ? null
        : input.earlyBirdMaxQuantity === undefined
          ? (existing?.earlyBirdMaxQuantity ?? null)
          : input.earlyBirdMaxQuantity;

    if (ebPrice !== null) {
      if (!Number.isInteger(ebPrice) || ebPrice < 0) {
        errors.add('earlyBirdPriceCents', 'Early Bird price must be a non-negative whole number of cents.');
      } else if (ebPrice >= input.priceCents) {
        errors.add('earlyBirdPriceCents', 'Early Bird price must be lower than the standard ticket price.');
      }
      if (ebStartsAt && Number.isNaN(Date.parse(ebStartsAt))) {
        errors.add('earlyBirdStartsAt', 'Enter a valid Early Bird start date and time.');
      }
      if (ebEndsAt && Number.isNaN(Date.parse(ebEndsAt))) {
        errors.add('earlyBirdEndsAt', 'Enter a valid Early Bird end date and time.');
      }
      if (ebStartsAt && ebEndsAt && !Number.isNaN(Date.parse(ebStartsAt)) && !Number.isNaN(Date.parse(ebEndsAt)) && Date.parse(ebEndsAt) <= Date.parse(ebStartsAt)) {
        errors.add('earlyBirdEndsAt', 'Early Bird end time must be after start time.');
      }
      if (ebMaxQty !== null) {
        if (!Number.isInteger(ebMaxQty) || ebMaxQty < 1) {
          errors.add('earlyBirdMaxQuantity', 'Early Bird quantity cap must be a whole number of at least 1.');
        } else if (capacity !== null && ebMaxQty > capacity) {
          errors.add('earlyBirdMaxQuantity', 'Early Bird quantity cap cannot exceed ticket capacity.');
        } else if (existing) {
          const soldEb = this.soldEarlyBirdQty(existing);
          if (ebMaxQty < soldEb) {
            errors.add('earlyBirdMaxQuantity', `Early Bird cap cannot be below already booked Early Bird tickets (${soldEb}).`);
          }
        }
      }
    }

    const now = this.nowIso();
    const candidate: EventTicketType = {
      id: existing?.id ?? uid('tkt'),
      eventId: ev.id,
      name,
      description,
      sortOrder,
      priceCents: input.priceCents,
      currency,
      earlyBirdPriceCents: ebPrice,
      earlyBirdStartsAt: ebStartsAt ? new Date(ebStartsAt).toISOString() : null,
      earlyBirdEndsAt: ebEndsAt ? new Date(ebEndsAt).toISOString() : null,
      earlyBirdMaxQuantity: ebMaxQty,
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
    const affectedUsers = new Set(
      this.db.bookings
        .filter((b) => b.eventId === ev.id && ACTIVE_BOOKING_STATUSES.has(b.status))
        .map((b) => b.userId),
    );
    for (const recipientUserId of affectedUsers) {
      this.emitNotification({
        recipientUserId,
        hostId,
        category: 'schedule_change',
        title: `Event cancelled: ${ev.title}`,
        body: `Reason: ${ev.cancellationReason}`,
        actionPath: `/events/${ev.id}`,
        relatedEntityType: 'event',
        relatedEntityId: ev.id,
        dedupKey: `sched_cancel_evt_${ev.id}_${recipientUserId}`,
      });
    }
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
    const acc = this.ensureHostPaymentAccount(s.hostId);
    const stripeReady = acc.stripeOnboardingStatus === 'enabled' && acc.chargesEnabled;
    return {
      ...rest,
      attendanceTrackingMode: s.attendanceTrackingMode ?? 'optional',
      acceptsStripe: s.acceptsStripe ?? stripeReady,
      acceptsManualPayment: s.acceptsManualPayment ?? true,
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

    const acceptsClassPass = input.acceptsClassPass ?? false;
    const creditsRequired = acceptsClassPass ? (input.creditsRequired ?? null) : null;
    if (acceptsClassPass && (creditsRequired === null || !Number.isInteger(creditsRequired) || creditsRequired < 1)) {
      errors.add('creditsRequired', 'Enter a positive whole number of credits required when accepting class passes.');
    }

    const lateCancelCutoffMinutes =
      input.lateCancelCutoffMinutes === undefined ? null : input.lateCancelCutoffMinutes;
    if (
      lateCancelCutoffMinutes !== null &&
      (!Number.isInteger(lateCancelCutoffMinutes) || lateCancelCutoffMinutes < 0)
    ) {
      errors.add('lateCancelCutoffMinutes', 'Cancellation cutoff must be a non-negative whole number of minutes.');
    }
    const lateCancelForfeitsCredit = input.lateCancelForfeitsCredit ?? false;
    if (lateCancelForfeitsCredit && lateCancelCutoffMinutes === null) {
      errors.add('lateCancelForfeitsCredit', 'Set a cancellation cutoff before enabling credit forfeiture.');
    }

    const cancellationPolicySummary = (input.cancellationPolicySummary ?? '').trim();
    if (cancellationPolicySummary.length > EVENT_LIMITS.policySummaryMax) {
      errors.add('cancellationPolicySummary', `Keep this under ${EVENT_LIMITS.policySummaryMax} characters.`);
    }
    this.validateCoverImage(errors, 'coverUrl', input.coverUrl);
    const attendanceTrackingMode: AttendanceTrackingMode = input.attendanceTrackingMode ?? 'optional';
    if (attendanceTrackingMode !== 'disabled' && attendanceTrackingMode !== 'optional') {
      errors.add('attendanceTrackingMode', 'Choose disabled or optional attendance tracking.');
    }

    errors.throwIfAny();

    const now = this.nowIso();
    const acc = this.ensureHostPaymentAccount(hostId);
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
      acceptsClassPass,
      creditsRequired,
      acceptsStripe: input.acceptsStripe ?? (acc.stripeOnboardingStatus === 'enabled' && acc.chargesEnabled),
      acceptsManualPayment: input.acceptsManualPayment ?? true,
      lateCancelCutoffMinutes,
      lateCancelForfeitsCredit,
      cancellationPolicySummary,
      status: 'active',
      attendanceTrackingMode,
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

    const nextAcceptsClassPass = patch.acceptsClassPass ?? series.acceptsClassPass;
    const nextCreditsRequired = nextAcceptsClassPass
      ? (patch.creditsRequired !== undefined ? patch.creditsRequired : series.creditsRequired)
      : null;
    if (
      nextAcceptsClassPass &&
      (nextCreditsRequired === null || !Number.isInteger(nextCreditsRequired) || nextCreditsRequired < 1)
    ) {
      errors.add('creditsRequired', 'Enter a positive whole number of credits required when accepting class passes.');
    }

    const nextLateCancelCutoff =
      patch.lateCancelCutoffMinutes !== undefined ? patch.lateCancelCutoffMinutes : series.lateCancelCutoffMinutes;
    if (
      nextLateCancelCutoff !== null &&
      (!Number.isInteger(nextLateCancelCutoff) || nextLateCancelCutoff < 0)
    ) {
      errors.add('lateCancelCutoffMinutes', 'Cancellation cutoff must be a non-negative whole number of minutes.');
    }
    const nextLateCancelForfeits = patch.lateCancelForfeitsCredit ?? series.lateCancelForfeitsCredit;
    if (nextLateCancelForfeits && nextLateCancelCutoff === null) {
      errors.add('lateCancelForfeitsCredit', 'Set a cancellation cutoff before enabling credit forfeiture.');
    }

    if (patch.coverUrl !== undefined) this.validateCoverImage(errors, 'coverUrl', patch.coverUrl);
    const nextAttendanceMode: AttendanceTrackingMode =
      patch.attendanceTrackingMode !== undefined
        ? patch.attendanceTrackingMode
        : (series.attendanceTrackingMode ?? 'optional');
    if (nextAttendanceMode !== 'disabled' && nextAttendanceMode !== 'optional') {
      errors.add('attendanceTrackingMode', 'Choose disabled or optional attendance tracking.');
    }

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
      acceptsClassPass: nextAcceptsClassPass,
      creditsRequired: nextCreditsRequired,
      attendanceTrackingMode: nextAttendanceMode,
      acceptsStripe: patch.acceptsStripe !== undefined ? patch.acceptsStripe : series.acceptsStripe,
      acceptsManualPayment:
        patch.acceptsManualPayment !== undefined ? patch.acceptsManualPayment : series.acceptsManualPayment,
      lateCancelCutoffMinutes: nextLateCancelCutoff,
      lateCancelForfeitsCredit: nextLateCancelForfeits,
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
    const affectedUsers = new Set(
      this.db.bookings
        .filter((b) => b.classSessionId === session.id && ACTIVE_BOOKING_STATUSES.has(b.status))
        .map((b) => b.userId),
    );
    for (const recipientUserId of affectedUsers) {
      this.emitNotification({
        recipientUserId,
        hostId,
        category: 'schedule_change',
        title: `Class session cancelled: ${series?.title ?? 'Class'}`,
        body: session.cancellationReason ? `Reason: ${session.cancellationReason}` : 'Your scheduled class session has been cancelled by the host.',
        actionPath: series ? `/classes/${series.id}` : '/home',
        relatedEntityType: 'class_session',
        relatedEntityId: session.id,
        dedupKey: `sched_cancel_ses_${session.id}_${recipientUserId}`,
      });
    }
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

  // ─── Module 3: Discovery, Public Details, Follow & Booking ─────────────────

  private isSafeHttpsUrl(raw: string): boolean {
    try {
      const parsed = new URL(raw);
      return parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }

  private generateBookingReference(): string {
    for (let attempt = 0; attempt < 20; attempt++) {
      const code = `JN-${crypto.randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase()}`;
      if (!this.db.bookings.some((b) => b.bookingReference === code)) return code;
    }
    return `JN-${Date.now().toString(36).toUpperCase()}`;
  }

  private ticketSpotsRemaining(ev: EventRecord, tier: EventTicketType): number | null {
    const tierRem = tier.capacity === null ? null : Math.max(0, tier.capacity - tier.quantityAllocated);
    const overallRem = ev.overallCapacity === null ? null : Math.max(0, ev.overallCapacity - ev.totalAllocated);
    if (tierRem === null) return overallRem;
    if (overallRem === null) return tierRem;
    return Math.min(tierRem, overallRem);
  }

  private toPublicTicketTypeView(ev: EventRecord, tier: EventTicketType, nowMs: number): PublicTicketTypeView {
    const spotsRemaining = this.ticketSpotsRemaining(ev, tier);
    const upcoming = tier.salesStartAt !== null && Date.parse(tier.salesStartAt) > nowMs;
    const ended = tier.salesEndAt !== null && Date.parse(tier.salesEndAt) <= nowMs;
    const soldOut = spotsRemaining !== null && spotsRemaining <= 0;
    const saleState: PublicTicketTypeView['saleState'] = upcoming ? 'upcoming' : ended ? 'ended' : soldOut ? 'sold_out' : 'on_sale';
    const soldEb = this.soldEarlyBirdQty(tier);
    const ebRem = earlyBirdRemaining(tier, soldEb);
    const ebActive = isEarlyBirdActive(tier, nowMs) && (ebRem === null || ebRem > 0);
    return {
      id: tier.id,
      name: tier.name,
      description: tier.description,
      priceCents: tier.priceCents,
      currency: tier.currency ?? 'AUD',
      earlyBirdActive: ebActive,
      earlyBirdPriceCents: tier.earlyBirdPriceCents,
      earlyBirdStartsAt: tier.earlyBirdStartsAt,
      earlyBirdEndsAt: tier.earlyBirdEndsAt,
      earlyBirdMaxQuantity: tier.earlyBirdMaxQuantity,
      earlyBirdRemaining: ebRem,
      effectiveUnitPriceCents: ebActive && tier.earlyBirdPriceCents !== null ? tier.earlyBirdPriceCents : tier.priceCents,
      capacity: tier.capacity,
      spotsRemaining,
      minPerOrder: tier.minPerOrder,
      maxPerOrder: tier.maxPerOrder,
      salesStartAt: tier.salesStartAt,
      salesEndAt: tier.salesEndAt,
      onSale: saleState === 'on_sale',
      saleState,
    };
  }

  private allPublicDiscoveryItems(nowMs: number): DiscoveryItemView[] {
    const hostsById = new Map(this.db.hosts.map((h) => [h.id, h]));
    const items: DiscoveryItemView[] = [];

    for (const ev of this.db.events) {
      if (ev.status !== 'published' || Date.parse(ev.endsAt) <= nowMs) continue;
      const host = hostsById.get(ev.hostId);
      if (!host) continue;
      const cat = this.categoryById(ev.categoryId);
      const activeTiers = this.db.eventTicketTypes.filter((t) => t.eventId === ev.id && t.isActive);
      const isFree = activeTiers.length > 0 && activeTiers.every((t) => t.priceCents === 0);
      const spotsRemaining = ev.overallCapacity === null ? null : Math.max(0, ev.overallCapacity - ev.totalAllocated);
      const city = ev.city || host.city;
      const suburb = ev.suburb || host.suburb;
      items.push({
        itemKind: 'event',
        id: ev.id,
        parentSeriesId: null,
        hostHandle: host.handle,
        hostName: host.name,
        hostColor: host.color,
        hostLogoUrl: host.logoUrl,
        categorySlug: cat.slug,
        categoryName: cat.name,
        title: ev.title,
        description: ev.description,
        startsAt: ev.startsAt,
        endsAt: ev.endsAt,
        timezone: ev.timezone,
        city,
        suburb,
        location: [ev.venueName, suburb || city].filter(Boolean).join(', '),
        leader: ev.organizerName,
        coverUrl: ev.coverUrl ?? host.coverUrl,
        capacity: ev.overallCapacity,
        spotsRemaining,
        priceSummary: this.eventPriceSummary(ev.id),
        isFree,
        externalUrl: null,
      });
    }

    // Group active recurring classes to their next upcoming scheduled session so discovery stays concise.
    for (const series of this.db.classSeries) {
      if (series.status !== 'active') continue;
      const host = hostsById.get(series.hostId);
      if (!host) continue;
      const nextSession = this.db.classSessions
        .filter((cs) => cs.classSeriesId === series.id && cs.status === 'scheduled' && Date.parse(cs.endsAt) > nowMs)
        .sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0];
      if (!nextSession) continue;
      const cat = this.categoryById(series.categoryId);
      const priceCents = nextSession.dropInPriceOverrideCents ?? series.dropInPriceCents;
      const city = series.city || host.city;
      const suburb = series.suburb || host.suburb;
      const spotsRemaining =
        nextSession.effectiveCapacity === null ? null : Math.max(0, nextSession.effectiveCapacity - nextSession.spotsAllocated);
      items.push({
        itemKind: 'class',
        id: nextSession.id,
        parentSeriesId: series.id,
        hostHandle: host.handle,
        hostName: host.name,
        hostColor: host.color,
        hostLogoUrl: host.logoUrl,
        categorySlug: cat.slug,
        categoryName: cat.name,
        title: series.title,
        description: series.description,
        startsAt: nextSession.startsAt,
        endsAt: nextSession.endsAt,
        timezone: series.timezone,
        city,
        suburb,
        location: nextSession.locationOverride ?? series.defaultLocation,
        leader: nextSession.leaderOverride ?? series.defaultLeader,
        coverUrl: series.coverUrl ?? host.coverUrl,
        capacity: nextSession.effectiveCapacity,
        spotsRemaining,
        priceSummary: formatMoneyCents(priceCents, series.currency ?? 'AUD'),
        isFree: priceCents === 0,
        externalUrl: null,
      });
    }

    for (const ext of this.db.externalEventListings) {
      if (ext.moderationStatus !== 'approved' || Date.parse(ext.endsAt) <= nowMs) continue;
      if (!this.isSafeHttpsUrl(ext.externalUrl)) continue;
      const cat = this.categoryById(ext.categoryId);
      items.push({
        itemKind: 'external',
        id: ext.id,
        parentSeriesId: null,
        hostHandle: null,
        hostName: ext.organizerName,
        hostColor: null,
        hostLogoUrl: null,
        categorySlug: cat.slug,
        categoryName: cat.name,
        title: ext.title,
        description: ext.description,
        startsAt: ext.startsAt,
        endsAt: ext.endsAt,
        timezone: ext.timezone,
        city: ext.city,
        suburb: ext.suburb,
        location: [ext.venueName, ext.suburb || ext.city].filter(Boolean).join(', '),
        leader: ext.organizerName,
        coverUrl: ext.coverUrl,
        capacity: null,
        spotsRemaining: null,
        priceSummary: ext.priceSummary || (ext.isFree ? 'Free' : 'See organiser site'),
        isFree: ext.isFree,
        externalUrl: ext.externalUrl,
      });
    }

    return items.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  }

  /** Public facets derived strictly from live published/approved upcoming items. */
  async listDiscoveryFacets(): Promise<DiscoveryFacets> {
    await this.network();
    const items = this.allPublicDiscoveryItems(this.clock().getTime());
    const cityMap = new Map<string, Map<string, string>>();
    for (const item of items) {
      const city = item.city.trim();
      if (!city) continue;
      const cKey = city.toLowerCase();
      if (!cityMap.has(cKey)) cityMap.set(cKey, new Map<string, string>());
      const suburb = item.suburb.trim();
      if (suburb) {
        cityMap.get(cKey)!.set(suburb.toLowerCase(), suburb);
      }
    }

    const cityLabels = new Map<string, string>();
    for (const item of items) {
      const city = item.city.trim();
      if (city && !cityLabels.has(city.toLowerCase())) cityLabels.set(city.toLowerCase(), city);
    }

    const cities = Array.from(cityLabels.entries())
      .map(([, label]) => label)
      .sort((a, b) => a.localeCompare(b));
    const suburbsByCity: Record<string, string[]> = {};
    for (const city of cities) {
      suburbsByCity[city] = Array.from(cityMap.get(city.toLowerCase())?.values() ?? []).sort((a, b) => a.localeCompare(b));
    }

    const categories = this.db.categories
      .filter((c) => c.isActive)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
      .map((c) => ({ ...c }));

    return { cities, suburbsByCity, categories };
  }

  /** Public, unauthenticated discovery feed mirroring public.public_discovery_feed. */
  async listPublicDiscovery(filters: DiscoveryFilters = {}): Promise<DiscoveryItemView[]> {
    await this.network();
    const city = filters.city?.trim().toLowerCase() ?? '';
    const suburb = filters.suburb?.trim().toLowerCase() ?? '';
    const categorySlug = filters.categorySlug?.trim().toLowerCase() ?? '';
    const kind = filters.kind ?? 'all';
    const q = filters.query?.trim().toLowerCase() ?? '';

    return this.allPublicDiscoveryItems(this.clock().getTime()).filter((item) => {
      if (kind !== 'all' && item.itemKind !== kind) return false;
      if (city && item.city.trim().toLowerCase() !== city) return false;
      if (suburb && item.suburb.trim().toLowerCase() !== suburb) return false;
      if (categorySlug && item.categorySlug.toLowerCase() !== categorySlug) return false;
      if (q) {
        const hay = `${item.title} ${item.description} ${item.categoryName} ${item.hostName} ${item.location} ${item.leader} ${item.city} ${item.suburb}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  /** Public detail for a published Event. Drafts and cancelled events return not_found. */
  async getPublicEvent(eventId: ID): Promise<PublicEventDetailView> {
    await this.network();
    const ev = this.db.events.find((e) => e.id === eventId && e.status === 'published');
    if (!ev) throw new ApiError('not_found', "We couldn't find that event.");
    const host = this.db.hosts.find((h) => h.id === ev.hostId);
    if (!host) throw new ApiError('not_found', "We couldn't find that event.");
    const nowMs = this.clock().getTime();
    const ticketTypes = this.db.eventTicketTypes
      .filter((t) => t.eventId === ev.id && t.isActive)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      .map((t) => this.toPublicTicketTypeView(ev, t, nowMs));
    const spotsRemaining = ev.overallCapacity === null ? null : Math.max(0, ev.overallCapacity - ev.totalAllocated);
    const hasStarted = Date.parse(ev.startsAt) <= nowMs;
    const hasEnded = Date.parse(ev.endsAt) <= nowMs;
    const isSoldOut = (spotsRemaining !== null && spotsRemaining <= 0) || (ticketTypes.length > 0 && ticketTypes.every((t) => t.saleState === 'sold_out'));
    const hostAcc = this.ensureHostPaymentAccount(ev.hostId);
    const stripeReady = hostAcc.stripeOnboardingStatus === 'enabled' && hostAcc.chargesEnabled && !!hostAcc.stripeAccountId;
    const acceptsStripe = ev.acceptsStripe ?? false;
    const acceptsManualPayment = ev.acceptsManualPayment ?? true;

    return {
      id: ev.id,
      title: ev.title,
      description: ev.description,
      coverUrl: ev.coverUrl ?? host.coverUrl,
      startsAt: ev.startsAt,
      endsAt: ev.endsAt,
      timezone: ev.timezone,
      city: ev.city || host.city,
      suburb: ev.suburb || host.suburb,
      venueName: ev.venueName,
      streetAddress: ev.streetAddress,
      organizerName: ev.organizerName || host.name,
      overallCapacity: ev.overallCapacity,
      spotsRemaining,
      status: 'published',
      category: { ...this.categoryById(ev.categoryId) },
      host: this.summary(host),
      ticketTypes,
      acceptsStripe,
      acceptsManualPayment,
      stripeReady,
      cashEnabled: acceptsManualPayment && hostAcc.cashEnabled,
      payidEnabled: acceptsManualPayment && hostAcc.payidEnabled && !!hostAcc.payidIdentifier.trim(),
      hasStarted,
      hasEnded,
      isSoldOut,
    };
  }

  /** Public detail for an active Class Series with upcoming sessions and viewer booking flags. */
  async getPublicClassSeries(seriesId: ID): Promise<PublicClassSeriesDetailView> {
    await this.network();
    const series = this.db.classSeries.find((s) => s.id === seriesId && s.status === 'active');
    if (!series) throw new ApiError('not_found', "We couldn't find that class.");
    const host = this.db.hosts.find((h) => h.id === series.hostId);
    if (!host) throw new ApiError('not_found', "We couldn't find that class.");
    const nowMs = this.clock().getTime();
    const viewerId = this.sessionUserId;

    const viewerBookingsBySession = new Map<ID, ID>();
    if (viewerId) {
      for (const b of this.db.bookings) {
        if (b.userId === viewerId && b.classSessionId && ACTIVE_BOOKING_STATUSES.has(b.status)) {
          viewerBookingsBySession.set(b.classSessionId, b.id);
        }
      }
    }

    const slots = this.db.classRecurrenceSlots
      .filter((sl) => sl.classSeriesId === series.id && sl.isActive)
      .sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.localStartTime.localeCompare(b.localStartTime))
      .map((sl) => ({
        id: sl.id,
        dayOfWeek: sl.dayOfWeek,
        localStartTime: sl.localStartTime,
        durationMinutesOverride: sl.durationMinutesOverride,
        locationOverride: sl.locationOverride,
        leaderOverride: sl.leaderOverride,
      }));

    const upcomingSessions: PublicClassSessionView[] = this.db.classSessions
      .filter((cs) => cs.classSeriesId === series.id && (cs.status === 'scheduled' || cs.status === 'cancelled') && Date.parse(cs.endsAt) > nowMs)
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
      .map((cs) => {
        const spotsRemaining = cs.effectiveCapacity === null ? null : Math.max(0, cs.effectiveCapacity - cs.spotsAllocated);
        const priceCents = cs.dropInPriceOverrideCents ?? series.dropInPriceCents;
        const viewerBookingId = viewerBookingsBySession.get(cs.id) ?? null;
        return {
          id: cs.id,
          startsAt: cs.startsAt,
          endsAt: cs.endsAt,
          durationMinutes: cs.durationMinutes,
          timezone: series.timezone,
          location: cs.locationOverride ?? series.defaultLocation,
          leader: cs.leaderOverride ?? series.defaultLeader,
          effectiveCapacity: cs.effectiveCapacity,
          spotsRemaining,
          priceCents,
          currency: series.currency ?? 'AUD',
          status: cs.status as 'scheduled' | 'cancelled',
          isPast: Date.parse(cs.startsAt) <= nowMs,
          isFull: spotsRemaining !== null && spotsRemaining <= 0,
          viewerHasActiveBooking: viewerBookingId !== null,
          viewerBookingId,
        };
      });

    const hostAcc = this.ensureHostPaymentAccount(series.hostId);
    const stripeReady = hostAcc.stripeOnboardingStatus === 'enabled' && hostAcc.chargesEnabled && !!hostAcc.stripeAccountId;
    const acceptsStripe = series.acceptsStripe ?? stripeReady;
    const acceptsManualPayment = series.acceptsManualPayment ?? true;

    return {
      id: series.id,
      title: series.title,
      description: series.description,
      coverUrl: series.coverUrl ?? host.coverUrl,
      timezone: series.timezone,
      defaultDurationMinutes: series.defaultDurationMinutes,
      defaultCapacity: series.defaultCapacity,
      defaultLocation: series.defaultLocation,
      defaultLeader: series.defaultLeader,
      city: series.city || host.city,
      suburb: series.suburb || host.suburb,
      isRecurring: series.isRecurring,
      recurrenceFrequency: series.recurrenceFrequency,
      recurrenceInterval: series.recurrenceInterval,
      seriesStartsOn: series.seriesStartsOn,
      seriesEndsOn: series.seriesEndsOn,
      dropInPriceCents: series.dropInPriceCents,
      currency: series.currency ?? 'AUD',
      acceptsClassPass: series.acceptsClassPass,
      creditsRequired: series.creditsRequired,
      acceptsStripe,
      acceptsManualPayment,
      stripeReady,
      cashEnabled: acceptsManualPayment && hostAcc.cashEnabled,
      payidEnabled: acceptsManualPayment && hostAcc.payidEnabled && !!hostAcc.payidIdentifier.trim(),
      lateCancelCutoffMinutes: series.lateCancelCutoffMinutes,
      lateCancelForfeitsCredit: series.lateCancelForfeitsCredit,
      cancellationPolicySummary: series.cancellationPolicySummary,
      category: { ...this.categoryById(series.categoryId) },
      host: this.summary(host),
      slots,
      upcomingSessions,
    };
  }

  /** Public read for an approved external community Event listing. Unapproved listings return not_found. */
  async getPublicExternalEvent(listingId: ID): Promise<ExternalEventDetailView> {
    await this.network();
    const ext = this.db.externalEventListings.find(
      (x) => x.id === listingId && x.moderationStatus === 'approved' && this.isSafeHttpsUrl(x.externalUrl),
    );
    if (!ext) throw new ApiError('not_found', "We couldn't find that event listing.");
    return {
      id: ext.id,
      category: { ...this.categoryById(ext.categoryId) },
      title: ext.title,
      description: ext.description,
      organizerName: ext.organizerName,
      externalUrl: ext.externalUrl,
      coverUrl: ext.coverUrl,
      startsAt: ext.startsAt,
      endsAt: ext.endsAt,
      timezone: ext.timezone,
      city: ext.city,
      suburb: ext.suburb,
      venueName: ext.venueName,
      isFree: ext.isFree,
      priceSummary: ext.priceSummary || (ext.isFree ? 'Free' : 'See organiser site'),
      hasEnded: Date.parse(ext.endsAt) <= this.clock().getTime(),
    };
  }

  // ─── Host Follows (mirrors public.host_follows + RPCs) ─────────────────────

  async getHostFollowStatus(handle: string): Promise<HostFollowStatus> {
    await this.network();
    const host = this.hostByHandle(handle);
    if (!host) throw new ApiError('not_found', "We couldn't find that host.");
    const followerCount = this.db.hostFollows.filter((f) => f.hostId === host.id).length;
    const viewerId = this.sessionUserId;
    const isFollowing = viewerId ? this.db.hostFollows.some((f) => f.hostId === host.id && f.userId === viewerId) : false;
    return { followerCount, isFollowing };
  }

  async followHost(handle: string): Promise<HostFollowStatus> {
    await this.network();
    return this.withStorageLock(() => {
      this.syncFromStore();
      const user = this.requireUser();
      const host = this.hostByHandle(handle);
      if (!host) throw new ApiError('not_found', "We couldn't find that host.");
      if (!this.db.hostFollows.some((f) => f.hostId === host.id && f.userId === user.id)) {
        this.db.hostFollows.push({ hostId: host.id, userId: user.id, createdAt: this.nowIso() });
        this.commit();
      }
      const followerCount = this.db.hostFollows.filter((f) => f.hostId === host.id).length;
      return { followerCount, isFollowing: true };
    });
  }

  async unfollowHost(handle: string): Promise<HostFollowStatus> {
    await this.network();
    return this.withStorageLock(() => {
      this.syncFromStore();
      const user = this.requireUser();
      const host = this.hostByHandle(handle);
      if (!host) return { followerCount: 0, isFollowing: false };
      const before = this.db.hostFollows.length;
      this.db.hostFollows = this.db.hostFollows.filter((f) => !(f.hostId === host.id && f.userId === user.id));
      if (this.db.hostFollows.length !== before) this.commit();
      const followerCount = this.db.hostFollows.filter((f) => f.hostId === host.id).length;
      return { followerCount, isFollowing: false };
    });
  }

  async listMyFollowedHosts(): Promise<FollowedHostView[]> {
    await this.network();
    const user = this.requireUser();
    return this.db.hostFollows
      .filter((f) => f.userId === user.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .flatMap((f) => {
        const host = this.db.hosts.find((h) => h.id === f.hostId);
        if (!host) return [];
        return [{ host: this.toPublicHostView(host), followedAt: f.createdAt }];
      });
  }

  // ─── Existing Class Passes & Participant Restriction Guards ────────────────

  /**
   * Enforces active host-specific booking_blocked restrictions strictly scoped to (hostId, userId).
   * Matches SQL forward migration 20261224000001_module3_audit_reconciliation.sql:
   *   status = 'active' AND starts_at <= now() AND (ends_at IS NULL OR ends_at > now())
   * Fails closed if a stored timestamp is malformed. Automated restriction creation
   * (no_show_policy / late_cancellation) remains PO-gated in SQL 0004
   * (private.guard_automated_restrictions). Returns ONLY the generic message so neither
   * internalNote nor participantReason is ever exposed to restricted participants.
   */
  private assertNotBookingRestricted(hostId: ID, userId: ID, nowMs: number) {
    const blocked = this.db.hostParticipantRestrictions.some(
      (r) =>
        r.hostId === hostId &&
        r.userId === userId &&
        r.restrictionType === 'booking_blocked' &&
        this.isRestrictionCurrentlyEnforced(r, nowMs),
    );
    if (blocked) {
      throw new ApiError('forbidden', 'Booking with this host is currently restricted.');
    }
  }

  private checkClassPassEligibility(
    pass: ParticipantClassPass | undefined,
    series: ClassSeries,
    userId: ID,
    nowMs: number,
  ): { ok: true; creditsRequired: number } | { ok: false; code: 'validation' | 'conflict'; message: string } {
    const creditsRequired = series.creditsRequired;
    if (!series.acceptsClassPass || !creditsRequired || creditsRequired <= 0) {
      return { ok: false, code: 'validation', message: 'Class passes are not accepted for this class.' };
    }
    if (!pass || pass.userId !== userId || pass.hostId !== series.hostId || pass.status !== 'active') {
      return { ok: false, code: 'conflict', message: 'Class pass is not active for this host.' };
    }
    if (pass.expiresAt !== null && Date.parse(pass.expiresAt) <= nowMs) {
      return { ok: false, code: 'conflict', message: 'This class pass has expired.' };
    }
    const product = this.db.classPassProducts.find((p) => p.id === pass.passProductId && p.hostId === series.hostId);
    const eligible =
      !!product &&
      (product.appliesToAllSeries ||
        this.db.classPassEligibleSeries.some(
          (es) => es.passProductId === product.id && es.classSeriesId === series.id && es.hostId === series.hostId,
        ));
    if (!eligible) {
      return { ok: false, code: 'validation', message: 'This class pass does not cover this class.' };
    }
    if (pass.creditsRemainingCached < creditsRequired) {
      return { ok: false, code: 'conflict', message: 'Not enough credits remaining on this pass.' };
    }
    const blockedByRefund = this.db.passRefundHolds.some(
      (r) =>
        r.classPassId === pass.id &&
        (r.status === 'requested' || r.status === 'pending_provider') &&
        r.creditsClawbackRequested !== null &&
        pass.creditsRemainingCached - creditsRequired < r.creditsClawbackRequested,
    );
    if (blockedByRefund) {
      return { ok: false, code: 'conflict', message: 'Class pass has a pending refund covering these credits.' };
    }
    return { ok: true, creditsRequired };
  }

  /** Lists existing eligible Class Passes the signed-in participant can redeem for a given class series. */
  async listMyEligibleClassPasses(seriesId: ID): Promise<EligibleClassPassView[]> {
    await this.network();
    this.syncFromStore();
    const user = this.requireUser();
    const series = this.db.classSeries.find((s) => s.id === seriesId && s.status === 'active');
    if (!series || !series.acceptsClassPass || !series.creditsRequired) return [];
    const nowMs = this.clock().getTime();
    return this.db.participantClassPasses
      .filter((pass) => this.checkClassPassEligibility(pass, series, user.id, nowMs).ok)
      .sort((a, b) => {
        if (a.expiresAt && b.expiresAt) return a.expiresAt.localeCompare(b.expiresAt);
        if (a.expiresAt) return -1;
        if (b.expiresAt) return 1;
        return a.id.localeCompare(b.id);
      })
      .map((pass) => {
        const product = this.db.classPassProducts.find((p) => p.id === pass.passProductId);
        return {
          id: pass.id,
          passTitle: pass.passTitleSnapshot,
          creditsGranted: pass.creditsGranted,
          creditsRemaining: pass.creditsRemainingCached,
          creditsRequired: series.creditsRequired!,
          expiresAt: pass.expiresAt,
          appliesToAllSeries: product?.appliesToAllSeries ?? false,
        };
      });
  }

  // ─── Participant Bookings (same-event-loop safe + Web Locks when available) ─

  private toMyRefundSummary(r: RefundRecord): MyRefundSummary {
    return {
      id: r.id,
      refundMethod: r.refundMethod,
      status: r.status,
      amountCents: r.amountCents,
      currency: r.currency,
      reason: r.reason,
      reasonDetail: r.reasonDetail,
      stripeRefundId: r.stripeRefundId,
      failureReason: r.failureReason,
      processedAt: r.processedAt,
      createdAt: r.createdAt,
      isSimulatedDemo: r.refundMethod === 'stripe_refund',
    };
  }

  private resolveBookingActivityTitle(booking: BookingRecord | undefined): string {
    if (!booking) return 'Activity booking';
    if (booking.targetKind === 'event' && booking.eventId) {
      return this.db.events.find((e) => e.id === booking.eventId)?.title ?? 'Event booking';
    }
    if (booking.targetKind === 'class' && booking.classSessionId) {
      const cs = this.db.classSessions.find((s) => s.id === booking.classSessionId);
      const series = cs ? this.db.classSeries.find((c) => c.id === cs.classSeriesId) : undefined;
      return series?.title ?? 'Class booking';
    }
    return 'Activity booking';
  }

  private resolvePaymentCheckoutSetup(
    hostId: ID,
    userId: ID,
    method: PaymentMethod,
    acceptsStripe: boolean,
    acceptsManualPayment: boolean,
    kindLabel: 'event' | 'class',
    nowMs: number,
  ): {
    hostAcc: HostPaymentAccount;
    status: BookingStatus;
    paymentStatus: BookingPaymentStatus;
    holdExpiresAt: string | null;
  } {
    this.assertPaymentMethodAllowed(hostId, userId, method, nowMs);
    const hostAcc = this.ensureHostPaymentAccount(hostId);
    if (method === 'stripe_card') {
      if (!acceptsStripe) {
        throw new ApiError('conflict', `Card payments are not enabled for this ${kindLabel}.`);
      }
      if (hostAcc.stripeOnboardingStatus !== 'enabled' || !hostAcc.chargesEnabled || !hostAcc.stripeAccountId) {
        throw new ApiError('conflict', 'This host has not completed Stripe Standard Connect onboarding.');
      }
      return { hostAcc, status: 'pending_payment', paymentStatus: 'pending', holdExpiresAt: null };
    }
    if (!acceptsManualPayment) {
      throw new ApiError(
        'conflict',
        method === 'cash' ? `Cash payment is not available for this ${kindLabel}.` : `PayID payment is not available for this ${kindLabel}.`,
      );
    }
    if (method === 'cash' && !hostAcc.cashEnabled) {
      throw new ApiError('conflict', `Cash payment is not available for this ${kindLabel}.`);
    }
    if (method === 'payid' && (!hostAcc.payidEnabled || !hostAcc.payidIdentifier.trim())) {
      throw new ApiError('conflict', `PayID payment is not available for this ${kindLabel}.`);
    }
    const holdExpiresAt =
      hostAcc.manualPaymentAutoExpireEnabled && hostAcc.manualPaymentHoldMinutes && hostAcc.manualPaymentHoldMinutes > 0
        ? new Date(nowMs + hostAcc.manualPaymentHoldMinutes * 60_000).toISOString()
        : null;
    return {
      hostAcc,
      status: 'awaiting_manual_confirmation',
      paymentStatus: 'awaiting_manual_confirmation',
      holdExpiresAt,
    };
  }

  private createPaymentRecord(params: {
    hostId: ID;
    userId: ID;
    bookingId: ID;
    method: PaymentMethod;
    currency: string;
    grossSubtotalCents: number;
    hostDiscountCents: number;
    platformDiscountCents: number;
    amountDueCents: number;
    platformFeeCents: number;
    hostAcc: HostPaymentAccount;
    idempotencyKey: string | null;
    holdExpiresAt: string | null;
    nowIso: string;
  }): PaymentRecord {
    const isStripe = params.method === 'stripe_card';
    return {
      id: uid('pay'),
      hostId: params.hostId,
      userId: params.userId,
      bookingId: params.bookingId,
      classPassId: null,
      method: params.method,
      status: isStripe ? 'initiated' : 'awaiting_manual_confirmation',
      currency: params.currency,
      grossSubtotalCents: params.grossSubtotalCents,
      hostDiscountCents: params.hostDiscountCents,
      platformDiscountCents: params.platformDiscountCents,
      amountDueCents: params.amountDueCents,
      platformFeeCents: params.platformFeeCents,
      stripeApplicationFeeCents: isStripe ? params.platformFeeCents : null,
      amountCapturedCents: 0,
      stripeConnectedAccountId: isStripe ? params.hostAcc.stripeAccountId : null,
      stripeCheckoutSessionId: isStripe ? `cs_test_${uid('s').slice(2)}` : null,
      stripePaymentIntentId: isStripe ? `pi_test_${uid('p').slice(2)}` : null,
      stripeChargeId: null,
      idempotencyKey: params.idempotencyKey ? `pay_${params.userId}_${params.idempotencyKey}` : `pay_${params.bookingId}`,
      manualReferenceNote: null,
      confirmedAt: null,
      confirmedByUserId: null,
      expiresAt: params.holdExpiresAt,
      failureReason: null,
      createdAt: params.nowIso,
      updatedAt: params.nowIso,
    };
  }

  private toBookingDetailView(booking: BookingRecord): BookingDetailView {
    const host = this.db.hosts.find((h) => h.id === booking.hostId);
    if (!host) throw new ApiError('not_found', "We couldn't find the host for this booking.");
    const rawItems = this.db.bookingItems.filter((bi) => bi.bookingId === booking.id);
    const nowMs = this.clock().getTime();

    let title = 'Booking';
    let coverUrl: string | null = host.coverUrl;
    let startsAt = booking.createdAt;
    let endsAt = booking.createdAt;
    let timezone = host.timezone ?? 'Australia/Melbourne';
    let location = '';
    let city = host.city;
    let suburb = host.suburb;
    let parentSeriesId: ID | null = null;
    let cancellationPolicySummary = '';
    let lateCancelCutoffMinutes: number | null = null;
    let lateCancelForfeitsCredit = false;

    if (booking.targetKind === 'event' && booking.eventId) {
      const ev = this.db.events.find((e) => e.id === booking.eventId);
      if (ev) {
        title = ev.title;
        coverUrl = ev.coverUrl ?? host.coverUrl;
        startsAt = ev.startsAt;
        endsAt = ev.endsAt;
        timezone = ev.timezone;
        city = ev.city || host.city;
        suburb = ev.suburb || host.suburb;
        location = [ev.venueName, ev.streetAddress, suburb || city].filter(Boolean).join(', ');
      }
    } else if (booking.targetKind === 'class' && booking.classSessionId) {
      const cs = this.db.classSessions.find((s) => s.id === booking.classSessionId);
      const series = cs ? this.db.classSeries.find((s) => s.id === cs.classSeriesId) : undefined;
      if (cs && series) {
        title = series.title;
        coverUrl = series.coverUrl ?? host.coverUrl;
        startsAt = cs.startsAt;
        endsAt = cs.endsAt;
        timezone = series.timezone;
        city = series.city || host.city;
        suburb = series.suburb || host.suburb;
        location = cs.locationOverride ?? series.defaultLocation;
        parentSeriesId = series.id;
        cancellationPolicySummary = series.cancellationPolicySummary;
        lateCancelCutoffMinutes = series.lateCancelCutoffMinutes;
        lateCancelForfeitsCredit = series.lateCancelForfeitsCredit;
      }
    }

    const items: BookingItemView[] = rawItems.map((bi) => {
      const settlementMethod = bi.settlementMethod ?? (bi.itemKind === 'event_ticket' ? 'event_ticket' : 'drop_in');
      const creditCostSnapshot = bi.creditCostSnapshot ?? null;
      const tierSuffix = bi.pricingTierSnapshot === 'early_bird' ? ' (Early Bird)' : '';
      return {
        id: bi.id,
        itemKind: bi.itemKind,
        label:
          bi.itemKind === 'event_ticket'
            ? `${bi.ticketTypeNameSnapshot ?? 'Event ticket'}${tierSuffix}`
            : settlementMethod === 'class_credit'
              ? `${title} — Class pass (${creditCostSnapshot ?? 1} ${creditCostSnapshot === 1 ? 'credit' : 'credits'})`
              : `${title} — 1 spot`,
        settlementMethod,
        pricingTier: bi.pricingTierSnapshot,
        classPassId: bi.classPassId ?? null,
        creditCostSnapshot,
        quantity: bi.quantity,
        unitPriceCents: bi.unitPriceCentsSnapshot,
        currency: bi.currency,
        lineTotalCents: bi.lineGrossCents,
        hostDiscountCents: bi.hostDiscountCents ?? 0,
        platformDiscountCents: bi.platformDiscountCents ?? 0,
        linePlatformFeeCents: bi.linePlatformFeeCentsSnapshot ?? 0,
      };
    });

    const payment = this.db.payments.find((p) => p.bookingId === booking.id);
    const refunds = this.db.refunds
      .filter((r) => r.bookingId === booking.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((r) => this.toMyRefundSummary(r));
    const refundedCents = refunds
      .filter((r) => r.status === 'succeeded')
      .reduce((sum, r) => sum + r.amountCents, 0);
    const redemption = this.db.discountRedemptions.find((r) => r.bookingId === booking.id && r.status !== 'reversed');
    const subtotalCents = rawItems.reduce((sum, bi) => sum + bi.lineGrossCents, 0);
    const hostDiscountCents = rawItems.reduce((sum, bi) => sum + (bi.hostDiscountCents ?? 0), 0);
    const platformDiscountCents = rawItems.reduce((sum, bi) => sum + (bi.platformDiscountCents ?? 0), 0);
    const platformFeeCents = booking.platformFeeCents ?? rawItems.reduce((sum, bi) => sum + (bi.linePlatformFeeCentsSnapshot ?? 0), 0);

    const creditsUsed = items.reduce(
      (sum, item) => sum + (item.settlementMethod === 'class_credit' ? (item.creditCostSnapshot ?? 0) : 0),
      0,
    );
    const usesClassPass = creditsUsed > 0;
    const isPastCancellationCutoff =
      lateCancelCutoffMinutes !== null && nowMs >= Date.parse(startsAt) - lateCancelCutoffMinutes * 60_000;
    const canCancel = ACTIVE_BOOKING_STATUSES.has(booking.status) && Date.parse(startsAt) > nowMs;
    const creditOutcome: CancellationCreditOutcome = booking.cancellationCreditOutcome ?? 'none';

    return {
      id: booking.id,
      bookingReference: booking.bookingReference,
      targetKind: booking.targetKind,
      eventId: booking.eventId,
      classSessionId: booking.classSessionId,
      parentSeriesId,
      status: booking.status,
      paymentStatus: booking.paymentStatus,
      paymentId: payment?.id ?? null,
      paymentMethod: payment?.method ?? booking.paymentMethod ?? null,
      paymentFailureReason: payment?.failureReason ?? null,
      paymentConfirmedAt: payment?.confirmedAt ?? null,
      stripeCheckoutSessionId: payment?.stripeCheckoutSessionId ?? null,
      stripePaymentIntentId: payment?.stripePaymentIntentId ?? null,
      subtotalCents,
      hostDiscountCents,
      platformDiscountCents,
      platformFeeCents,
      discountCode: redemption?.codeSnapshot ?? null,
      feeDisclosure: booking.targetKind === 'event' ? STRIPE_FEE_DISCLOSURE : undefined,
      refundedCents,
      refunds,
      attendanceStatus: this.effectiveBookingAttendanceStatus(booking),
      checkedInCount: booking.checkedInCount ?? 0,
      attendanceRecordedAt: booking.attendanceRecordedAt ?? null,
      totalCents: booking.totalCents,
      currency: booking.currency,
      usesClassPass,
      creditsUsed,
      holdExpiresAt: booking.holdExpiresAt,
      host: this.summary(host),
      title,
      coverUrl,
      startsAt,
      endsAt,
      timezone,
      location,
      city,
      suburb,
      cancellationPolicySummary,
      lateCancelCutoffMinutes,
      lateCancelForfeitsCredit,
      isPastCancellationCutoff,
      creditOutcome,
      items,
      canCancel,
      createdAt: booking.createdAt,
      cancelledAt: booking.cancelledAt,
      cancellationReason: booking.cancellationReason,
    };
  }

  /**
   * Creates an Event booking with Early Bird tier splitting, discount code validation, confirmed AUD
   * fixed Event fee calculation, and optional Stripe Standard Connect (test-mode simulation) or
   * Cash/PayID payment record creation. Preserves Module 3 behavior when `paymentMethod` is omitted.
   * NOTE: localStorage itself is NOT transactional; authoritative cross-user/cross-device concurrency
   * protection requires PostgreSQL/Supabase RPCs (FOR UPDATE + CHECK constraints).
   */
  async createEventBooking(input: CreateEventBookingInput): Promise<BookingDetailView> {
    await this.network();
    return this.withStorageLock(() => {
      this.syncFromStore();
      const user = this.requireUser();
      const idempotencyKey = input.idempotencyKey?.trim() || null;

      if (idempotencyKey) {
        const existing = this.db.bookings.find((b) => b.userId === user.id && b.idempotencyKey === idempotencyKey);
        if (existing) {
          if (existing.targetKind !== 'event' || existing.eventId !== input.eventId) {
            throw new ApiError('conflict', 'This booking request key was already used for a different booking.');
          }
          return this.toBookingDetailView(existing);
        }
      }

      if (!Array.isArray(input.ticketLines) || input.ticketLines.length === 0) {
        throw new ApiError('validation', 'Select at least one ticket.', { tickets: 'Select at least one ticket.' });
      }

      const ev = this.db.events.find((e) => e.id === input.eventId && e.status === 'published');
      if (!ev) throw new ApiError('not_found', 'This event is not available for booking.');
      const nowMs = this.clock().getTime();
      if (Date.parse(ev.endsAt) <= nowMs) {
        throw new ApiError('conflict', 'This event has already ended.');
      }
      if (Date.parse(ev.startsAt) <= nowMs) {
        throw new ApiError('conflict', 'This event has already started.');
      }

      this.assertNotBookingRestricted(ev.hostId, user.id, nowMs);

      const priced = this.computeEventPricing(ev, input.ticketLines, user.id, nowMs, {
        discountCode: input.discountCode,
        paymentMethod: input.paymentMethod,
        checkCapacity: true,
      });

      if (priced.preview.hasZeroNetDecisionBlock) {
        throw new ApiError(
          'conflict',
          '100% discounts on paid Event tickets are currently paused pending a Product Owner fee decision.',
        );
      }

      const amountDueCents = priced.preview.amountDueCents;
      const isFree = amountDueCents === 0;
      const method = !isFree ? (input.paymentMethod ?? null) : null;
      const nowIso = this.nowIso();
      let hostAcc = this.ensureHostPaymentAccount(ev.hostId);
      let status: BookingStatus = 'confirmed';
      let paymentStatus: BookingPaymentStatus = 'not_required';
      let holdExpiresAt: string | null = null;

      if (!isFree) {
        if (method) {
          const setup = this.resolvePaymentCheckoutSetup(
            ev.hostId,
            user.id,
            method,
            ev.acceptsStripe === true,
            ev.acceptsManualPayment !== false,
            'event',
            nowMs,
          );
          hostAcc = setup.hostAcc;
          status = setup.status;
          paymentStatus = setup.paymentStatus;
          holdExpiresAt = setup.holdExpiresAt;
        } else {
          status = 'pending_payment';
          paymentStatus = 'pending';
        }
      }

      const booking: BookingRecord = {
        id: uid('bkg'),
        bookingReference: this.generateBookingReference(),
        idempotencyKey,
        hostId: ev.hostId,
        userId: user.id,
        targetKind: 'event',
        eventId: ev.id,
        classSessionId: null,
        status,
        paymentStatus,
        paymentMethod: method,
        discountAppliedCents: priced.preview.totalDiscountCents,
        platformFeeCents: priced.preview.platformFeeCents,
        totalCents: amountDueCents,
        currency: priced.preview.currency,
        holdExpiresAt,
        cancelledAt: null,
        cancellationReason: null,
        cancellationCreditOutcome: 'none',
        attendanceStatus:
          status === 'confirmed'
            ? (ev.attendanceTrackingMode === 'disabled' ? 'not_applicable' : 'unrecorded')
            : 'not_applicable',
        checkedInCount: 0,
        attendanceRecordedAt: null,
        attendanceRecordedBy: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const items: BookingItemRecord[] = priced.preview.lines.map((line, idx) => ({
        id: uid('bki'),
        bookingId: booking.id,
        itemKind: 'event_ticket',
        eventId: ev.id,
        ticketTypeId: line.ticketTypeId,
        ticketTypeNameSnapshot: line.ticketTypeName,
        classSessionId: null,
        settlementMethod: 'event_ticket',
        pricingTierSnapshot: line.pricingTier,
        classPassId: null,
        creditCostSnapshot: null,
        quantity: line.quantity,
        unitPriceCentsSnapshot: line.unitPriceCents,
        currency: priced.preview.currency,
        lineGrossCents: line.lineGrossCents,
        hostDiscountCents: line.hostDiscountCents,
        platformDiscountCents: line.platformDiscountCents,
        lineNetDueCents: line.lineNetDueCents,
        feeRuleId: priced.feeRuleIds[idx] ?? null,
        unitPlatformFeeCentsSnapshot: line.unitPlatformFeeCents,
        linePlatformFeeCentsSnapshot: line.linePlatformFeeCents,
        createdAt: nowIso,
      }));

      for (const { tier, qty } of priced.tierAllocations) {
        tier.quantityAllocated += qty;
        tier.updatedAt = nowIso;
      }
      ev.totalAllocated += priced.totalQty;
      ev.updatedAt = nowIso;
      this.db.bookings.push(booking);
      this.db.bookingItems.push(...items);

      if (priced.discountCodeRecord) {
        const redemption: DiscountRedemption = {
          id: uid('drd'),
          discountCodeId: priced.discountCodeRecord.id,
          userId: user.id,
          bookingId: booking.id,
          classPassId: null,
          fundingSourceSnapshot: priced.discountCodeRecord.fundingSource,
          codeSnapshot: priced.discountCodeRecord.code,
          discountAppliedCents: priced.preview.totalDiscountCents,
          status: isFree ? 'applied' : 'held',
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        priced.discountCodeRecord.redemptionsCount += 1;
        priced.discountCodeRecord.updatedAt = nowIso;
        this.db.discountRedemptions.push(redemption);
      }

      if (!isFree && method) {
        const pay = this.createPaymentRecord({
          hostId: ev.hostId,
          userId: user.id,
          bookingId: booking.id,
          method,
          currency: priced.preview.currency,
          grossSubtotalCents: priced.preview.grossSubtotalCents,
          hostDiscountCents: priced.preview.hostDiscountCents,
          platformDiscountCents: priced.preview.platformDiscountCents,
          amountDueCents,
          platformFeeCents: priced.preview.platformFeeCents,
          hostAcc,
          idempotencyKey,
          holdExpiresAt,
          nowIso,
        });
        this.db.payments.push(pay);
      } else if (isFree && priced.preview.platformFeeCents > 0) {
        // Only reachable when PO configures zero_net_discount_policy = 'charge_pre_discount_fee'.
        const distinctFeeRuleIds = new Set(priced.feeRuleIds.filter((x): x is ID => !!x));
        this.db.offlinePlatformFeeRecords.push({
          id: uid('off'),
          hostId: ev.hostId,
          bookingId: booking.id,
          paymentId: null,
          feeSource: 'zero_net_discount',
          feeRuleId: distinctFeeRuleIds.size === 1 ? Array.from(distinctFeeRuleIds)[0] : null,
          feeAmountCents: priced.preview.platformFeeCents,
          currency: priced.preview.currency,
          status: 'accrued',
          settlementReference: null,
          notes: 'Accrued on 100%-discounted paid Event ticket under charge_pre_discount_fee policy.',
          recordedAt: nowIso,
          settledAt: null,
          updatedByUserId: null,
        });
      }

      if (booking.status === 'confirmed') {
        this.emitNotification({
          recipientUserId: user.id,
          hostId: ev.hostId,
          category: 'booking',
          title: `Booking confirmed: ${ev.title}`,
          body: `Reference ${booking.bookingReference} is confirmed.`,
          actionPath: `/bookings/${booking.id}`,
          relatedEntityType: 'booking',
          relatedEntityId: booking.id,
          dedupKey: `bkg_conf_${booking.id}`,
        });
      } else if (booking.status === 'awaiting_manual_confirmation') {
        this.emitNotification({
          recipientUserId: user.id,
          hostId: ev.hostId,
          category: 'payment',
          title: `Payment instructions ready: ${ev.title}`,
          body: `Follow the host's payment instructions for booking ${booking.bookingReference}.`,
          actionPath: `/bookings/${booking.id}`,
          relatedEntityType: 'booking',
          relatedEntityId: booking.id,
          dedupKey: `bkg_manual_${booking.id}`,
        });
      }

      this.commit();
      return this.toBookingDetailView(booking);
    });
  }

  /**
   * Creates a single-spot Class Session booking (free, drop-in pending payment, or existing eligible class pass).
   * Uses best-effort Web Locks serialization in supported browsers and synchronous validation/allocation/commit
   * in single-event-loop runs. NOT a substitute for PostgreSQL row locks (`FOR UPDATE`) across devices/browsers.
   */
  async createClassBooking(input: CreateClassBookingInput): Promise<BookingDetailView> {
    await this.network();
    return this.withStorageLock(() => {
      this.syncFromStore();
      const user = this.requireUser();
      const idempotencyKey = input.idempotencyKey?.trim() || null;

      if (idempotencyKey) {
        const existing = this.db.bookings.find((b) => b.userId === user.id && b.idempotencyKey === idempotencyKey);
        if (existing) {
          if (existing.targetKind !== 'class' || existing.classSessionId !== input.classSessionId) {
            throw new ApiError('conflict', 'This booking request key was already used for a different booking.');
          }
          return this.toBookingDetailView(existing);
        }
      }

      const session = this.db.classSessions.find((cs) => cs.id === input.classSessionId && cs.status === 'scheduled');
      if (!session) throw new ApiError('not_found', 'This class session is not available for booking.');
      const series = this.db.classSeries.find((s) => s.id === session.classSeriesId);
      if (!series || series.status !== 'active') {
        throw new ApiError('conflict', 'This class is not currently accepting bookings.');
      }
      const nowMs = this.clock().getTime();
      if (Date.parse(session.startsAt) <= nowMs) {
        throw new ApiError('conflict', 'This session has already started.');
      }

      this.assertNotBookingRestricted(session.hostId, user.id, nowMs);

      const duplicate = this.db.bookings.find(
        (b) => b.userId === user.id && b.classSessionId === session.id && ACTIVE_BOOKING_STATUSES.has(b.status),
      );
      if (duplicate) {
        throw new ApiError('conflict', 'You already have an active booking for this class session.');
      }

      if (session.effectiveCapacity !== null && session.spotsAllocated + 1 > session.effectiveCapacity) {
        throw new ApiError('conflict', 'This class session is full.');
      }

      const priceCents = session.dropInPriceOverrideCents ?? series.dropInPriceCents;
      const currency = series.currency ?? 'AUD';
      const settlement: ClassSettlementMethod =
        input.settlement ?? (input.classPassId ? 'class_credit' : priceCents === 0 ? 'free' : 'drop_in');
      const nowIso = this.nowIso();

      if (settlement === 'class_credit') {
        if (!input.classPassId) {
          throw new ApiError('validation', 'Select a class pass to redeem.', { classPassId: 'Select a class pass to redeem.' });
        }
        const pass = this.db.participantClassPasses.find(
          (p) => p.id === input.classPassId && p.userId === user.id && p.hostId === session.hostId,
        );
        const eligibility = this.checkClassPassEligibility(pass, series, user.id, nowMs);
        if (!eligibility.ok) {
          throw new ApiError(eligibility.code, eligibility.message);
        }

        const ledgerKey = idempotencyKey ? `redeem_${idempotencyKey}` : null;
        if (ledgerKey && this.db.classCreditLedgerEntries.some((l) => l.idempotencyKey === ledgerKey)) {
          throw new ApiError('conflict', 'This class pass redemption key has already been processed.');
        }

        const booking: BookingRecord = {
          id: uid('bkg'),
          bookingReference: this.generateBookingReference(),
          idempotencyKey,
          hostId: session.hostId,
          userId: user.id,
          targetKind: 'class',
          eventId: null,
          classSessionId: session.id,
          status: 'confirmed',
          paymentStatus: 'not_required',
          totalCents: 0,
          currency,
          holdExpiresAt: null,
          cancelledAt: null,
          cancellationReason: null,
          cancellationCreditOutcome: 'none',
          attendanceStatus: series.attendanceTrackingMode === 'disabled' ? 'not_applicable' : 'unrecorded',
          checkedInCount: 0,
          attendanceRecordedAt: null,
          attendanceRecordedBy: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        };

        const item: BookingItemRecord = {
          id: uid('bki'),
          bookingId: booking.id,
          itemKind: 'class_spot',
          eventId: null,
          ticketTypeId: null,
          ticketTypeNameSnapshot: null,
          classSessionId: session.id,
          settlementMethod: 'class_credit',
          classPassId: pass!.id,
          creditCostSnapshot: eligibility.creditsRequired,
          quantity: 1,
          unitPriceCentsSnapshot: 0,
          currency,
          lineGrossCents: 0,
          createdAt: nowIso,
        };

        const newBalance = pass!.creditsRemainingCached - eligibility.creditsRequired;
        pass!.creditsRemainingCached = newBalance;
        pass!.status = newBalance === 0 ? 'exhausted' : 'active';
        pass!.updatedAt = nowIso;

        const ledgerEntry: ClassCreditLedgerEntry = {
          id: uid('led'),
          classPassId: pass!.id,
          hostId: session.hostId,
          userId: user.id,
          entryType: 'redeem_booking',
          creditsDelta: -eligibility.creditsRequired,
          balanceAfter: newBalance,
          bookingItemId: item.id,
          actorUserId: user.id,
          idempotencyKey: ledgerKey ?? `redeem_${item.id}`,
          reason: `Booked ${series.title}`,
          createdAt: nowIso,
        };

        session.spotsAllocated += 1;
        session.updatedAt = nowIso;
        this.db.bookings.push(booking);
        this.db.bookingItems.push(item);
        this.db.classCreditLedgerEntries.push(ledgerEntry);
        this.emitNotification({
          recipientUserId: user.id,
          hostId: session.hostId,
          category: 'booking',
          title: `Booking confirmed: ${series.title}`,
          body: `Reference ${booking.bookingReference} (${eligibility.creditsRequired} credit redeemed).`,
          actionPath: `/bookings/${booking.id}`,
          relatedEntityType: 'booking',
          relatedEntityId: booking.id,
          dedupKey: `bkg_conf_${booking.id}`,
        });
        this.commit();
        return this.toBookingDetailView(booking);
      }

      if (settlement === 'free' && priceCents > 0) {
        throw new ApiError('validation', 'This session requires payment or a class credit.');
      }

      const isFree = priceCents === 0;
      const method = !isFree ? (input.paymentMethod ?? null) : null;
      let hostAcc = this.ensureHostPaymentAccount(session.hostId);
      let status: BookingStatus = 'confirmed';
      let paymentStatus: BookingPaymentStatus = 'not_required';
      let holdExpiresAt: string | null = null;

      if (!isFree) {
        if (method) {
          const stripeReady =
            hostAcc.stripeOnboardingStatus === 'enabled' && hostAcc.chargesEnabled && !!hostAcc.stripeAccountId;
          const setup = this.resolvePaymentCheckoutSetup(
            session.hostId,
            user.id,
            method,
            series.acceptsStripe ?? stripeReady,
            series.acceptsManualPayment ?? true,
            'class',
            nowMs,
          );
          hostAcc = setup.hostAcc;
          status = setup.status;
          paymentStatus = setup.paymentStatus;
          holdExpiresAt = setup.holdExpiresAt;
        } else {
          status = 'pending_payment';
          paymentStatus = 'pending';
        }
      }

      const booking: BookingRecord = {
        id: uid('bkg'),
        bookingReference: this.generateBookingReference(),
        idempotencyKey,
        hostId: session.hostId,
        userId: user.id,
        targetKind: 'class',
        eventId: null,
        classSessionId: session.id,
        status,
        paymentStatus,
        paymentMethod: method,
        discountAppliedCents: 0,
        platformFeeCents: 0,
        totalCents: priceCents,
        currency,
        holdExpiresAt,
        cancelledAt: null,
        cancellationReason: null,
        cancellationCreditOutcome: 'none',
        attendanceStatus:
          status === 'confirmed'
            ? (series.attendanceTrackingMode === 'disabled' ? 'not_applicable' : 'unrecorded')
            : 'not_applicable',
        checkedInCount: 0,
        attendanceRecordedAt: null,
        attendanceRecordedBy: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const item: BookingItemRecord = {
        id: uid('bki'),
        bookingId: booking.id,
        itemKind: 'class_spot',
        eventId: null,
        ticketTypeId: null,
        ticketTypeNameSnapshot: null,
        classSessionId: session.id,
        settlementMethod: isFree ? 'free' : 'drop_in',
        classPassId: null,
        creditCostSnapshot: null,
        quantity: 1,
        unitPriceCentsSnapshot: priceCents,
        currency,
        lineGrossCents: priceCents,
        createdAt: nowIso,
      };

      session.spotsAllocated += 1;
      session.updatedAt = nowIso;
      this.db.bookings.push(booking);
      this.db.bookingItems.push(item);

      if (!isFree && method) {
        const pay = this.createPaymentRecord({
          hostId: session.hostId,
          userId: user.id,
          bookingId: booking.id,
          method,
          currency,
          grossSubtotalCents: priceCents,
          hostDiscountCents: 0,
          platformDiscountCents: 0,
          amountDueCents: priceCents,
          platformFeeCents: 0,
          hostAcc,
          idempotencyKey,
          holdExpiresAt,
          nowIso,
        });
        this.db.payments.push(pay);
      }

      if (booking.status === 'confirmed') {
        this.emitNotification({
          recipientUserId: user.id,
          hostId: session.hostId,
          category: 'booking',
          title: `Booking confirmed: ${series.title}`,
          body: `Reference ${booking.bookingReference} is confirmed.`,
          actionPath: `/bookings/${booking.id}`,
          relatedEntityType: 'booking',
          relatedEntityId: booking.id,
          dedupKey: `bkg_conf_${booking.id}`,
        });
      } else if (booking.status === 'awaiting_manual_confirmation') {
        this.emitNotification({
          recipientUserId: user.id,
          hostId: session.hostId,
          category: 'payment',
          title: `Payment instructions ready: ${series.title}`,
          body: `Complete your offline payment for booking ${booking.bookingReference}.`,
          actionPath: `/bookings/${booking.id}`,
          relatedEntityType: 'booking',
          relatedEntityId: booking.id,
          dedupKey: `bkg_manual_${booking.id}`,
        });
      }

      this.commit();
      return this.toBookingDetailView(booking);
    });
  }

  async listMyBookings(): Promise<BookingDetailView[]> {
    await this.network();
    const user = this.requireUser();
    return this.db.bookings
      .map((booking, index) => ({ booking, index }))
      .filter(({ booking }) => booking.userId === user.id)
      .sort((a, b) => b.booking.createdAt.localeCompare(a.booking.createdAt) || b.index - a.index)
      .map(({ booking }) => this.toBookingDetailView(booking));
  }

  async getMyBooking(bookingId: ID): Promise<BookingDetailView> {
    await this.network();
    const user = this.requireUser();
    const booking = this.db.bookings.find((b) => b.id === bookingId && b.userId === user.id);
    if (!booking) throw new ApiError('not_found', "We couldn't find that booking.");
    return this.toBookingDetailView(booking);
  }

  /**
   * Lists the signed-in participant's payment & refund transactions (newest first).
   * Clearly flags simulated Stripe test-mode transactions as `isSimulatedDemo: true`.
   */
  async listMyTransactions(): Promise<MyPaymentTransactionView[]> {
    await this.network();
    this.syncFromStore();
    const user = this.requireUser();
    return this.db.payments
      .map((pay, index) => ({ pay, index }))
      .filter(({ pay }) => pay.userId === user.id)
      .sort((a, b) => b.pay.createdAt.localeCompare(a.pay.createdAt) || b.index - a.index)
      .map(({ pay }) => {
        const host = this.db.hosts.find((h) => h.id === pay.hostId);
        const booking = pay.bookingId ? this.db.bookings.find((b) => b.id === pay.bookingId) : undefined;
        const refunds = this.db.refunds
          .filter((r) => r.paymentId === pay.id)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .map((r) => this.toMyRefundSummary(r));
        const refundedCents = refunds
          .filter((r) => r.status === 'succeeded')
          .reduce((sum, r) => sum + r.amountCents, 0);
        return {
          id: pay.id,
          bookingId: pay.bookingId,
          bookingReference: booking?.bookingReference ?? null,
          bookingStatus: booking?.status ?? null,
          targetKind: booking?.targetKind ?? null,
          activityTitle: this.resolveBookingActivityTitle(booking),
          host: host
            ? this.summary(host)
            : {
                id: pay.hostId,
                handle: 'host',
                name: 'Host',
                hostType: 'business',
                activityFocus: 'both',
                color: 'ember',
                logoUrl: null,
                coverUrl: null,
                city: '',
                suburb: '',
                timezone: 'Australia/Melbourne',
              },
          method: pay.method,
          status: pay.status,
          currency: pay.currency,
          grossSubtotalCents: pay.grossSubtotalCents,
          hostDiscountCents: pay.hostDiscountCents,
          platformDiscountCents: pay.platformDiscountCents,
          amountDueCents: pay.amountDueCents,
          amountCapturedCents: pay.amountCapturedCents,
          platformFeeCents: pay.platformFeeCents,
          stripePaymentIntentId: pay.stripePaymentIntentId,
          stripeCheckoutSessionId: pay.stripeCheckoutSessionId,
          stripeChargeId: pay.stripeChargeId,
          failureReason: pay.failureReason,
          confirmedAt: pay.confirmedAt,
          createdAt: pay.createdAt,
          updatedAt: pay.updatedAt,
          isSimulatedDemo: pay.method === 'stripe_card',
          refundedCents,
          refunds,
        };
      });
  }

  /**
   * Resets a failed or initiated Demo Stripe checkout attempt on a pending_payment booking
   * with fresh synthetic test IDs so the participant can retry simulated payment without creating duplicate payment rows.
   */
  async retryStripeDemoCheckout(bookingId: ID): Promise<BookingDetailView> {
    await this.network();
    return this.withStorageLock(() => {
      this.syncFromStore();
      const user = this.requireUser();
      const booking = this.db.bookings.find((b) => b.id === bookingId && b.userId === user.id);
      if (!booking) throw new ApiError('not_found', "We couldn't find that booking.");
      if (booking.status !== 'pending_payment') {
        throw new ApiError('conflict', 'Checkout can only be retried for a pending-payment booking.');
      }
      const pay = this.db.payments.find((p) => p.bookingId === booking.id && p.method === 'stripe_card');
      if (!pay) {
        throw new ApiError('conflict', 'This booking does not have a Stripe demo checkout session.');
      }
      if (pay.status === 'succeeded') {
        throw new ApiError('conflict', 'This payment has already succeeded.');
      }
      if (pay.status !== 'failed' && pay.status !== 'initiated' && pay.status !== 'pending_customer_action') {
        throw new ApiError('conflict', `Payment is ${pay.status} and cannot be retried.`);
      }
      const nowIso = this.nowIso();
      pay.status = 'initiated';
      pay.failureReason = null;
      pay.stripeCheckoutSessionId = `cs_test_${uid('s').slice(2)}`;
      pay.stripePaymentIntentId = `pi_test_${uid('p').slice(2)}`;
      pay.updatedAt = nowIso;
      booking.paymentStatus = 'pending';
      booking.updatedAt = nowIso;
      this.commit();
      return this.toBookingDetailView(booking);
    });
  }

  /**
   * Cancels a participant's own booking and releases capacity.
   * Reconciled with SQL forward migration 20261224000001_module3_audit_reconciliation.sql:
   * neither layer automatically restores class-pass credits, creates automatic forfeit/restore
   * ledger entries, or issues refunds on cancellation until Product Owner sign-off
   * (DATABASE_ARCHITECTURE.md §2.3 item 9). Participants cannot spoof forfeit flags.
   */
  async cancelMyBooking(bookingId: ID, reason?: string): Promise<BookingDetailView> {
    await this.network();
    return this.withStorageLock(() => {
      this.syncFromStore();
      const user = this.requireUser();
      const booking = this.db.bookings.find((b) => b.id === bookingId && b.userId === user.id);
      if (!booking) throw new ApiError('not_found', "We couldn't find that booking.");
      if (!ACTIVE_BOOKING_STATUSES.has(booking.status)) {
        throw new ApiError('conflict', 'This booking is already cancelled or expired.');
      }

      const nowMs = this.clock().getTime();
      const detail = this.toBookingDetailView(booking);
      if (Date.parse(detail.startsAt) <= nowMs) {
        throw new ApiError('conflict', 'This booking cannot be cancelled after the event or class has started.');
      }

      const nowIso = this.nowIso();
      const items = this.db.bookingItems.filter((bi) => bi.bookingId === booking.id);
      let creditOutcome: CancellationCreditOutcome = 'none';

      if (booking.targetKind === 'event' && booking.eventId) {
        const ev = this.db.events.find((e) => e.id === booking.eventId);
        let releasedTotal = 0;
        for (const bi of items) {
          const tier = bi.ticketTypeId ? this.db.eventTicketTypes.find((t) => t.id === bi.ticketTypeId) : undefined;
          if (tier) {
            tier.quantityAllocated = Math.max(0, tier.quantityAllocated - bi.quantity);
            tier.updatedAt = nowIso;
          }
          releasedTotal += bi.quantity;
        }
        if (ev) {
          ev.totalAllocated = Math.max(0, ev.totalAllocated - releasedTotal);
          ev.updatedAt = nowIso;
        }
      } else if (booking.targetKind === 'class' && booking.classSessionId) {
        const cs = this.db.classSessions.find((s) => s.id === booking.classSessionId);
        const series = cs ? this.db.classSeries.find((s) => s.id === cs.classSeriesId) : undefined;
        if (cs) {
          cs.spotsAllocated = Math.max(0, cs.spotsAllocated - 1);
          cs.updatedAt = nowIso;
        }
        const hasClassCredit = items.some((bi) => bi.settlementMethod === 'class_credit' && bi.classPassId);
        if (hasClassCredit) {
          const insideLateCutoff =
            !!cs &&
            !!series &&
            series.lateCancelForfeitsCredit &&
            series.lateCancelCutoffMinutes !== null &&
            nowMs >= Date.parse(cs.startsAt) - series.lateCancelCutoffMinutes * 60_000;
          // Neither branch restores credits automatically; balances stay untouched until host/PO policy action.
          creditOutcome = insideLateCutoff ? 'forfeited_late_cancel' : 'held_no_auto_restore';
        }
      }

      booking.status = 'cancelled';
      // Never auto-refund succeeded payments; only cancel unpaid / failed pending statuses.
      if (
        booking.paymentStatus === 'pending' ||
        booking.paymentStatus === 'failed' ||
        booking.paymentStatus === 'awaiting_manual_confirmation'
      ) {
        booking.paymentStatus = 'cancelled';
      }
      for (const pay of this.db.payments) {
        if (
          pay.bookingId === booking.id &&
          (pay.status === 'initiated' ||
            pay.status === 'pending_customer_action' ||
            pay.status === 'failed' ||
            pay.status === 'awaiting_manual_confirmation')
        ) {
          pay.status = 'cancelled';
          pay.updatedAt = nowIso;
        }
      }
      this.reverseHeldDiscountRedemptions(booking.id, nowIso);
      booking.cancellationCreditOutcome = creditOutcome;
      booking.cancelledAt = nowIso;
      booking.cancellationReason = reason?.trim() || null;
      booking.updatedAt = nowIso;
      this.emitNotification({
        recipientUserId: user.id,
        hostId: booking.hostId,
        category: 'booking',
        title: `Booking cancelled: ${detail.title}`,
        body: `Booking ${booking.bookingReference} has been cancelled.`,
        actionPath: `/bookings/${booking.id}`,
        relatedEntityType: 'booking',
        relatedEntityId: booking.id,
        dedupKey: `bkg_cancel_${booking.id}`,
      });
      this.commit();
      return this.toBookingDetailView(booking);
    });
  }

  // ─── Module 4: Payments, Pricing, Discounts, Refunds & Verified Webhooks ───

  private ensureHostPaymentAccount(hostId: ID): HostPaymentAccount {
    let acc = this.db.hostPaymentAccounts.find((a) => a.hostId === hostId);
    if (!acc) {
      acc = {
        hostId,
        stripeAccountId: null,
        stripeOnboardingStatus: 'not_connected',
        chargesEnabled: false,
        payoutsEnabled: false,
        detailsSubmitted: false,
        defaultCurrency: 'AUD',
        cashEnabled: true,
        cashInstructions: '',
        payidEnabled: false,
        payidIdentifierType: null,
        payidIdentifier: '',
        payidAccountName: '',
        payidInstructions: '',
        manualPaymentAutoExpireEnabled: false,
        manualPaymentHoldMinutes: null,
        updatedAt: this.nowIso(),
      };
      this.db.hostPaymentAccounts.push(acc);
    }
    return acc;
  }

  private soldEarlyBirdQty(tier: EventTicketType): number {
    if (tier.earlyBirdPriceCents === null) return 0;
    const activeBookingIds = new Set(
      this.db.bookings.filter((b) => ACTIVE_BOOKING_STATUSES.has(b.status)).map((b) => b.id),
    );
    let total = 0;
    for (const bi of this.db.bookingItems) {
      if (bi.ticketTypeId !== tier.id || !activeBookingIds.has(bi.bookingId)) continue;
      if (
        bi.pricingTierSnapshot === 'early_bird' ||
        (tier.earlyBirdPriceCents === 0 && bi.pricingTierSnapshot === 'free' && tier.priceCents > 0)
      ) {
        total += bi.quantity;
      }
    }
    return total;
  }

  private assertPaymentMethodAllowed(hostId: ID, userId: ID, method: PaymentMethod, nowMs: number) {
    if (method !== 'cash' && method !== 'payid') return;
    const blocked = this.db.hostParticipantRestrictions.some(
      (r) =>
        r.hostId === hostId &&
        r.userId === userId &&
        (r.restrictionType === 'manual_payment_blocked' || r.restrictionType === 'prepayment_required') &&
        this.isRestrictionCurrentlyEnforced(r, nowMs),
    );
    if (blocked) {
      throw new ApiError('forbidden', 'This payment method is currently unavailable for your account with this host.');
    }
  }

  private resolveValidatedDiscountCode(
    rawCode: string,
    ev: EventRecord,
    bookingCurrency: string,
    userId: ID | null,
    nowMs: number,
  ): DiscountCode {
    const normalized = rawCode.trim().toUpperCase();
    const code = this.db.discountCodes.find((c) => c.code === normalized && c.isActive);
    if (!code) {
      throw new ApiError('validation', "This discount code isn't valid or is no longer active.", {
        discountCode: "This discount code isn't valid or is no longer active.",
      });
    }
    if (code.fundingSource === 'host' && code.ownerHostId !== ev.hostId) {
      throw new ApiError('validation', "This discount code isn't valid for this event.", {
        discountCode: "This discount code isn't valid for this event.",
      });
    }
    if (code.targetHostId && code.targetHostId !== ev.hostId) {
      throw new ApiError('validation', "This discount code isn't valid for this host.", {
        discountCode: "This discount code isn't valid for this host.",
      });
    }
    if (code.startsAt && Date.parse(code.startsAt) > nowMs) {
      throw new ApiError('validation', 'This discount code is not active yet.', {
        discountCode: 'This discount code is not active yet.',
      });
    }
    if (code.expiresAt && Date.parse(code.expiresAt) <= nowMs) {
      throw new ApiError('validation', 'This discount code has expired.', {
        discountCode: 'This discount code has expired.',
      });
    }
    const scopeOk =
      code.scopeType === 'all_eligible' ||
      code.scopeType === 'events_only' ||
      (code.scopeType === 'specific_event' && code.targetEventId === ev.id);
    if (!scopeOk) {
      throw new ApiError('validation', "This discount code doesn't apply to this event.", {
        discountCode: "This discount code doesn't apply to this event.",
      });
    }
    if (code.discountType === 'fixed_amount' && code.currency !== bookingCurrency) {
      throw new ApiError('validation', `This discount code is only valid for ${code.currency} bookings.`, {
        discountCode: `This discount code is only valid for ${code.currency} bookings.`,
      });
    }
    if (code.maxRedemptions !== null && code.redemptionsCount >= code.maxRedemptions) {
      throw new ApiError('conflict', 'This discount code has reached its redemption limit.');
    }
    if (userId && code.maxRedemptionsPerUser !== null) {
      const userUses = this.db.discountRedemptions.filter(
        (r) => r.discountCodeId === code.id && r.userId === userId && r.status !== 'reversed',
      ).length;
      if (userUses >= code.maxRedemptionsPerUser) {
        throw new ApiError('conflict', 'You have already used this discount code.');
      }
    }
    return code;
  }

  private computeEventPricing(
    ev: EventRecord,
    ticketLines: EventTicketLineInput[],
    userId: ID | null,
    nowMs: number,
    options: { discountCode?: string; paymentMethod?: PaymentMethod; checkCapacity: boolean },
  ): {
    preview: EventPricingPreviewView;
    tierAllocations: Array<{ tier: EventTicketType; qty: number }>;
    totalQty: number;
    feeRuleIds: Array<ID | null>;
    discountCodeRecord: DiscountCode | null;
  } {
    const merged = new Map<ID, number>();
    for (const line of ticketLines) {
      if (!Number.isInteger(line.quantity) || line.quantity < 1) {
        throw new ApiError('validation', 'Ticket quantities must be whole numbers of at least 1.', {
          tickets: 'Ticket quantities must be whole numbers of at least 1.',
        });
      }
      merged.set(line.ticketTypeId, (merged.get(line.ticketTypeId) ?? 0) + line.quantity);
    }

    const tierAllocations: Array<{ tier: EventTicketType; qty: number }> = [];
    const splitItems: Array<{
      tier: EventTicketType;
      pricingTier: PricingTierSnapshot;
      quantity: number;
      unitPriceCents: number;
      lineGrossCents: number;
    }> = [];
    let totalQty = 0;
    let bookingCurrency: string | null = null;

    for (const [ticketTypeId, qty] of merged.entries()) {
      const tier = this.db.eventTicketTypes.find((t) => t.id === ticketTypeId && t.eventId === ev.id && t.isActive);
      if (!tier) {
        throw new ApiError('not_found', 'One of the selected ticket types is no longer available.');
      }
      if (options.checkCapacity) {
        if (tier.salesStartAt && Date.parse(tier.salesStartAt) > nowMs) {
          throw new ApiError('conflict', `Sales for "${tier.name}" have not opened yet.`);
        }
        if (tier.salesEndAt && Date.parse(tier.salesEndAt) <= nowMs) {
          throw new ApiError('conflict', `Sales for "${tier.name}" have ended.`);
        }
        if (qty < tier.minPerOrder) {
          throw new ApiError('validation', `Select at least ${tier.minPerOrder} of "${tier.name}".`, {
            tickets: `Select at least ${tier.minPerOrder} of "${tier.name}".`,
          });
        }
        if (tier.maxPerOrder !== null && qty > tier.maxPerOrder) {
          throw new ApiError('validation', `You can book at most ${tier.maxPerOrder} of "${tier.name}" per order.`, {
            tickets: `You can book at most ${tier.maxPerOrder} of "${tier.name}" per order.`,
          });
        }
        if (tier.capacity !== null && tier.quantityAllocated + qty > tier.capacity) {
          const left = Math.max(0, tier.capacity - tier.quantityAllocated);
          throw new ApiError(
            'conflict',
            left === 0 ? `"${tier.name}" is sold out.` : `Only ${left} ${left === 1 ? 'ticket' : 'tickets'} left for "${tier.name}".`,
          );
        }
      }

      const currency = tier.currency ?? 'AUD';
      if (bookingCurrency === null) bookingCurrency = currency;
      else if (bookingCurrency !== currency) {
        throw new ApiError('validation', 'All selected tickets must use the same currency.');
      }

      const splits = splitTicketQuantityByTier(tier, qty, nowMs, this.soldEarlyBirdQty(tier));
      for (const s of splits) {
        splitItems.push({ tier, ...s });
      }
      tierAllocations.push({ tier, qty });
      totalQty += qty;
    }

    if (options.checkCapacity && ev.overallCapacity !== null && ev.totalAllocated + totalQty > ev.overallCapacity) {
      const left = Math.max(0, ev.overallCapacity - ev.totalAllocated);
      throw new ApiError(
        'conflict',
        left === 0 ? 'This event is sold out.' : `Only ${left} ${left === 1 ? 'spot' : 'spots'} left for this event.`,
      );
    }

    const currency = bookingCurrency ?? 'AUD';
    const grossSubtotalCents = splitItems.reduce((s, x) => s + x.lineGrossCents, 0);

    let discountCodeRecord: DiscountCode | null = null;
    const rawCode = options.discountCode?.trim() ?? '';
    if (rawCode) {
      discountCodeRecord = this.resolveValidatedDiscountCode(rawCode, ev, currency, userId, nowMs);
    }

    const totalDiscountCents = discountCodeRecord ? calculateDiscountTotalCents(grossSubtotalCents, discountCodeRecord) : 0;
    const lineDiscounts = distributeDiscountAcrossLines(
      splitItems.map((x) => x.lineGrossCents),
      totalDiscountCents,
    );

    const feeRules = splitItems.map((x) => {
      const rule = resolveEventFeeRule(x.unitPriceCents, currency, this.db.eventPlatformFeeRules, nowMs);
      if (x.unitPriceCents > 0 && !rule) {
        throw new ApiError('validation', `No active Event platform fee rule is configured for ${currency}.`);
      }
      return rule;
    });

    let hasZeroNetDecisionBlock = false;
    const lines: EventPricingPreviewLine[] = splitItems.map((x, idx) => {
      const lineDisc = lineDiscounts[idx];
      const hostDiscountCents = discountCodeRecord?.fundingSource === 'host' ? lineDisc : 0;
      const platformDiscountCents = discountCodeRecord?.fundingSource === 'platform' ? lineDisc : 0;
      const lineNetDueCents = x.lineGrossCents - lineDisc;
      const rule = feeRules[idx];
      let { unitFeeCents, lineFeeCents } = computeLinePlatformFeeCents(rule, x.quantity, idx === 0);

      if (x.unitPriceCents > 0 && lineNetDueCents === 0 && rule) {
        if (rule.zeroNetDiscountPolicy === 'pending_po_decision') {
          hasZeroNetDecisionBlock = true;
        } else if (rule.zeroNetDiscountPolicy === 'waive_fee') {
          unitFeeCents = 0;
          lineFeeCents = 0;
        }
        // 'charge_pre_discount_fee' retains unitFeeCents / lineFeeCents.
      }

      return {
        ticketTypeId: x.tier.id,
        ticketTypeName: x.tier.name,
        pricingTier: x.pricingTier,
        quantity: x.quantity,
        unitPriceCents: x.unitPriceCents,
        lineGrossCents: x.lineGrossCents,
        hostDiscountCents,
        platformDiscountCents,
        lineNetDueCents,
        unitPlatformFeeCents: unitFeeCents,
        linePlatformFeeCents: lineFeeCents,
      };
    });

    const hostDiscountCents = lines.reduce((s, l) => s + l.hostDiscountCents, 0);
    const platformDiscountCents = lines.reduce((s, l) => s + l.platformDiscountCents, 0);
    const amountDueCents = grossSubtotalCents - hostDiscountCents - platformDiscountCents;
    const platformFeeCents = lines.reduce((s, l) => s + l.linePlatformFeeCents, 0);
    const offlineFeeNote =
      options.paymentMethod === 'cash' || options.paymentMethod === 'payid'
        ? 'Joinio does not deduct platform fees from Cash or PayID payments. Applicable Event fees are accrued separately for the Host.'
        : null;

    return {
      preview: {
        currency,
        lines,
        grossSubtotalCents,
        hostDiscountCents,
        platformDiscountCents,
        totalDiscountCents: hostDiscountCents + platformDiscountCents,
        amountDueCents,
        platformFeeCents,
        discountCode: discountCodeRecord?.code ?? null,
        discountFundingSource: discountCodeRecord?.fundingSource ?? null,
        feeDisclosure: STRIPE_FEE_DISCLOSURE,
        offlineFeeNote,
        hasZeroNetDecisionBlock,
      },
      tierAllocations,
      totalQty,
      feeRuleIds: feeRules.map((r) => r?.id ?? null),
      discountCodeRecord,
    };
  }

  private reverseHeldDiscountRedemptions(bookingId: ID, nowIso: string) {
    for (const r of this.db.discountRedemptions) {
      if (r.bookingId === bookingId && r.status === 'held') {
        r.status = 'reversed';
        r.updatedAt = nowIso;
        const code = this.db.discountCodes.find((c) => c.id === r.discountCodeId);
        if (code && code.redemptionsCount > 0) {
          code.redemptionsCount = Math.max(0, code.redemptionsCount - 1);
          code.updatedAt = nowIso;
        }
      }
    }
  }

  /** Live server-side Event pricing preview including Early Bird splits, discount validation & confirmed AUD Event fees. */
  async previewEventBookingPricing(input: PreviewEventPricingInput): Promise<EventPricingPreviewView> {
    await this.network();
    this.syncFromStore();
    if (!Array.isArray(input.ticketLines) || input.ticketLines.length === 0) {
      throw new ApiError('validation', 'Select at least one ticket.');
    }
    const ev = this.db.events.find((e) => e.id === input.eventId && e.status === 'published');
    if (!ev) throw new ApiError('not_found', "We couldn't find that event.");
    const priced = this.computeEventPricing(ev, input.ticketLines, this.sessionUserId, this.clock().getTime(), {
      discountCode: input.discountCode,
      paymentMethod: input.paymentMethod,
      checkCapacity: false,
    });
    return priced.preview;
  }

  /** Participant-only Cash/PayID instructions for an awaiting manual-confirmation booking. */
  async getBookingManualPaymentInstructions(bookingId: ID): Promise<ManualPaymentInstructionsView> {
    await this.network();
    this.syncFromStore();
    const user = this.requireUser();
    const booking = this.db.bookings.find((b) => b.id === bookingId && b.userId === user.id);
    if (!booking) throw new ApiError('not_found', "We couldn't find that booking.");
    const pay = this.db.payments.find(
      (p) => p.bookingId === booking.id && (p.method === 'cash' || p.method === 'payid') && p.status === 'awaiting_manual_confirmation',
    );
    if (!pay || booking.status !== 'awaiting_manual_confirmation') {
      throw new ApiError('conflict', 'Manual payment instructions are not available for this booking.');
    }
    const acc = this.ensureHostPaymentAccount(booking.hostId);
    const isPayId = pay.method === 'payid';
    return {
      bookingId: booking.id,
      bookingReference: booking.bookingReference,
      method: pay.method as 'cash' | 'payid',
      amountDueCents: pay.amountDueCents,
      currency: pay.currency,
      cashInstructions: !isPayId ? acc.cashInstructions || 'Pay the host directly at check-in and quote your booking reference.' : null,
      payidIdentifierType: isPayId ? acc.payidIdentifierType : null,
      payidIdentifier: isPayId ? acc.payidIdentifier : null,
      payidAccountName: isPayId ? acc.payidAccountName : null,
      payidInstructions: isPayId ? acc.payidInstructions || 'Include your booking reference in the transfer description.' : null,
      holdExpiresAt: booking.holdExpiresAt,
      note: 'Joinio does not process or deduct platform fees from Cash or PayID payments. Your booking stays awaiting confirmation until the host confirms receipt.',
    };
  }

  // ─── Host Payment Settings (strictly singleton 'payments.settings') ───────

  async getHostPaymentAccount(hostId: ID): Promise<HostPaymentAccountView> {
    await this.network();
    this.syncFromStore();
    this.authorise(hostId, 'payments.settings');
    return { ...this.ensureHostPaymentAccount(hostId) };
  }

  async updateHostPaymentAccount(hostId: ID, patch: HostPaymentAccountPatch): Promise<HostPaymentAccountView> {
    await this.network();
    return this.withStorageLock(() => {
      this.syncFromStore();
      const { user } = this.authorise(hostId, 'payments.settings');
      const acc = this.ensureHostPaymentAccount(hostId);
      const errors = new FieldErrors();

      const cashEnabled = patch.cashEnabled !== undefined ? patch.cashEnabled : acc.cashEnabled;
      const cashInstructions = patch.cashInstructions !== undefined ? patch.cashInstructions.trim() : acc.cashInstructions;
      const payidEnabled = patch.payidEnabled !== undefined ? patch.payidEnabled : acc.payidEnabled;
      const payidIdentifierType = patch.payidIdentifierType !== undefined ? patch.payidIdentifierType : acc.payidIdentifierType;
      const payidIdentifier = patch.payidIdentifier !== undefined ? patch.payidIdentifier.trim() : acc.payidIdentifier;
      const payidAccountName = patch.payidAccountName !== undefined ? patch.payidAccountName.trim() : acc.payidAccountName;
      const payidInstructions = patch.payidInstructions !== undefined ? patch.payidInstructions.trim() : acc.payidInstructions;
      const autoExpire = patch.manualPaymentAutoExpireEnabled !== undefined ? patch.manualPaymentAutoExpireEnabled : acc.manualPaymentAutoExpireEnabled;
      const holdMins = patch.manualPaymentHoldMinutes !== undefined ? patch.manualPaymentHoldMinutes : acc.manualPaymentHoldMinutes;

      if (cashInstructions.length > 500) errors.add('cashInstructions', 'Keep Cash instructions under 500 characters.');
      if (payidInstructions.length > 500) errors.add('payidInstructions', 'Keep PayID instructions under 500 characters.');
      if (payidEnabled) {
        if (!payidIdentifierType) errors.add('payidIdentifierType', 'Choose a PayID type.');
        if (!payidIdentifier) errors.add('payidIdentifier', 'Enter your PayID identifier.');
        if (!payidAccountName) errors.add('payidAccountName', 'Enter the PayID account name.');
      }
      if (autoExpire) {
        if (holdMins === null || !Number.isInteger(holdMins) || holdMins < 15 || holdMins > 10080) {
          errors.add('manualPaymentHoldMinutes', 'Enter a hold duration between 15 and 10,080 minutes.');
        }
      }
      errors.throwIfAny();

      Object.assign(acc, {
        cashEnabled,
        cashInstructions,
        payidEnabled,
        payidIdentifierType: payidEnabled ? payidIdentifierType : null,
        payidIdentifier: payidEnabled ? payidIdentifier : '',
        payidAccountName: payidEnabled ? payidAccountName : '',
        payidInstructions: payidEnabled ? payidInstructions : '',
        manualPaymentAutoExpireEnabled: autoExpire,
        manualPaymentHoldMinutes: autoExpire ? holdMins : null,
        updatedAt: this.nowIso(),
      });

      this.audit(hostId, user.id, 'payment.settings_updated', 'Manual payment settings', `cash=${cashEnabled}, payid=${payidEnabled}`);
      this.commit();
      return { ...acc };
    });
  }

  /**
   * Simulates Stripe Standard Connect test-mode onboarding in the local demo backend.
   * Rejects live account strings; real OAuth onboarding runs via `supabase/functions/stripe-connect-oauth`.
   */
  async startStripeConnectTestOnboarding(hostId: ID, stripeAccountId?: string): Promise<HostPaymentAccountView> {
    await this.network();
    return this.withStorageLock(() => {
      this.syncFromStore();
      const { user } = this.authorise(hostId, 'payments.settings');
      const acc = this.ensureHostPaymentAccount(hostId);
      const acctId = stripeAccountId?.trim() || acc.stripeAccountId || `acct_test_${uid('c').slice(2, 14)}`;
      if (!/^acct_[A-Za-z0-9_]+$/.test(acctId)) {
        throw new ApiError('validation', 'Enter a valid Stripe Standard Connect test account ID starting with acct_.', {
          stripeAccountId: 'Account ID must start with acct_.',
        });
      }
      if (/live/i.test(acctId)) {
        throw new ApiError('validation', 'Only Stripe test-mode accounts are permitted in this environment.');
      }
      Object.assign(acc, {
        stripeAccountId: acctId,
        stripeOnboardingStatus: 'enabled',
        chargesEnabled: true,
        payoutsEnabled: true,
        detailsSubmitted: true,
        updatedAt: this.nowIso(),
      });
      this.audit(hostId, user.id, 'payment.settings_updated', 'Stripe Standard Connect (test mode)', acctId);
      this.commit();
      return { ...acc };
    });
  }

  async disconnectStripeAccount(hostId: ID): Promise<HostPaymentAccountView> {
    await this.network();
    return this.withStorageLock(() => {
      this.syncFromStore();
      const { user } = this.authorise(hostId, 'payments.settings');
      const acc = this.ensureHostPaymentAccount(hostId);
      Object.assign(acc, {
        stripeOnboardingStatus: 'disconnected',
        chargesEnabled: false,
        payoutsEnabled: false,
        updatedAt: this.nowIso(),
      });
      this.audit(hostId, user.id, 'payment.settings_updated', 'Stripe disconnected', acc.stripeAccountId);
      this.commit();
      return { ...acc };
    });
  }

  // ─── Cash / PayID Manual Confirmation ──────────────────────────────────────

  async confirmManualPayment(hostId: ID, paymentId: ID, note?: string): Promise<void> {
    await this.network();
    return this.withStorageLock(() => {
      this.syncFromStore();
      const { user } = this.authorise(hostId, 'payments.manual_confirm');
      const pay = this.db.payments.find((p) => p.id === paymentId && p.hostId === hostId);
      if (!pay) throw new ApiError('not_found', "We couldn't find that payment record.");
      if (pay.method !== 'cash' && pay.method !== 'payid') {
        throw new ApiError('validation', 'Only Cash or PayID payments support manual confirmation.');
      }
      if (pay.status === 'succeeded') return; // Idempotent
      if (pay.status !== 'awaiting_manual_confirmation') {
        throw new ApiError('conflict', `Payment is ${pay.status} and cannot be manually confirmed.`);
      }

      const booking = pay.bookingId ? this.db.bookings.find((b) => b.id === pay.bookingId && b.hostId === hostId) : undefined;
      if (pay.bookingId && (!booking || booking.status !== 'awaiting_manual_confirmation')) {
        throw new ApiError('conflict', 'This booking is not awaiting manual confirmation.');
      }

      const nowIso = this.nowIso();
      if (booking) {
        booking.status = 'confirmed';
        booking.paymentStatus = 'succeeded';
        booking.holdExpiresAt = null;
        if (!booking.attendanceRecordedAt) {
          booking.attendanceStatus =
            this.resolveBookingAttendanceMode(booking) === 'disabled' ? 'not_applicable' : 'unrecorded';
        }
        booking.updatedAt = nowIso;
        for (const r of this.db.discountRedemptions) {
          if (r.bookingId === booking.id && r.status === 'held') {
            r.status = 'applied';
            r.updatedAt = nowIso;
          }
        }
      }

      pay.status = 'succeeded';
      pay.amountCapturedCents = pay.amountDueCents;
      pay.confirmedAt = nowIso;
      pay.confirmedByUserId = user.id;
      pay.manualReferenceNote = note?.trim() || pay.manualReferenceNote;
      pay.updatedAt = nowIso;

      // Record accrued offline Event platform fee separately (NEVER deducted from offline payment).
      if (booking && booking.targetKind === 'event') {
        const exists = this.db.offlinePlatformFeeRecords.some((f) => f.paymentId === pay.id);
        if (!exists && pay.platformFeeCents > 0) {
          const items = this.db.bookingItems.filter((bi) => bi.bookingId === booking.id);
          const distinctRules = new Set(items.map((bi) => bi.feeRuleId).filter((id): id is ID => !!id));
          const off: OfflinePlatformFeeRecord = {
            id: uid('off'),
            hostId,
            bookingId: booking.id,
            paymentId: pay.id,
            feeSource: 'manual_payment',
            feeRuleId: distinctRules.size === 1 ? Array.from(distinctRules)[0] : null,
            feeAmountCents: pay.platformFeeCents,
            currency: pay.currency,
            status: 'accrued',
            settlementReference: null,
            notes: 'Accrued offline Event fee (not deducted from Cash/PayID payment).',
            recordedAt: nowIso,
            settledAt: null,
            updatedByUserId: user.id,
          };
          this.db.offlinePlatformFeeRecords.push(off);
        }
      }

      this.audit(
        hostId,
        user.id,
        'payment.manual_confirmed',
        booking?.bookingReference ?? pay.id,
        `${pay.method.toUpperCase()} ${formatMoneyCents(pay.amountDueCents, pay.currency)}`,
        pay.id,
      );
      this.emitNotification({
        recipientUserId: pay.userId,
        hostId,
        category: 'payment',
        title: `Payment confirmed: ${this.resolveBookingActivityTitle(booking)}`,
        body: `Your ${pay.method.toUpperCase()} payment for ${booking?.bookingReference ?? 'your booking'} was confirmed.`,
        actionPath: booking ? `/bookings/${booking.id}` : '/home',
        relatedEntityType: 'payment',
        relatedEntityId: pay.id,
        dedupKey: `pay_manual_ok_${pay.id}`,
      });
      this.commit();
    });
  }

  // ─── Host Payments, Finance Summary, Offline Fees & Refunds ────────────────

  private refundableTotals(paymentId: ID): { succeededRefunded: number; reservedRefunded: number; feeRefunded: number } {
    let succeededRefunded = 0;
    let reservedRefunded = 0;
    let feeRefunded = 0;
    for (const r of this.db.refunds) {
      if (r.paymentId !== paymentId) continue;
      if (r.status === 'succeeded') {
        succeededRefunded += r.amountCents;
        reservedRefunded += r.amountCents;
        feeRefunded += r.platformFeeRefundedCents;
      } else if (r.status === 'requested' || r.status === 'pending_provider') {
        reservedRefunded += r.amountCents;
        feeRefunded += r.platformFeeRefundedCents;
      }
    }
    return { succeededRefunded, reservedRefunded, feeRefunded };
  }

  async listHostPayments(hostId: ID): Promise<HostPaymentView[]> {
    await this.network();
    this.syncFromStore();
    const { membership, holderId } = this.authoriseAny(hostId, ['finance.view', 'payments.manual_confirm', 'refunds.manage']);
    const canSeeEmail = can(membership, holderId, 'finance.view');
    return this.db.payments
      .filter((p) => p.hostId === hostId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((p) => {
        const booking = p.bookingId ? this.db.bookings.find((b) => b.id === p.bookingId) : undefined;
        const participant = this.db.users.find((u) => u.id === p.userId);
        const totals = this.refundableTotals(p.id);
        return {
          id: p.id,
          bookingId: p.bookingId,
          bookingReference: booking?.bookingReference ?? null,
          bookingStatus: booking?.status ?? null,
          eventTitle: this.resolveBookingActivityTitle(booking),
          participantName: this.nameOf(p.userId),
          participantEmail: canSeeEmail ? (participant?.email ?? null) : null,
          method: p.method,
          status: p.status,
          currency: p.currency,
          grossSubtotalCents: p.grossSubtotalCents,
          hostDiscountCents: p.hostDiscountCents,
          platformDiscountCents: p.platformDiscountCents,
          amountDueCents: p.amountDueCents,
          amountCapturedCents: p.amountCapturedCents,
          platformFeeCents: p.platformFeeCents,
          stripeApplicationFeeCents: p.stripeApplicationFeeCents,
          stripePaymentIntentId: p.stripePaymentIntentId,
          stripeCheckoutSessionId: p.stripeCheckoutSessionId,
          manualReferenceNote: p.manualReferenceNote,
          confirmedAt: p.confirmedAt,
          confirmedByName: p.confirmedByUserId ? this.nameOf(p.confirmedByUserId) : null,
          failureReason: p.failureReason,
          refundedCents: totals.succeededRefunded,
          refundableCents: p.status === 'succeeded' ? Math.max(0, p.amountCapturedCents - totals.reservedRefunded) : 0,
          createdAt: p.createdAt,
        };
      });
  }

  async listHostOfflineFees(hostId: ID): Promise<OfflineFeeView[]> {
    await this.network();
    this.syncFromStore();
    this.authorise(hostId, 'finance.view');
    return this.db.offlinePlatformFeeRecords
      .filter((f) => f.hostId === hostId)
      .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))
      .map((f) => ({
        id: f.id,
        bookingId: f.bookingId,
        bookingReference: this.db.bookings.find((b) => b.id === f.bookingId)?.bookingReference ?? null,
        paymentId: f.paymentId,
        feeSource: f.feeSource,
        feeAmountCents: f.feeAmountCents,
        currency: f.currency,
        status: f.status,
        settlementReference: f.settlementReference,
        notes: f.notes,
        recordedAt: f.recordedAt,
        settledAt: f.settledAt,
      }));
  }

  async getHostFinancialSummary(hostId: ID): Promise<HostFinancialSummaryView> {
    await this.network();
    this.syncFromStore();
    this.authorise(hostId, 'finance.view');
    let stripeGrossCapturedCents = 0;
    let stripePlatformFeeCents = 0;
    let manualGrossConfirmedCents = 0;
    let awaitingManualCount = 0;
    let awaitingManualCents = 0;
    let discountHostFundedCents = 0;
    let discountPlatformFundedCents = 0;

    for (const p of this.db.payments) {
      if (p.hostId !== hostId) continue;
      if (p.status === 'succeeded') {
        discountHostFundedCents += p.hostDiscountCents;
        discountPlatformFundedCents += p.platformDiscountCents;
        if (p.method === 'stripe_card') {
          stripeGrossCapturedCents += p.amountCapturedCents;
          stripePlatformFeeCents += p.platformFeeCents;
        } else {
          manualGrossConfirmedCents += p.amountCapturedCents;
        }
      } else if (p.status === 'awaiting_manual_confirmation') {
        awaitingManualCount += 1;
        awaitingManualCents += p.amountDueCents;
      }
    }

    let stripeRefundedCents = 0;
    let manualRefundedCents = 0;
    let pendingRefundCount = 0;
    for (const r of this.db.refunds) {
      if (r.hostId !== hostId) continue;
      if (r.status === 'succeeded') {
        if (r.refundMethod === 'stripe_refund') stripeRefundedCents += r.amountCents;
        else manualRefundedCents += r.amountCents;
      } else if (r.status === 'requested' || r.status === 'pending_provider') {
        pendingRefundCount += 1;
      }
    }

    let offlineFeesAccruedCents = 0;
    let offlineFeesSettledCents = 0;
    for (const f of this.db.offlinePlatformFeeRecords) {
      if (f.hostId !== hostId) continue;
      if (f.status === 'accrued' || f.status === 'invoiced') offlineFeesAccruedCents += f.feeAmountCents;
      else if (f.status === 'settled') offlineFeesSettledCents += f.feeAmountCents;
    }

    return {
      currency: 'AUD',
      stripeGrossCapturedCents,
      stripePlatformFeeCents,
      stripeRefundedCents,
      manualGrossConfirmedCents,
      manualRefundedCents,
      awaitingManualCount,
      awaitingManualCents,
      offlineFeesAccruedCents,
      offlineFeesSettledCents,
      pendingRefundCount,
      discountHostFundedCents,
      discountPlatformFundedCents,
    };
  }

  async listHostRefunds(hostId: ID): Promise<RefundView[]> {
    await this.network();
    this.syncFromStore();
    this.authoriseAny(hostId, ['finance.view', 'refunds.manage']);
    return this.db.refunds
      .filter((r) => r.hostId === hostId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((r) => ({
        id: r.id,
        paymentId: r.paymentId,
        bookingId: r.bookingId,
        bookingReference: r.bookingId ? (this.db.bookings.find((b) => b.id === r.bookingId)?.bookingReference ?? null) : null,
        refundMethod: r.refundMethod,
        status: r.status,
        amountCents: r.amountCents,
        platformFeeRefundedCents: r.platformFeeRefundedCents,
        currency: r.currency,
        reason: r.reason,
        reasonDetail: r.reasonDetail,
        stripeRefundId: r.stripeRefundId,
        requestedByName: this.nameOf(r.requestedByUserId),
        failureReason: r.failureReason,
        processedAt: r.processedAt,
        createdAt: r.createdAt,
      }));
  }

  /**
   * Submits a refund request.
   * For Stripe payments, status ALWAYS stays 'pending_provider' until a verified refund webhook confirms it.
   * For manual Cash/PayID payments, status becomes 'succeeded' immediately.
   */
  async requestRefund(hostId: ID, input: RequestRefundInput): Promise<RefundView> {
    await this.network();
    return this.withStorageLock(() => {
      this.syncFromStore();
      const { user } = this.authorise(hostId, 'refunds.manage');
      const pay = this.db.payments.find((p) => p.id === input.paymentId && p.hostId === hostId);
      if (!pay) throw new ApiError('not_found', "We couldn't find that payment.");
      if (pay.status !== 'succeeded') {
        throw new ApiError('conflict', 'Only paid payments can be refunded.');
      }
      if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
        throw new ApiError('validation', 'Refund amount must be a positive whole number of cents.');
      }
      const feeRefund = input.platformFeeRefundedCents ?? 0;
      if (!Number.isInteger(feeRefund) || feeRefund < 0) {
        throw new ApiError('validation', 'Platform fee refund must be zero or a positive number of cents.');
      }

      const totals = this.refundableTotals(pay.id);
      if (totals.reservedRefunded + input.amountCents > pay.amountCapturedCents) {
        const left = Math.max(0, pay.amountCapturedCents - totals.reservedRefunded);
        throw new ApiError(
          'conflict',
          `Refund exceeds remaining refundable balance (${formatMoneyCents(left, pay.currency)}).`,
        );
      }
      if (totals.feeRefunded + feeRefund > pay.platformFeeCents) {
        throw new ApiError('conflict', 'Platform fee refund exceeds the original platform fee.');
      }

      const refundMethod: RefundMethod =
        pay.method === 'stripe_card' ? 'stripe_refund' : pay.method === 'cash' ? 'manual_cash' : 'manual_payid';
      const isStripe = refundMethod === 'stripe_refund';
      const nowIso = this.nowIso();

      const refund: RefundRecord = {
        id: uid('ref'),
        hostId,
        paymentId: pay.id,
        bookingId: pay.bookingId,
        classPassId: pay.classPassId,
        requestedByUserId: user.id,
        refundMethod,
        status: isStripe ? 'pending_provider' : 'succeeded',
        amountCents: input.amountCents,
        platformFeeRefundedCents: feeRefund,
        creditsClawbackRequested: null,
        currency: pay.currency,
        reason: input.reason,
        reasonDetail: input.reasonDetail?.trim() || null,
        stripeRefundId: isStripe ? `re_test_${uid('r').slice(2, 16)}` : null,
        failureReason: null,
        processedAt: isStripe ? null : nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.db.refunds.push(refund);
      this.audit(
        hostId,
        user.id,
        'refund.recorded',
        refund.stripeRefundId ?? refund.id,
        `${refund.status} ${formatMoneyCents(refund.amountCents, refund.currency)}`,
        refund.id,
      );
      this.emitNotification({
        recipientUserId: pay.userId,
        hostId,
        category: 'payment',
        title: isStripe ? 'Refund submitted to Stripe' : 'Manual refund recorded',
        body: `${formatMoneyCents(refund.amountCents, refund.currency)} for ${this.resolveBookingActivityTitle(pay.bookingId ? this.db.bookings.find((b) => b.id === pay.bookingId) : undefined)}.`,
        actionPath: pay.bookingId ? `/bookings/${pay.bookingId}` : '/home',
        relatedEntityType: 'refund',
        relatedEntityId: refund.id,
        dedupKey: `ref_req_${refund.id}`,
      });
      this.commit();
      return {
        id: refund.id,
        paymentId: refund.paymentId,
        bookingId: refund.bookingId,
        bookingReference: refund.bookingId ? (this.db.bookings.find((b) => b.id === refund.bookingId)?.bookingReference ?? null) : null,
        refundMethod: refund.refundMethod,
        status: refund.status,
        amountCents: refund.amountCents,
        platformFeeRefundedCents: refund.platformFeeRefundedCents,
        currency: refund.currency,
        reason: refund.reason,
        reasonDetail: refund.reasonDetail,
        stripeRefundId: refund.stripeRefundId,
        requestedByName: this.nameOf(refund.requestedByUserId),
        failureReason: refund.failureReason,
        processedAt: refund.processedAt,
        createdAt: refund.createdAt,
      };
    });
  }

  // ─── Host-Funded Discount Codes ('discounts.manage') ────────────────────────

  async listHostDiscountCodes(hostId: ID): Promise<DiscountCode[]> {
    await this.network();
    this.syncFromStore();
    this.authorise(hostId, 'discounts.manage');
    return this.db.discountCodes
      .filter((c) => c.fundingSource === 'host' && c.ownerHostId === hostId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((c) => ({ ...c }));
  }

  async upsertHostDiscountCode(hostId: ID, input: UpsertDiscountCodeInput): Promise<DiscountCode> {
    await this.network();
    return this.withStorageLock(() => {
      this.syncFromStore();
      const { user } = this.authorise(hostId, 'discounts.manage');
      const errors = new FieldErrors();

      const existing = input.id
        ? this.db.discountCodes.find((c) => c.id === input.id && c.fundingSource === 'host' && c.ownerHostId === hostId)
        : undefined;
      if (input.id && !existing) throw new ApiError('not_found', "We couldn't find that discount code.");

      const code = input.code.trim().toUpperCase();
      if (!/^[A-Z0-9][A-Z0-9_-]{1,31}$/.test(code)) {
        errors.add('code', 'Use 2-32 uppercase letters, numbers, dashes or underscores.');
      }
      const conflict = this.db.discountCodes.find(
        (c) =>
          c.id !== existing?.id &&
          c.code === code &&
          (c.fundingSource === 'platform' || c.ownerHostId === hostId),
      );
      if (conflict) {
        errors.add('code', 'That discount code is already in use.');
      }

      let percentBps: number | null = null;
      let amountOffCents: number | null = null;
      let currency: string | null = null;
      if (input.discountType === 'percent') {
        if (!Number.isInteger(input.percentBps) || (input.percentBps ?? 0) < 1 || (input.percentBps ?? 0) > 10000) {
          errors.add('percentBps', 'Enter a percentage between 0.01% and 100%.');
        } else {
          percentBps = input.percentBps!;
        }
      } else {
        currency = (input.currency ?? 'AUD').trim().toUpperCase();
        if (!/^[A-Z]{3}$/.test(currency)) errors.add('currency', 'Use a 3-letter currency code such as AUD.');
        if (!Number.isInteger(input.amountOffCents) || (input.amountOffCents ?? 0) <= 0) {
          errors.add('amountOffCents', 'Enter a discount amount above $0.00.');
        } else {
          amountOffCents = input.amountOffCents!;
        }
      }

      let targetEventId: ID | null = null;
      if (input.scopeType === 'specific_event') {
        const ev = this.db.events.find((e) => e.id === input.targetEventId && e.hostId === hostId);
        if (!ev) errors.add('targetEventId', 'Choose one of your events.');
        else targetEventId = ev.id;
      }

      if (input.startsAt && Number.isNaN(Date.parse(input.startsAt))) errors.add('startsAt', 'Enter a valid start date.');
      if (input.expiresAt && Number.isNaN(Date.parse(input.expiresAt))) errors.add('expiresAt', 'Enter a valid expiry date.');
      if (input.startsAt && input.expiresAt && Date.parse(input.expiresAt) <= Date.parse(input.startsAt)) {
        errors.add('expiresAt', 'Expiry date must be after the start date.');
      }
      if (input.maxRedemptions !== undefined && input.maxRedemptions !== null && (!Number.isInteger(input.maxRedemptions) || input.maxRedemptions < 1)) {
        errors.add('maxRedemptions', 'Maximum uses must be a whole number of at least 1.');
      }
      if (
        input.maxRedemptionsPerUser !== undefined &&
        input.maxRedemptionsPerUser !== null &&
        (!Number.isInteger(input.maxRedemptionsPerUser) || input.maxRedemptionsPerUser < 1)
      ) {
        errors.add('maxRedemptionsPerUser', 'Per-user limit must be a whole number of at least 1.');
      }

      errors.throwIfAny();

      const nowIso = this.nowIso();
      const record: DiscountCode = {
        id: existing?.id ?? uid('disc'),
        fundingSource: 'host',
        ownerHostId: hostId,
        code,
        discountType: input.discountType,
        percentBps,
        amountOffCents,
        currency,
        scopeType: input.scopeType,
        targetHostId: hostId,
        targetEventId,
        targetClassSeriesId: null,
        maxRedemptions: input.maxRedemptions ?? null,
        redemptionsCount: existing?.redemptionsCount ?? 0,
        maxRedemptionsPerUser: input.maxRedemptionsPerUser ?? null,
        startsAt: input.startsAt ? new Date(input.startsAt).toISOString() : null,
        expiresAt: input.expiresAt ? new Date(input.expiresAt).toISOString() : null,
        isActive: input.isActive ?? existing?.isActive ?? true,
        createdByUserId: existing?.createdByUserId ?? user.id,
        createdAt: existing?.createdAt ?? nowIso,
        updatedAt: nowIso,
      };
      if (existing) Object.assign(existing, record);
      else this.db.discountCodes.push(record);
      this.audit(hostId, user.id, 'discount.upserted', record.code, record.scopeType, record.id);
      this.commit();
      return { ...record };
    });
  }

  async setDiscountCodeActive(hostId: ID, codeId: ID, isActive: boolean): Promise<DiscountCode> {
    await this.network();
    return this.withStorageLock(() => {
      this.syncFromStore();
      const { user } = this.authorise(hostId, 'discounts.manage');
      const code = this.db.discountCodes.find((c) => c.id === codeId && c.fundingSource === 'host' && c.ownerHostId === hostId);
      if (!code) throw new ApiError('not_found', "We couldn't find that discount code.");
      code.isActive = isActive;
      code.updatedAt = this.nowIso();
      this.audit(hostId, user.id, 'discount.status_changed', code.code, isActive ? 'active' : 'paused', code.id);
      this.commit();
      return { ...code };
    });
  }

  // ─── Verified Stripe Webhook Ingestion (test mode; idempotent replay) ───────

  async processVerifiedStripeWebhook(
    rawBody: string,
    signatureHeader: string,
    secret: string,
    nowSec?: number,
  ): Promise<{ result: 'processed' | 'duplicate_ignored' | 'ignored'; stripeEventId: string }> {
    const valid = await verifyStripeWebhookSignature(rawBody, signatureHeader, secret, nowSec);
    if (!valid) {
      throw new ApiError('unauthenticated', 'Invalid Stripe webhook signature.');
    }
    let event: StripeWebhookPayload;
    try {
      event = JSON.parse(rawBody) as StripeWebhookPayload;
    } catch {
      throw new ApiError('validation', 'Webhook payload is not valid JSON.');
    }
    if (!event.id || !event.type || !event.data?.object) {
      throw new ApiError('validation', 'Webhook payload is missing required fields.');
    }
    if (event.livemode) {
      throw new ApiError('forbidden', 'Live Stripe webhook events are rejected by the test-mode adapter.');
    }
    return this.withStorageLock(() => {
      this.syncFromStore();
      return this.applyStripeWebhookInternal(event);
    });
  }

  /**
   * Local demo-mode test webhook trigger. Signs the synthetic event with DEMO_WEBHOOK_SECRET and
   * executes the exact same HMAC verification + idempotent handler as `processVerifiedStripeWebhook`.
   * Restricted to the booking participant or a host member with `payments.settings`/`refunds.manage`.
   */
  async simulateTestStripeWebhook(event: StripeWebhookPayload): Promise<{ result: 'processed' | 'duplicate_ignored' | 'ignored'; stripeEventId: string }> {
    await this.network();
    this.syncFromStore();
    const user = this.requireUser();
    if (event.livemode) {
      throw new ApiError('forbidden', 'Live Stripe events cannot be simulated.');
    }

    const obj = event.data.object;
    const objId = typeof obj.id === 'string' ? obj.id : null;
    const piId = typeof obj.payment_intent === 'string' ? obj.payment_intent : objId;
    const refId = objId;
    const pay =
      this.db.payments.find(
        (p) => (objId && p.stripeCheckoutSessionId === objId) || (piId && p.stripePaymentIntentId === piId),
      ) ??
      (refId
        ? (() => {
            const rf = this.db.refunds.find((r) => r.stripeRefundId === refId);
            return rf ? this.db.payments.find((p) => p.id === rf.paymentId) : undefined;
          })()
        : undefined);

    if (!pay) throw new ApiError('not_found', "We couldn't find the payment for this simulated Stripe event.");
    const isOwnerOfPayment = pay.userId === user.id;
    const host = this.db.hosts.find((h) => h.id === pay.hostId);
    const mem = host ? this.liveMembership(host.id, user.id) : undefined;
    const holderId = host ? this.paymentSettingsHolder(host) : null;
    const isHostAuthorised =
      !!mem && (can(mem, holderId, 'refunds.manage') || can(mem, holderId, 'payments.settings'));
    if (!isOwnerOfPayment && !isHostAuthorised) {
      throw new ApiError('forbidden', "You don't have permission to simulate webhooks for this payment.");
    }

    const rawBody = JSON.stringify(event);
    const tsSec = Math.floor(this.clock().getTime() / 1000);
    const sig = await signStripeWebhookPayload(rawBody, DEMO_WEBHOOK_SECRET, tsSec);
    return this.processVerifiedStripeWebhook(rawBody, sig, DEMO_WEBHOOK_SECRET, tsSec);
  }

  private applyStripeWebhookInternal(event: StripeWebhookPayload): {
    result: 'processed' | 'duplicate_ignored' | 'ignored';
    stripeEventId: string;
  } {
    if (this.db.stripeWebhookEvents.some((w) => w.stripeEventId === event.id)) {
      return { result: 'duplicate_ignored', stripeEventId: event.id };
    }
    const nowIso = this.nowIso();
    const record = {
      id: uid('wh'),
      stripeEventId: event.id,
      eventType: event.type,
      stripeAccountId: event.account ?? null,
      apiVersion: event.api_version ?? null,
      livemode: false,
      payload: event.data.object,
      processingStatus: 'processing' as const,
      attempts: 1,
      lastError: null as string | null,
      receivedAt: nowIso,
      processedAt: null as string | null,
    };
    this.db.stripeWebhookEvents.push(record);

    const obj = event.data.object;
    const objId = typeof obj.id === 'string' ? obj.id : null;
    let outcome: 'processed' | 'ignored' = 'processed';

    if (event.type === 'checkout.session.completed' || event.type === 'payment_intent.succeeded') {
      const sessionId = event.type === 'checkout.session.completed' ? objId : null;
      const piId = event.type === 'checkout.session.completed'
        ? (typeof obj.payment_intent === 'string' ? obj.payment_intent : null)
        : objId;
      const chargeId = typeof obj.latest_charge === 'string' ? obj.latest_charge : null;
      const amountReported =
        typeof obj.amount_received === 'number'
          ? obj.amount_received
          : typeof obj.amount_total === 'number'
            ? obj.amount_total
            : null;

      const pay = this.db.payments.find(
        (p) => (sessionId && p.stripeCheckoutSessionId === sessionId) || (piId && p.stripePaymentIntentId === piId),
      );
      if (!pay) {
        outcome = 'ignored';
      } else if (amountReported !== null && amountReported !== pay.amountDueCents) {
        record.lastError = `Amount mismatch: expected ${pay.amountDueCents}, got ${amountReported}.`;
        this.db.stripeWebhookEvents[this.db.stripeWebhookEvents.length - 1] = {
          ...record,
          processingStatus: 'failed',
          processedAt: nowIso,
        };
        this.commit();
        throw new ApiError('conflict', 'Webhook payment amount does not match booking total.');
      } else if (pay.status !== 'succeeded') {
        const booking = pay.bookingId ? this.db.bookings.find((b) => b.id === pay.bookingId) : undefined;
        if (booking) {
          if (booking.status === 'pending_payment') {
            booking.status = 'confirmed';
            booking.paymentStatus = 'succeeded';
            booking.holdExpiresAt = null;
            if (!booking.attendanceRecordedAt) {
              booking.attendanceStatus =
                this.resolveBookingAttendanceMode(booking) === 'disabled' ? 'not_applicable' : 'unrecorded';
            }
            booking.updatedAt = nowIso;
            for (const r of this.db.discountRedemptions) {
              if (r.bookingId === booking.id && r.status === 'held') {
                r.status = 'applied';
                r.updatedAt = nowIso;
              }
            }
            this.emitNotification({
              recipientUserId: booking.userId,
              hostId: booking.hostId,
              category: 'booking',
              title: `Booking confirmed: ${this.resolveBookingActivityTitle(booking)}`,
              body: `Payment succeeded for booking ${booking.bookingReference}.`,
              actionPath: `/bookings/${booking.id}`,
              relatedEntityType: 'booking',
              relatedEntityId: booking.id,
              dedupKey: `bkg_conf_${booking.id}`,
            });
            this.audit(
              pay.hostId,
              pay.userId,
              'payment.stripe_confirmed',
              booking.bookingReference,
              `${event.id} ${formatMoneyCents(pay.amountDueCents, pay.currency)}`,
              pay.id,
            );
          } else if (booking.status === 'expired' || booking.status === 'cancelled') {
            // Late Stripe capture after hold expiry or cancellation: reclaim capacity if available, else queue duplicate refund.
            let okCap = true;
            if (booking.targetKind === 'event' && booking.eventId) {
              const ev = this.db.events.find((e) => e.id === booking.eventId);
              const items = this.db.bookingItems.filter((bi) => bi.bookingId === booking.id);
              const qtyByTier = new Map<ID, number>();
              let totalQty = 0;
              for (const bi of items) {
                if (bi.ticketTypeId) qtyByTier.set(bi.ticketTypeId, (qtyByTier.get(bi.ticketTypeId) ?? 0) + bi.quantity);
                totalQty += bi.quantity;
              }
              for (const [tierId, q] of qtyByTier.entries()) {
                const tier = this.db.eventTicketTypes.find((t) => t.id === tierId);
                if (!tier || (tier.capacity !== null && tier.quantityAllocated + q > tier.capacity)) okCap = false;
              }
              if (!ev || (ev.overallCapacity !== null && ev.totalAllocated + totalQty > ev.overallCapacity)) okCap = false;
              if (okCap && ev) {
                for (const [tierId, q] of qtyByTier.entries()) {
                  const tier = this.db.eventTicketTypes.find((t) => t.id === tierId)!;
                  tier.quantityAllocated += q;
                  tier.updatedAt = nowIso;
                }
                ev.totalAllocated += totalQty;
                ev.updatedAt = nowIso;
                booking.status = 'confirmed';
                booking.paymentStatus = 'succeeded';
                booking.holdExpiresAt = null;
                if (!booking.attendanceRecordedAt) {
                  booking.attendanceStatus =
                    this.resolveBookingAttendanceMode(booking) === 'disabled' ? 'not_applicable' : 'unrecorded';
                }
                booking.updatedAt = nowIso;
              }
            } else if (booking.targetKind === 'class' && booking.classSessionId) {
              const cs = this.db.classSessions.find((s) => s.id === booking.classSessionId);
              if (!cs || (cs.effectiveCapacity !== null && cs.spotsAllocated + 1 > cs.effectiveCapacity)) {
                okCap = false;
              } else {
                cs.spotsAllocated += 1;
                cs.updatedAt = nowIso;
                booking.status = 'confirmed';
                booking.paymentStatus = 'succeeded';
                booking.holdExpiresAt = null;
                if (!booking.attendanceRecordedAt) {
                  booking.attendanceStatus =
                    this.resolveBookingAttendanceMode(booking) === 'disabled' ? 'not_applicable' : 'unrecorded';
                }
                booking.updatedAt = nowIso;
              }
            } else {
              okCap = false;
            }
            if (!okCap) {
              booking.paymentStatus = 'succeeded';
              booking.updatedAt = nowIso;
              this.db.refunds.push({
                id: uid('ref'),
                hostId: pay.hostId,
                paymentId: pay.id,
                bookingId: booking.id,
                classPassId: null,
                requestedByUserId: pay.userId,
                refundMethod: 'stripe_refund',
                status: 'requested',
                amountCents: pay.amountDueCents,
                platformFeeRefundedCents: pay.platformFeeCents,
                creditsClawbackRequested: null,
                currency: pay.currency,
                reason: 'duplicate',
                reasonDetail: 'Automatic refund requested: capacity filled or booking closed before late Stripe payment.',
                stripeRefundId: null,
                failureReason: null,
                processedAt: null,
                createdAt: nowIso,
                updatedAt: nowIso,
              });
              this.audit(
                pay.hostId,
                pay.userId,
                'refund.oversell_auto_requested',
                booking.bookingReference,
                event.id,
                pay.id,
              );
            }
          }
        }
        pay.status = 'succeeded';
        pay.amountCapturedCents = pay.amountDueCents;
        pay.confirmedAt = nowIso;
        if (chargeId) pay.stripeChargeId = chargeId;
        if (piId) pay.stripePaymentIntentId = piId;
        pay.updatedAt = nowIso;
      }
    } else if (event.type === 'payment_intent.payment_failed') {
      const piId = objId;
      const reason = typeof obj.failure_message === 'string' ? obj.failure_message : 'Card payment failed.';
      const pay = this.db.payments.find((p) => piId && p.stripePaymentIntentId === piId);
      if (!pay) outcome = 'ignored';
      else if (pay.status !== 'succeeded') {
        pay.status = 'failed';
        pay.failureReason = reason;
        pay.updatedAt = nowIso;
        const booking = pay.bookingId ? this.db.bookings.find((b) => b.id === pay.bookingId) : undefined;
        if (booking && booking.status === 'pending_payment') {
          booking.paymentStatus = 'failed';
          booking.updatedAt = nowIso;
          this.emitNotification({
            recipientUserId: booking.userId,
            hostId: booking.hostId,
            category: 'payment',
            title: `Card payment failed: ${this.resolveBookingActivityTitle(booking)}`,
            body: `${reason} Booking ${booking.bookingReference} requires a retry before it can be confirmed.`,
            actionPath: `/bookings/${booking.id}`,
            relatedEntityType: 'payment',
            relatedEntityId: pay.id,
            dedupKey: `pay_fail_${pay.id}_${event.id}`,
          });
        }
      }
    } else if (event.type === 'checkout.session.expired') {
      const sessionId = objId;
      const pay = this.db.payments.find((p) => sessionId && p.stripeCheckoutSessionId === sessionId);
      if (!pay) outcome = 'ignored';
      else if (pay.status === 'initiated' || pay.status === 'pending_customer_action' || pay.status === 'failed') {
        pay.status = 'expired';
        pay.updatedAt = nowIso;
        const booking = pay.bookingId ? this.db.bookings.find((b) => b.id === pay.bookingId) : undefined;
        if (booking && booking.status === 'pending_payment') {
          const items = this.db.bookingItems.filter((bi) => bi.bookingId === booking.id);
          if (booking.targetKind === 'event' && booking.eventId) {
            const ev = this.db.events.find((e) => e.id === booking.eventId);
            let rel = 0;
            for (const bi of items) {
              const tier = bi.ticketTypeId ? this.db.eventTicketTypes.find((t) => t.id === bi.ticketTypeId) : undefined;
              if (tier) {
                tier.quantityAllocated = Math.max(0, tier.quantityAllocated - bi.quantity);
                tier.updatedAt = nowIso;
              }
              rel += bi.quantity;
            }
            if (ev) {
              ev.totalAllocated = Math.max(0, ev.totalAllocated - rel);
              ev.updatedAt = nowIso;
            }
          } else if (booking.targetKind === 'class' && booking.classSessionId) {
            const cs = this.db.classSessions.find((s) => s.id === booking.classSessionId);
            if (cs) {
              cs.spotsAllocated = Math.max(0, cs.spotsAllocated - 1);
              cs.updatedAt = nowIso;
            }
          }
          this.reverseHeldDiscountRedemptions(booking.id, nowIso);
          booking.status = 'expired';
          booking.paymentStatus = 'expired';
          booking.updatedAt = nowIso;
          this.emitNotification({
            recipientUserId: booking.userId,
            hostId: booking.hostId,
            category: 'payment',
            title: `Checkout expired: ${this.resolveBookingActivityTitle(booking)}`,
            body: `Booking ${booking.bookingReference} hold expired cleanly without charge.`,
            actionPath: `/bookings/${booking.id}`,
            relatedEntityType: 'booking',
            relatedEntityId: booking.id,
            dedupKey: `bkg_exp_${booking.id}`,
          });
        }
      }
    } else if (event.type === 'refund.updated' || event.type === 'charge.refunded') {
      const refId = typeof obj.id === 'string' && event.type === 'refund.updated'
        ? obj.id
        : typeof obj.refund_id === 'string'
          ? obj.refund_id
          : null;
      const refund = refId ? this.db.refunds.find((r) => r.stripeRefundId === refId) : undefined;
      if (!refund) {
        outcome = 'ignored';
      } else {
        const rawStatus = typeof obj.status === 'string' ? obj.status : event.type === 'charge.refunded' ? 'succeeded' : 'pending';
        const nextStatus: RefundStatus =
          rawStatus === 'succeeded'
            ? 'succeeded'
            : rawStatus === 'failed'
              ? 'failed'
              : rawStatus === 'canceled' || rawStatus === 'cancelled'
                ? 'cancelled'
                : 'pending_provider';
        refund.status = nextStatus;
        if (nextStatus === 'succeeded') {
          refund.processedAt = nowIso;
          const refundPay = this.db.payments.find((p) => p.id === refund.paymentId);
          if (refundPay) {
            this.emitNotification({
              recipientUserId: refundPay.userId,
              hostId: refund.hostId,
              category: 'payment',
              title: `Refund confirmed: ${formatMoneyCents(refund.amountCents, refund.currency)}`,
              body: `Stripe confirmed the refund for ${this.resolveBookingActivityTitle(refund.bookingId ? this.db.bookings.find((b) => b.id === refund.bookingId) : undefined)}.`,
              actionPath: refund.bookingId ? `/bookings/${refund.bookingId}` : '/home',
              relatedEntityType: 'refund',
              relatedEntityId: refund.id,
              dedupKey: `ref_done_${refund.id}`,
            });
          }
        }
        if (nextStatus === 'failed' && typeof obj.failure_reason === 'string') refund.failureReason = obj.failure_reason;
        refund.updatedAt = nowIso;
      }
    } else {
      outcome = 'ignored';
    }

    this.db.stripeWebhookEvents[this.db.stripeWebhookEvents.length - 1] = {
      ...record,
      processingStatus: outcome,
      processedAt: nowIso,
    };
    this.commit();
    return { result: outcome, stripeEventId: event.id };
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
        lateCancelCutoffMinutes: null,
        lateCancelForfeitsCredit: false,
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

  // ─── Module 5: Host Bookings, Attendance, Restrictions, Passes, Reports & Notifications ───

  private toHostBookingView(booking: BookingRecord, canSeeFinanceAndEmail: boolean): HostBookingView {
    const rawItems = this.db.bookingItems.filter((bi) => bi.bookingId === booking.id);
    let activityTitle = 'Activity booking';
    let startsAt = booking.createdAt;
    let endsAt = booking.createdAt;
    let timezone = this.db.hosts.find((h) => h.id === booking.hostId)?.timezone ?? 'Australia/Melbourne';
    let location = '';
    let parentSeriesId: ID | null = null;
    let trackingMode: AttendanceTrackingMode = 'optional';

    if (booking.targetKind === 'event' && booking.eventId) {
      const ev = this.db.events.find((e) => e.id === booking.eventId);
      if (ev) {
        activityTitle = ev.title;
        startsAt = ev.startsAt;
        endsAt = ev.endsAt;
        timezone = ev.timezone;
        location = [ev.venueName, ev.suburb || ev.city].filter(Boolean).join(', ');
        trackingMode = ev.attendanceTrackingMode ?? 'optional';
      }
    } else if (booking.targetKind === 'class' && booking.classSessionId) {
      const cs = this.db.classSessions.find((s) => s.id === booking.classSessionId);
      const series = cs ? this.db.classSeries.find((c) => c.id === cs.classSeriesId) : undefined;
      if (cs && series) {
        parentSeriesId = series.id;
        activityTitle = series.title;
        startsAt = cs.startsAt;
        endsAt = cs.endsAt;
        timezone = series.timezone;
        location = [cs.locationOverride ?? series.defaultLocation, series.suburb || series.city].filter(Boolean).join(', ');
        trackingMode = series.attendanceTrackingMode ?? 'optional';
      }
    }

    const participant = this.db.users.find((u) => u.id === booking.userId);
    const items: HostBookingItemView[] = rawItems.map((bi) => {
      const settlementMethod = bi.settlementMethod ?? (bi.itemKind === 'event_ticket' ? 'event_ticket' : 'drop_in');
      const label =
        bi.itemKind === 'event_ticket'
          ? (bi.ticketTypeNameSnapshot ??
            this.db.eventTicketTypes.find((t) => t.id === bi.ticketTypeId)?.name ??
            'Event ticket')
          : settlementMethod === 'class_credit'
            ? 'Class Pass credit'
            : bi.unitPriceCentsSnapshot === 0
              ? 'Free class spot'
              : 'Drop-in spot';
      return {
        id: bi.id,
        itemKind: bi.itemKind,
        label,
        settlementMethod,
        pricingTier: bi.pricingTierSnapshot,
        quantity: bi.quantity,
        creditCostSnapshot: bi.creditCostSnapshot ?? null,
        lineNetDueCents: canSeeFinanceAndEmail ? (bi.lineNetDueCents ?? bi.lineGrossCents) : null,
        unitPriceCents: canSeeFinanceAndEmail ? bi.unitPriceCentsSnapshot : null,
      };
    });

    const totalQuantity = items.reduce((s, item) => s + item.quantity, 0);
    const creditsUsed = items.reduce(
      (s, item) => s + (item.settlementMethod === 'class_credit' ? (item.creditCostSnapshot ?? 0) : 0),
      0,
    );
    const itemsSummary =
      items.length > 0
        ? items.map((i) => `${i.quantity} × ${i.label}`).join(', ')
        : '1 spot';
    const payment = this.db.payments.find((p) => p.bookingId === booking.id);
    const nowMs = this.clock().getTime();
    const hasActiveRestriction = this.db.hostParticipantRestrictions.some(
      (r) => r.hostId === booking.hostId && r.userId === booking.userId && this.isRestrictionCurrentlyEnforced(r, nowMs),
    );

    return {
      id: booking.id,
      bookingReference: booking.bookingReference,
      targetKind: booking.targetKind,
      eventId: booking.eventId,
      classSessionId: booking.classSessionId,
      parentSeriesId,
      activityTitle,
      startsAt,
      endsAt,
      timezone,
      location,
      participantUserId: booking.userId,
      participantName: this.nameOf(booking.userId),
      participantEmail: canSeeFinanceAndEmail ? (participant?.email ?? null) : null,
      status: booking.status,
      paymentStatus: booking.paymentStatus,
      paymentMethod: payment?.method ?? booking.paymentMethod ?? null,
      totalCents: canSeeFinanceAndEmail ? booking.totalCents : null,
      currency: booking.currency,
      totalQuantity,
      usesClassPass: creditsUsed > 0,
      creditsUsed,
      attendanceTrackingMode: trackingMode,
      attendanceStatus: this.effectiveBookingAttendanceStatus(booking),
      checkedInCount: booking.checkedInCount ?? 0,
      attendanceRecordedAt: booking.attendanceRecordedAt ?? null,
      attendanceRecordedByName: booking.attendanceRecordedBy ? this.nameOf(booking.attendanceRecordedBy) : null,
      hasActiveRestriction,
      itemsSummary,
      items,
      createdAt: booking.createdAt,
      cancelledAt: booking.cancelledAt,
      cancellationReason: booking.cancellationReason,
    };
  }

  async listHostBookings(hostId: ID, filters?: HostBookingsFilter): Promise<HostBookingView[]> {
    await this.network();
    this.syncFromStore();
    const { host, membership } = this.authorise(hostId, 'bookings.view');
    const holderId = this.paymentSettingsHolder(host);
    const canSeeFinanceAndEmail = membership.role === 'owner' || can(membership, holderId, 'finance.view');
    const q = filters?.query?.trim().toLowerCase() ?? '';

    return this.db.bookings
      .filter((b) => b.hostId === hostId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((b) => this.toHostBookingView(b, canSeeFinanceAndEmail))
      .filter((row) => {
        if (filters?.targetKind && filters.targetKind !== 'all' && row.targetKind !== filters.targetKind) return false;
        if (filters?.eventId && row.eventId !== filters.eventId) return false;
        if (filters?.seriesId && row.parentSeriesId !== filters.seriesId) return false;
        if (filters?.classSessionId && row.classSessionId !== filters.classSessionId) return false;
        if (filters?.status && filters.status !== 'all' && row.status !== filters.status) return false;
        if (filters?.paymentStatus && filters.paymentStatus !== 'all' && row.paymentStatus !== filters.paymentStatus) {
          return false;
        }
        if (
          filters?.attendanceStatus &&
          filters.attendanceStatus !== 'all' &&
          row.attendanceStatus !== filters.attendanceStatus
        ) {
          return false;
        }
        if (q) {
          const hay = [
            row.bookingReference,
            row.participantName,
            row.activityTitle,
            row.itemsSummary,
            ...(canSeeFinanceAndEmail && row.participantEmail ? [row.participantEmail] : []),
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
  }

  async getHostBookingDetail(hostId: ID, bookingId: ID): Promise<HostBookingView> {
    await this.network();
    this.syncFromStore();
    const { host, membership } = this.authorise(hostId, 'bookings.view');
    const holderId = this.paymentSettingsHolder(host);
    const canSeeFinanceAndEmail = membership.role === 'owner' || can(membership, holderId, 'finance.view');
    const booking = this.db.bookings.find((b) => b.id === bookingId && b.hostId === hostId);
    if (!booking) throw new ApiError('not_found', "We couldn't find that booking.");
    return this.toHostBookingView(booking, canSeeFinanceAndEmail);
  }

  /**
   * Records attendance matching SQL `public.record_booking_attendance` RPC rules:
   * - Requires 'attendance.record'
   * - Confirmed bookings only, and parent activity must have attendanceTrackingMode = 'optional'
   * - Never mutates booking status, payments, class pass credits, or automated restrictions
   * - Records immutable `attendance.recorded` audit log entry.
   */
  async recordBookingAttendance(hostId: ID, bookingId: ID, input: RecordAttendanceInput): Promise<HostBookingView> {
    await this.network();
    return this.withStorageLock(() => {
      this.syncFromStore();
      const { user, host, membership } = this.authorise(hostId, 'attendance.record');
      const holderId = this.paymentSettingsHolder(host);
      const allowed: Array<Exclude<AttendanceStatus, 'not_applicable'>> = [
        'unrecorded',
        'checked_in',
        'no_show',
        'excused',
      ];
      if (!allowed.includes(input.attendanceStatus)) {
        throw new ApiError('validation', 'Choose a valid attendance status.');
      }

      const booking = this.db.bookings.find((b) => b.id === bookingId && b.hostId === hostId);
      if (!booking) throw new ApiError('not_found', "We couldn't find that booking.");
      if (booking.status !== 'confirmed') {
        throw new ApiError('conflict', 'Attendance can only be recorded for confirmed bookings.');
      }
      if (this.resolveBookingAttendanceMode(booking) === 'disabled') {
        throw new ApiError('conflict', 'Attendance tracking is disabled for this activity.');
      }

      const totalQty = this.db.bookingItems
        .filter((bi) => bi.bookingId === booking.id)
        .reduce((sum, bi) => sum + bi.quantity, 0);
      const maxCheckIn = Math.max(1, totalQty);
      const checkedInCount =
        input.attendanceStatus === 'checked_in' ? (input.checkedInCount ?? maxCheckIn) : 0;

      if (
        input.attendanceStatus === 'checked_in' &&
        (!Number.isInteger(checkedInCount) || checkedInCount < 1 || checkedInCount > maxCheckIn)
      ) {
        throw new ApiError(
          'validation',
          `Attended count must be a whole number between 1 and ${maxCheckIn}.`,
          { checkedInCount: `Enter a whole number between 1 and ${maxCheckIn}.` },
        );
      }

      const nowIso = this.nowIso();
      booking.attendanceStatus = input.attendanceStatus;
      booking.checkedInCount = checkedInCount;
      booking.attendanceRecordedAt = nowIso;
      booking.attendanceRecordedBy = user.id;
      booking.updatedAt = nowIso;

      this.audit(
        hostId,
        user.id,
        'attendance.recorded',
        booking.bookingReference,
        input.attendanceStatus === 'checked_in'
          ? `checked_in (${checkedInCount}/${maxCheckIn})`
          : input.attendanceStatus,
        booking.id,
      );
      this.commit();

      const canSeeFinanceAndEmail = membership.role === 'owner' || can(membership, holderId, 'finance.view');
      return this.toHostBookingView(booking, canSeeFinanceAndEmail);
    });
  }

  async listHostKnownParticipants(hostId: ID): Promise<HostKnownParticipantView[]> {
    await this.network();
    this.syncFromStore();
    const { host, membership } = this.authoriseAny(hostId, ['bookings.view', 'restrictions.manage', 'passes.manage']);
    const holderId = this.paymentSettingsHolder(host);
    const canSeeEmail = membership.role === 'owner' || can(membership, holderId, 'finance.view');
    const byUser = new Map<ID, {
      totalBookingsCount: number;
      confirmedBookingsCount: number;
      activePassCount: number;
      lastActivityAt: string | null;
    }>();

    for (const b of this.db.bookings) {
      if (b.hostId !== hostId) continue;
      const prev = byUser.get(b.userId) ?? {
        totalBookingsCount: 0,
        confirmedBookingsCount: 0,
        activePassCount: 0,
        lastActivityAt: null,
      };
      prev.totalBookingsCount += 1;
      if (b.status === 'confirmed') prev.confirmedBookingsCount += 1;
      if (!prev.lastActivityAt || b.createdAt > prev.lastActivityAt) prev.lastActivityAt = b.createdAt;
      byUser.set(b.userId, prev);
    }

    for (const pass of this.db.participantClassPasses) {
      if (pass.hostId !== hostId) continue;
      const prev = byUser.get(pass.userId) ?? {
        totalBookingsCount: 0,
        confirmedBookingsCount: 0,
        activePassCount: 0,
        lastActivityAt: null,
      };
      if (pass.status === 'active') prev.activePassCount += 1;
      if (!prev.lastActivityAt || pass.purchasedAt > prev.lastActivityAt) prev.lastActivityAt = pass.purchasedAt;
      byUser.set(pass.userId, prev);
    }

    return Array.from(byUser.entries())
      .map(([userId, stats]) => {
        const u = this.db.users.find((rec) => rec.id === userId);
        return {
          userId,
          fullName: this.nameOf(userId),
          email: canSeeEmail ? (u?.email ?? null) : null,
          ...stats,
        };
      })
      .sort((a, b) => a.fullName.localeCompare(b.fullName));
  }

  private toHostRestrictionView(
    r: HostParticipantRestriction,
    canSeeInternalNote: boolean,
    canSeeEmail: boolean,
    nowMs: number,
  ): HostParticipantRestrictionView {
    const participant = this.db.users.find((u) => u.id === r.userId);
    return {
      id: r.id,
      userId: r.userId,
      participantName: this.nameOf(r.userId),
      participantEmail: canSeeEmail ? (participant?.email ?? null) : null,
      restrictionType: r.restrictionType,
      sourceReason: r.sourceReason,
      status: this.effectiveRestrictionStatus(r, nowMs),
      isCurrentlyEnforced: this.isRestrictionCurrentlyEnforced(r, nowMs),
      startsAt: r.startsAt,
      endsAt: r.endsAt,
      internalNote: canSeeInternalNote ? r.internalNote : null,
      createdByName: r.createdByUserId ? this.nameOf(r.createdByUserId) : 'System',
      liftedByName: r.liftedByUserId ? this.nameOf(r.liftedByUserId) : null,
      liftedAt: r.liftedAt,
      liftReason: r.liftReason,
      createdAt: r.createdAt,
    };
  }

  async listHostRestrictions(hostId: ID): Promise<HostParticipantRestrictionView[]> {
    await this.network();
    this.syncFromStore();
    const { host, membership } = this.authoriseAny(hostId, ['restrictions.manage', 'bookings.view']);
    const holderId = this.paymentSettingsHolder(host);
    const canSeeInternalNote = can(membership, holderId, 'restrictions.manage');
    const canSeeEmail = membership.role === 'owner' || can(membership, holderId, 'finance.view');
    const nowMs = this.clock().getTime();
    return this.db.hostParticipantRestrictions
      .filter((r) => r.hostId === hostId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((r) => this.toHostRestrictionView(r, canSeeInternalNote, canSeeEmail, nowMs));
  }

  async createHostRestriction(
    hostId: ID,
    input: CreateHostRestrictionInput,
  ): Promise<HostParticipantRestrictionView> {
    await this.network();
    return this.withStorageLock(() => {
      this.syncFromStore();
      const { user, host, membership } = this.authorise(hostId, 'restrictions.manage');
      const holderId = this.paymentSettingsHolder(host);

      if (input.sourceReason === 'no_show_policy' || input.sourceReason === 'late_cancellation') {
        throw new ApiError(
          'forbidden',
          'Automated policy restrictions are disabled pending Product Owner approval.',
        );
      }

      const errors = new FieldErrors();
      const allowedTypes: RestrictionType[] = ['booking_blocked', 'manual_payment_blocked', 'prepayment_required'];
      if (!allowedTypes.includes(input.restrictionType)) {
        errors.add('restrictionType', 'Choose a supported restriction type.');
      }

      const targetUser = this.db.users.find((u) => u.id === input.userId);
      if (!targetUser || !this.userHasHostRelationship(hostId, input.userId)) {
        errors.add('userId', 'Select a participant who has booked or holds a pass with this host.');
      }

      const nowMs = this.clock().getTime();
      const nowIso = this.nowIso();
      const startsIso = input.startsAt?.trim() ? input.startsAt.trim() : nowIso;
      const startsMs = Date.parse(startsIso);
      if (!Number.isFinite(startsMs)) {
        errors.add('startsAt', 'Enter a valid start date and time.');
      }
      const endsIso = input.endsAt?.trim() ? input.endsAt.trim() : null;
      const endsMs = endsIso !== null ? Date.parse(endsIso) : null;
      if (endsIso !== null && (!Number.isFinite(endsMs!) || (Number.isFinite(startsMs) && endsMs! <= startsMs))) {
        errors.add('endsAt', 'Expiry date and time must be later than the start time.');
      }

      const note = (input.internalNote ?? '').trim();
      if (note.length < 2) {
        errors.add('internalNote', 'Enter an internal host note explaining this manual restriction.');
      } else if (note.length > 500) {
        errors.add('internalNote', 'Keep the internal note under 500 characters.');
      }
      errors.throwIfAny();

      const overlapping = this.db.hostParticipantRestrictions.some(
        (r) =>
          r.hostId === hostId &&
          r.userId === input.userId &&
          r.restrictionType === input.restrictionType &&
          r.status === 'active' &&
          this.effectiveRestrictionStatus(r, nowMs) === 'active' &&
          (r.endsAt === null || Date.parse(r.endsAt) > startsMs),
      );
      if (overlapping) {
        throw new ApiError('conflict', 'This participant already has an active restriction of that type with this host.');
      }

      const sourceReason: RestrictionSourceReason = input.sourceReason === 'manual' ? 'manual' : 'manual_host_action';
      const participantReason =
        input.restrictionType === 'booking_blocked'
          ? 'Booking with this host is currently restricted.'
          : 'This payment method is currently unavailable for your account with this host.';

      const rec: HostParticipantRestriction = {
        id: uid('rst'),
        hostId,
        userId: input.userId,
        restrictionType: input.restrictionType,
        sourceReason,
        status: 'active',
        startsAt: new Date(startsMs).toISOString(),
        endsAt: endsMs !== null ? new Date(endsMs).toISOString() : null,
        participantReason,
        internalNote: note,
        createdByUserId: user.id,
        liftedByUserId: null,
        liftedAt: null,
        liftReason: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.db.hostParticipantRestrictions.push(rec);
      this.audit(hostId, user.id, 'restriction.created', this.nameOf(input.userId), input.restrictionType, rec.id);
      this.commit();

      const canSeeEmail = membership.role === 'owner' || can(membership, holderId, 'finance.view');
      return this.toHostRestrictionView(rec, true, canSeeEmail, nowMs);
    });
  }

  async liftHostRestriction(
    hostId: ID,
    restrictionId: ID,
    liftReason?: string,
  ): Promise<HostParticipantRestrictionView> {
    await this.network();
    return this.withStorageLock(() => {
      this.syncFromStore();
      const { user, host, membership } = this.authorise(hostId, 'restrictions.manage');
      const holderId = this.paymentSettingsHolder(host);
      const rec = this.db.hostParticipantRestrictions.find((r) => r.id === restrictionId && r.hostId === hostId);
      if (!rec) throw new ApiError('not_found', "We couldn't find that restriction.");
      const nowMs = this.clock().getTime();
      if (this.effectiveRestrictionStatus(rec, nowMs) !== 'active') {
        throw new ApiError('conflict', 'Only active restrictions can be lifted.');
      }
      const trimmedReason = liftReason?.trim() || null;
      if (trimmedReason && trimmedReason.length > 500) {
        throw new ApiError('validation', 'Keep the lift reason under 500 characters.');
      }

      const nowIso = this.nowIso();
      rec.status = 'lifted';
      rec.liftedAt = nowIso;
      rec.liftedByUserId = user.id;
      rec.liftReason = trimmedReason;
      rec.updatedAt = nowIso;
      this.audit(
        hostId,
        user.id,
        'restriction.lifted',
        this.nameOf(rec.userId),
        trimmedReason ?? rec.restrictionType,
        rec.id,
      );
      this.commit();

      const canSeeEmail = membership.role === 'owner' || can(membership, holderId, 'finance.view');
      return this.toHostRestrictionView(rec, true, canSeeEmail, nowMs);
    });
  }

  /**
   * Lists dormant draft policies stored under `policies.manage`.
   * Matches SQL `guard_unapproved_no_show_policy`: policies remain inactive drafts until PO sign-off.
   */
  async listHostNoShowPolicies(hostId: ID): Promise<HostNoShowPolicyView[]> {
    await this.network();
    this.syncFromStore();
    this.authorise(hostId, 'policies.manage');
    return this.db.hostNoShowPolicies
      .filter((p) => p.hostId === hostId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((p) => ({ ...p }));
  }

  async createDraftNoShowPolicy(
    hostId: ID,
    input: CreateDraftNoShowPolicyInput,
  ): Promise<HostNoShowPolicyView> {
    await this.network();
    return this.withStorageLock(() => {
      this.syncFromStore();
      const { user } = this.authorise(hostId, 'policies.manage');
      if (input.attemptActivation) {
        throw new ApiError(
          'forbidden',
          'Automated no-show policies are awaiting Product Owner approval and cannot be activated.',
        );
      }
      const notes = (input.notes ?? '').trim();
      const nowIso = this.nowIso();
      const policy: HostNoShowPolicy = {
        id: uid('pol'),
        hostId,
        policyName: input.policyName?.trim() || `${input.appliesTo} (${input.penaltyType})`,
        appliesTo: input.appliesTo,
        penaltyType: input.penaltyType,
        noShowStrikeThreshold: input.noShowStrikeThreshold ?? null,
        rollingWindowDays: input.rollingWindowDays ?? null,
        restrictionDurationDays: input.restrictionDurationDays ?? null,
        approvalStatus: 'draft',
        approvedByPoAt: null,
        isActive: false,
        notes,
        createdByUserId: user.id,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.db.hostNoShowPolicies.push(policy);
      this.audit(hostId, user.id, 'policy.draft_saved', input.appliesTo, input.penaltyType, policy.id);
      this.commit();
      return { ...policy };
    });
  }

  private toHostClassPassView(pass: ParticipantClassPass, canSeeEmail: boolean): HostClassPassView {
    const participant = this.db.users.find((u) => u.id === pass.userId);
    const recentLedger = this.db.classCreditLedgerEntries
      .filter((l) => l.classPassId === pass.id && l.hostId === pass.hostId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 8)
      .map((l) => ({ ...l }));
    return {
      id: pass.id,
      userId: pass.userId,
      participantName: this.nameOf(pass.userId),
      participantEmail: canSeeEmail ? (participant?.email ?? null) : null,
      passTitle: pass.passTitleSnapshot,
      status: pass.status,
      creditsGranted: pass.creditsGranted,
      creditsRemaining: pass.creditsRemainingCached,
      expiresAt: pass.expiresAt,
      purchasedAt: pass.purchasedAt,
      recentLedger,
    };
  }

  async listHostClassPasses(hostId: ID): Promise<HostClassPassView[]> {
    await this.network();
    this.syncFromStore();
    const { host, membership } = this.authoriseAny(hostId, ['passes.manage', 'bookings.view']);
    const holderId = this.paymentSettingsHolder(host);
    const canSeeEmail = membership.role === 'owner' || can(membership, holderId, 'finance.view');
    return this.db.participantClassPasses
      .filter((p) => p.hostId === hostId)
      .sort((a, b) => b.purchasedAt.localeCompare(a.purchasedAt))
      .map((p) => this.toHostClassPassView(p, canSeeEmail));
  }

  /**
   * Adjusts class pass credits matching SQL `public.adjust_class_credits` RPC rules:
   * - Requires 'passes.manage'
   * - Integer non-zero delta, next balance within [0, creditsGranted], immutable manual_adjustment ledger entry
   * - Never invents class pass pricing or automatic refunds.
   */
  async adjustHostClassPassCredits(
    hostId: ID,
    passId: ID,
    input: AdjustClassPassCreditsInput,
  ): Promise<HostClassPassView> {
    await this.network();
    return this.withStorageLock(() => {
      this.syncFromStore();
      const { user, host, membership } = this.authorise(hostId, 'passes.manage');
      const holderId = this.paymentSettingsHolder(host);
      const pass = this.db.participantClassPasses.find((p) => p.id === passId && p.hostId === hostId);
      if (!pass) throw new ApiError('not_found', "We couldn't find that class pass.");
      if (pass.status === 'refunded' || pass.status === 'voided' || pass.status === 'pending_payment') {
        throw new ApiError('conflict', `Cannot adjust credits on a pass in ${pass.status} state.`);
      }

      const idempKey = input.idempotencyKey?.trim() || null;
      if (idempKey && this.db.classCreditLedgerEntries.some((l) => l.idempotencyKey === idempKey)) {
        const canSeeEmail = membership.role === 'owner' || can(membership, holderId, 'finance.view');
        return this.toHostClassPassView(pass, canSeeEmail);
      }

      const errors = new FieldErrors();
      if (!Number.isInteger(input.creditsDelta) || input.creditsDelta === 0) {
        errors.add('creditsDelta', 'Enter a non-zero whole number credit adjustment (+ or -).');
      }
      const reason = (input.reason ?? '').trim();
      if (reason.length < 2) {
        errors.add('reason', 'Enter a brief reason for this credit adjustment.');
      } else if (reason.length > 300) {
        errors.add('reason', 'Keep the reason under 300 characters.');
      }
      errors.throwIfAny();

      const nextBalance = pass.creditsRemainingCached + input.creditsDelta;
      if (nextBalance < 0 || nextBalance > pass.creditsGranted) {
        throw new ApiError(
          'conflict',
          `Resulting credit balance (${nextBalance}) must stay between 0 and ${pass.creditsGranted}.`,
        );
      }

      const holdBlocked = this.db.passRefundHolds.some(
        (h) =>
          h.classPassId === pass.id &&
          (h.status === 'requested' || h.status === 'pending_provider') &&
          h.creditsClawbackRequested !== null &&
          nextBalance < h.creditsClawbackRequested,
      );
      if (holdBlocked) {
        throw new ApiError('conflict', 'Adjustment conflicts with an active pass refund credit hold.');
      }

      const nowMs = this.clock().getTime();
      const nowIso = this.nowIso();
      let nextStatus: ClassPassStatus = pass.status;
      if (nextBalance === 0 && pass.status === 'active') nextStatus = 'exhausted';
      else if (nextBalance > 0 && pass.status === 'exhausted' && (!pass.expiresAt || Date.parse(pass.expiresAt) > nowMs)) {
        nextStatus = 'active';
      }

      pass.creditsRemainingCached = nextBalance;
      pass.status = nextStatus;
      pass.updatedAt = nowIso;

      const ledgerId = uid('led');
      const ledger: ClassCreditLedgerEntry = {
        id: ledgerId,
        classPassId: pass.id,
        hostId,
        userId: pass.userId,
        entryType: 'manual_adjustment',
        creditsDelta: input.creditsDelta,
        balanceAfter: nextBalance,
        bookingItemId: null,
        actorUserId: user.id,
        idempotencyKey: idempKey ?? `adj_${ledgerId}`,
        reason,
        createdAt: nowIso,
      };
      this.db.classCreditLedgerEntries.push(ledger);
      this.audit(
        hostId,
        user.id,
        'pass.credits_adjusted',
        `${this.nameOf(pass.userId)} (${pass.passTitleSnapshot})`,
        `${input.creditsDelta > 0 ? `+${input.creditsDelta}` : input.creditsDelta} credits (${nextBalance}/${pass.creditsGranted})`,
        pass.id,
      );
      this.emitNotification({
        recipientUserId: pass.userId,
        hostId,
        category: 'pass_credit',
        title: `Class Pass updated: ${pass.passTitleSnapshot}`,
        body: `Your credit balance changed by ${input.creditsDelta > 0 ? `+${input.creditsDelta}` : input.creditsDelta} (${nextBalance} remaining).`,
        actionPath: '/home',
        relatedEntityType: 'participant_class_pass',
        relatedEntityId: pass.id,
        dedupKey: `pass_adj_${ledgerId}`,
      });
      this.commit();

      const canSeeEmail = membership.role === 'owner' || can(membership, holderId, 'finance.view');
      return this.toHostClassPassView(pass, canSeeEmail);
    });
  }

  /**
   * Computes non-financial operational reporting strictly from persisted host data.
   * Gated by `reports.view`. Exposes ZERO dollar amounts, fee totals, or attendee emails.
   */
  async getHostOperationalReport(hostId: ID): Promise<HostOperationalReportView> {
    await this.network();
    this.syncFromStore();
    this.authorise(hostId, 'reports.view');

    const hostBookings = this.db.bookings.filter((b) => b.hostId === hostId);
    const itemsByBooking = new Map<ID, BookingItemRecord[]>();
    for (const bi of this.db.bookingItems) {
      const list = itemsByBooking.get(bi.bookingId);
      if (list) list.push(bi);
      else itemsByBooking.set(bi.bookingId, [bi]);
    }

    const bookingStatusCounts: Record<BookingStatus, number> = {
      pending_payment: 0,
      awaiting_manual_confirmation: 0,
      confirmed: 0,
      cancelled: 0,
      expired: 0,
    };
    const paymentStatusCounts: Record<BookingPaymentStatus, number> = {
      not_required: 0,
      pending: 0,
      awaiting_manual_confirmation: 0,
      succeeded: 0,
      failed: 0,
      expired: 0,
      cancelled: 0,
    };
    const attendanceCounts: Record<AttendanceStatus, number> = {
      not_applicable: 0,
      unrecorded: 0,
      checked_in: 0,
      no_show: 0,
      excused: 0,
    };

    const distinctParticipants = new Set<ID>();
    let eventBookingsCount = 0;
    let classBookingsCount = 0;
    let attendanceTrackableConfirmedCount = 0;
    let checkedInHeadcountTotal = 0;

    for (const b of hostBookings) {
      distinctParticipants.add(b.userId);
      if (b.targetKind === 'event') eventBookingsCount += 1;
      else classBookingsCount += 1;

      bookingStatusCounts[b.status] += 1;
      paymentStatusCounts[b.paymentStatus] += 1;

      const mode = this.resolveBookingAttendanceMode(b);
      const effAtt = this.effectiveBookingAttendanceStatus(b);
      attendanceCounts[effAtt] += 1;
      if (b.status === 'confirmed' && mode === 'optional') {
        attendanceTrackableConfirmedCount += 1;
        if (effAtt === 'checked_in') {
          checkedInHeadcountTotal += b.checkedInCount ?? 0;
        }
      }
    }

    const hostEvents = this.db.events.filter((e) => e.hostId === hostId);
    const hostSeries = this.db.classSeries.filter((s) => s.hostId === hostId);
    const seriesById = new Map(hostSeries.map((s) => [s.id, s]));
    const hostSessions = this.db.classSessions.filter((cs) => cs.hostId === hostId);

    const activities: OperationalActivitySummary[] = [];
    let finiteCapacityActivityCount = 0;
    let unlimitedCapacityActivityCount = 0;
    let finiteCapacityTotal = 0;
    let finiteSpotsBooked = 0;
    let attendanceEnabledActivitiesCount = 0;

    const summarizeGroup = (
      sourceKind: 'event' | 'class_session',
      sourceId: ID,
      parentSeriesId: ID | null,
      title: string,
      startsAt: string,
      timezone: string,
      status: string,
      capacity: number | null,
      mode: AttendanceTrackingMode,
      matchingBookings: BookingRecord[],
    ) => {
      if (mode === 'optional' && status !== 'cancelled') {
        attendanceEnabledActivitiesCount += 1;
      }
      let spotsBooked = 0;
      let confirmedBookings = 0;
      let pendingBookings = 0;
      let cancelledOrExpiredBookings = 0;
      let checkedInBookings = 0;
      let checkedInHeadcount = 0;
      let noShowBookings = 0;
      let excusedBookings = 0;
      let unrecordedBookings = 0;

      for (const b of matchingBookings) {
        const qty = (itemsByBooking.get(b.id) ?? []).reduce((s, bi) => s + bi.quantity, 0);
        if (ACTIVE_BOOKING_STATUSES.has(b.status)) {
          spotsBooked += qty;
        }
        if (b.status === 'confirmed') confirmedBookings += 1;
        else if (b.status === 'pending_payment' || b.status === 'awaiting_manual_confirmation') pendingBookings += 1;
        else cancelledOrExpiredBookings += 1;

        if (b.status === 'confirmed' && mode === 'optional') {
          const effAtt = this.effectiveBookingAttendanceStatus(b);
          if (effAtt === 'checked_in') {
            checkedInBookings += 1;
            checkedInHeadcount += b.checkedInCount ?? 0;
          } else if (effAtt === 'no_show') noShowBookings += 1;
          else if (effAtt === 'excused') excusedBookings += 1;
          else if (effAtt === 'unrecorded') unrecordedBookings += 1;
        }
      }

      if (status !== 'cancelled' && status !== 'draft') {
        if (capacity !== null && capacity > 0) {
          finiteCapacityActivityCount += 1;
          finiteCapacityTotal += capacity;
          finiteSpotsBooked += spotsBooked;
        } else {
          unlimitedCapacityActivityCount += 1;
        }
      }

      const utilisationPct =
        status !== 'cancelled' && capacity !== null && capacity > 0
          ? Math.min(100, Math.round((spotsBooked / capacity) * 100))
          : null;

      activities.push({
        sourceKind,
        sourceId,
        parentSeriesId,
        title,
        startsAt,
        timezone,
        status,
        capacity,
        spotsBooked,
        utilisationPct,
        confirmedBookings,
        pendingBookings,
        cancelledOrExpiredBookings,
        attendanceTrackingMode: mode,
        checkedInBookings,
        checkedInHeadcount,
        noShowBookings,
        excusedBookings,
        unrecordedBookings,
      });
    };

    for (const ev of hostEvents) {
      summarizeGroup(
        'event',
        ev.id,
        null,
        ev.title,
        ev.startsAt,
        ev.timezone,
        ev.status,
        ev.overallCapacity,
        ev.attendanceTrackingMode ?? 'optional',
        hostBookings.filter((b) => b.eventId === ev.id),
      );
    }

    for (const cs of hostSessions) {
      const series = seriesById.get(cs.classSeriesId);
      if (!series) continue;
      summarizeGroup(
        'class_session',
        cs.id,
        series.id,
        series.title,
        cs.startsAt,
        series.timezone,
        cs.status,
        cs.effectiveCapacity,
        series.attendanceTrackingMode ?? 'optional',
        hostBookings.filter((b) => b.classSessionId === cs.id),
      );
    }

    activities.sort((a, b) => a.startsAt.localeCompare(b.startsAt));

    const nowMs = this.clock().getTime();
    const activeRestrictionsCount = this.db.hostParticipantRestrictions.filter(
      (r) => r.hostId === hostId && this.isRestrictionCurrentlyEnforced(r, nowMs),
    ).length;

    const capacityUtilisationPct =
      finiteCapacityTotal > 0 ? Math.min(100, Math.round((finiteSpotsBooked / finiteCapacityTotal) * 100)) : null;

    return {
      totalBookings: hostBookings.length,
      eventBookingsCount,
      classBookingsCount,
      distinctParticipantsCount: distinctParticipants.size,
      finiteCapacityActivityCount,
      unlimitedCapacityActivityCount,
      finiteCapacityTotal,
      finiteSpotsBooked,
      capacityUtilisationPct,
      bookingStatusCounts,
      paymentStatusCounts,
      attendanceEnabledActivitiesCount,
      attendanceTrackableConfirmedCount,
      attendanceCounts,
      checkedInHeadcountTotal,
      activeRestrictionsCount,
      activities,
    };
  }

  // ─── In-App Notifications (User-Scoped, Deduplicated) ───────────────────────

  async listMyNotifications(): Promise<NotificationView[]> {
    await this.network();
    this.syncFromStore();
    const user = this.requireUser();
    return this.db.notifications
      .filter((n) => n.recipientUserId === user.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((n) => ({ ...n }));
  }

  async markNotificationRead(notificationId: ID): Promise<void> {
    await this.network();
    return this.withStorageLock(() => {
      this.syncFromStore();
      const user = this.requireUser();
      const ntf = this.db.notifications.find((n) => n.id === notificationId && n.recipientUserId === user.id);
      if (!ntf) throw new ApiError('not_found', "We couldn't find that notification.");
      if (ntf.readAt) return;
      ntf.readAt = this.nowIso();
      this.commit();
    });
  }

  async markAllNotificationsRead(): Promise<void> {
    await this.network();
    return this.withStorageLock(() => {
      this.syncFromStore();
      const user = this.requireUser();
      const nowIso = this.nowIso();
      let changed = false;
      for (const n of this.db.notifications) {
        if (n.recipientUserId === user.id && !n.readAt) {
          n.readAt = nowIso;
          changed = true;
        }
      }
      if (changed) this.commit();
    });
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

/**
 * Joinio Module 1–4 domain types.
 *
 * Mirror the normalized PostgreSQL tables (migrations 0001..0007):
 *   users/profiles              -> auth.users + public.profiles
 *   hosts                       -> public.hosts
 *   hostFollows                 -> public.host_follows
 *   memberships                 -> public.host_memberships
 *   invitations                 -> public.host_invitations
 *   audit                       -> public.host_audit_logs
 *   categories                  -> public.categories
 *   events                      -> public.events
 *   eventTicketTypes            -> public.event_ticket_types
 *   externalEventListings       -> public.external_event_listings
 *   classSeries                 -> public.class_series
 *   classRecurrenceSlots        -> public.class_recurrence_slots
 *   classSessions               -> public.class_sessions
 *   classPassProducts           -> public.class_pass_products
 *   classPassEligibleSeries     -> public.class_pass_eligible_series
 *   participantClassPasses      -> public.participant_class_passes
 *   classCreditLedgerEntries    -> public.class_credit_ledger_entries
 *   hostParticipantRestrictions -> public.host_participant_restrictions
 *   hostPaymentAccounts         -> public.host_payment_accounts
 *   eventPlatformFeeRules       -> public.event_platform_fee_rules
 *   discountCodes               -> public.discount_codes
 *   discountRedemptions         -> public.discount_redemptions
 *   bookings                    -> public.bookings
 *   bookingItems                -> public.booking_items
 *   payments                    -> public.payments
 *   refunds                     -> public.refunds
 *   offlinePlatformFeeRecords   -> public.offline_platform_fee_records
 *   stripeWebhookEvents         -> public.stripe_webhook_events
 */

import type { HostAction, PermissionOverrides } from './permissions';

export type ID = string;
export type ISODate = string;

export const HOST_TYPES = ['individual', 'business', 'studio', 'group', 'charity', 'organisation'] as const;
export type HostType = (typeof HOST_TYPES)[number];

export const ACTIVITY_FOCUS = ['events', 'classes', 'both'] as const;
export type ActivityFocus = (typeof ACTIVITY_FOCUS)[number];

export const HOST_ROLES = ['owner', 'admin', 'manager', 'staff'] as const;
export type HostRole = (typeof HOST_ROLES)[number];

/** Owner invitations are not offered: ownership transfer / multiple-owner rules are unresolved. */
export const INVITABLE_ROLES = ['admin', 'manager', 'staff'] as const;
export type InvitableRole = (typeof INVITABLE_ROLES)[number];

export type MembershipStatus = 'active' | 'suspended' | 'removed';
export type InvitationStatus = 'pending' | 'accepted' | 'declined' | 'revoked' | 'expired';

export const HOST_COLORS = ['ember', 'lagoon', 'moss', 'plum', 'cobalt', 'saffron'] as const;
export type HostColor = (typeof HOST_COLORS)[number];

export type CategoryScope = 'event' | 'class' | 'both';
export type EventStatus = 'draft' | 'published' | 'cancelled' | 'completed';
export type ExternalModerationStatus = 'pending_review' | 'approved' | 'rejected' | 'expired';
export type ClassSeriesStatus = 'active' | 'paused' | 'archived';
export type ClassSessionStatus = 'scheduled' | 'cancelled' | 'completed';
export type BookingTargetKind = 'event' | 'class';
export type BookingStatus = 'pending_payment' | 'awaiting_manual_confirmation' | 'confirmed' | 'cancelled' | 'expired';
export type BookingPaymentStatus =
  | 'not_required'
  | 'pending'
  | 'awaiting_manual_confirmation'
  | 'succeeded'
  | 'failed'
  | 'expired'
  | 'cancelled';
export type ClassPassStatus =
  | 'pending_payment'
  | 'active'
  | 'exhausted'
  | 'expired'
  | 'refunded'
  | 'voided';
export type CreditLedgerEntryType =
  | 'grant_purchase'
  | 'redeem_booking'
  | 'restore_cancellation'
  | 'restore_host_cancelled'
  | 'forfeit_late_cancel'
  | 'forfeit_no_show'
  | 'expire'
  | 'refund_clawback'
  | 'manual_adjustment';
export type ClassSettlementMethod = 'free' | 'drop_in' | 'class_credit';
export type CancellationCreditOutcome = 'none' | 'forfeited_late_cancel' | 'held_no_auto_restore';
export type AttendanceTrackingMode = 'disabled' | 'optional';
export type AttendanceStatus = 'not_applicable' | 'unrecorded' | 'checked_in' | 'no_show' | 'excused';
export type RestrictionType = 'booking_blocked' | 'manual_payment_blocked' | 'prepayment_required';
export type RestrictionSourceReason = 'manual' | 'manual_host_action' | 'no_show_policy' | 'late_cancellation';
export type RestrictionStatus = 'active' | 'lifted' | 'expired';
export type PolicyAppliesTo = 'classes' | 'events' | 'both';
export type NoShowPenaltyType = 'warning' | 'credit_forfeit' | 'temporary_booking_restriction' | 'require_prepayment';
export type PolicyApprovalStatus = 'draft' | 'pending_review' | 'approved' | 'rejected' | 'archived';
export type NotificationCategory =
  | 'team_invite'
  | 'booking'
  | 'payment'
  | 'schedule_change'
  | 'pass_credit'
  | 'restriction'
  | 'system';
export type NotificationChannel = 'in_app' | 'email';
export type DiscoveryItemKind = 'event' | 'class' | 'external';
export type StripeOnboardingStatus = 'not_connected' | 'pending' | 'restricted' | 'enabled' | 'disconnected';
export type PayIdIdentifierType = 'email' | 'phone' | 'abn';
export type PaymentMethod = 'stripe_card' | 'cash' | 'payid';
export type PaymentStatus =
  | 'initiated'
  | 'pending_customer_action'
  | 'awaiting_manual_confirmation'
  | 'succeeded'
  | 'failed'
  | 'expired'
  | 'cancelled';
export type RefundMethod = 'stripe_refund' | 'manual_cash' | 'manual_payid';
export type RefundStatus = 'requested' | 'pending_provider' | 'succeeded' | 'failed' | 'cancelled';
export type RefundReason = 'customer_cancelled' | 'host_cancelled' | 'duplicate' | 'dispute' | 'goodwill' | 'other';
export type OfflineFeeStatus = 'accrued' | 'invoiced' | 'settled' | 'waived' | 'voided_refund';
export type FeeAppliesTo = 'event' | 'class' | 'class_pass';
export type FeeBasis = 'per_ticket' | 'per_booking';
export type ZeroNetDiscountFeePolicy = 'pending_po_decision' | 'waive_fee' | 'charge_pre_discount_fee';
export type DiscountFundingSource = 'host' | 'platform';
export type DiscountType = 'percent' | 'fixed_amount';
export type DiscountScopeType =
  | 'all_eligible'
  | 'events_only'
  | 'classes_only'
  | 'class_passes_only'
  | 'specific_event'
  | 'specific_class_series';
export type DiscountRedemptionStatus = 'held' | 'applied' | 'reversed';
export type PricingTierSnapshot = 'early_bird' | 'standard' | 'free' | 'class_pass';
export type WebhookProcessingStatus = 'received' | 'processing' | 'processed' | 'ignored' | 'failed';
export const RECURRENCE_FREQUENCIES = ['weekly', 'biweekly', 'monthly'] as const;
export type RecurrenceFrequency = (typeof RECURRENCE_FREQUENCIES)[number];

export const ACTIVITY_KINDS = ['class', 'event'] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

// ─── Stored records ──────────────────────────────────────────────────────────

export interface UserRecord {
  id: ID;
  email: string;
  passwordHash: string;
  createdAt: ISODate;
}

export interface Profile {
  userId: ID;
  fullName: string;
  avatarUrl: string | null;
  updatedAt: ISODate;
}

export interface Host {
  id: ID;
  handle: string;
  name: string;
  hostType: HostType;
  activityFocus: ActivityFocus;
  color: HostColor;
  logoUrl: string | null;
  coverUrl: string | null;
  description: string;
  city: string;
  suburb: string;
  timezone: string;
  website: string;
  instagram: string;
  publicEmail: string;
  createdBy: ID;
  createdAt: ISODate;
  updatedAt: ISODate;
  /**
   * The membership that holds Stripe payment settings access ('payments.settings'). One field per host,
   * so two members can never hold it at once. Absent on hosts saved before it existed: that means the Owner.
   */
  paymentSettingsHolderId?: ID;
}

export interface Membership {
  id: ID;
  hostId: ID;
  userId: ID;
  role: HostRole;
  status: MembershipStatus;
  invitedBy: ID | null;
  createdAt: ISODate;
  updatedAt: ISODate;
  /** The Owner's individual changes to this member's role defaults. Absent means none. */
  permissionOverrides?: PermissionOverrides;
}

export interface Invitation {
  id: ID;
  hostId: ID;
  email: string;
  role: InvitableRole;
  status: InvitationStatus;
  token: string;
  invitedBy: ID;
  createdAt: ISODate;
  expiresAt: ISODate;
  respondedAt: ISODate | null;
  respondedBy: ID | null;
}

export interface Category {
  id: ID;
  slug: string;
  name: string;
  kindScope: CategoryScope;
  sortOrder: number;
  isActive: boolean;
}

export interface EventRecord {
  id: ID;
  hostId: ID;
  categoryId: ID;
  title: string;
  description: string;
  coverUrl: string | null;
  startsAt: ISODate;
  endsAt: ISODate;
  timezone: string;
  city: string;
  suburb: string;
  venueName: string;
  streetAddress: string;
  organizerName: string;
  overallCapacity: number | null;
  totalAllocated: number;
  status: EventStatus;
  attendanceTrackingMode?: AttendanceTrackingMode;
  acceptsStripe?: boolean;
  acceptsManualPayment?: boolean;
  cancellationReason: string | null;
  cancelledAt: ISODate | null;
  createdBy: ID;
  createdAt: ISODate;
  updatedAt: ISODate;
}

export interface EventTicketType {
  id: ID;
  eventId: ID;
  name: string;
  description: string;
  sortOrder: number;
  /** Integer minor units (cents). 0 = free ticket. */
  priceCents: number;
  currency: string | null;
  /** Module 4 compatibility fields; always null in Module 2. */
  earlyBirdPriceCents: number | null;
  earlyBirdStartsAt: ISODate | null;
  earlyBirdEndsAt: ISODate | null;
  earlyBirdMaxQuantity: number | null;
  capacity: number | null;
  quantityAllocated: number;
  minPerOrder: number;
  maxPerOrder: number | null;
  salesStartAt: ISODate | null;
  salesEndAt: ISODate | null;
  isActive: boolean;
  createdAt: ISODate;
  updatedAt: ISODate;
}

export interface ClassSeries {
  id: ID;
  hostId: ID;
  categoryId: ID;
  title: string;
  description: string;
  coverUrl: string | null;
  timezone: string;
  defaultDurationMinutes: number;
  defaultCapacity: number | null;
  defaultLocation: string;
  defaultLeader: string;
  city: string;
  suburb: string;
  isRecurring: boolean;
  recurrenceFrequency: RecurrenceFrequency | null;
  recurrenceInterval: number | null;
  /** Local YYYY-MM-DD bounds in `timezone`. */
  seriesStartsOn: string | null;
  seriesEndsOn: string | null;
  /** Integer minor units (cents). 0 = free drop-in. */
  dropInPriceCents: number;
  currency: string | null;
  /** Module 3/4 flag indicating whether existing eligible class passes can be redeemed. */
  acceptsClassPass: boolean;
  creditsRequired: number | null;
  acceptsStripe?: boolean;
  acceptsManualPayment?: boolean;
  /** Host-configurable late-cancel cutoff in minutes before session start; null = not configured. */
  lateCancelCutoffMinutes: number | null;
  /** When true and lateCancelCutoffMinutes is set, cancellations inside the cutoff forfeit credits. */
  lateCancelForfeitsCredit: boolean;
  cancellationPolicySummary: string;
  status: ClassSeriesStatus;
  attendanceTrackingMode?: AttendanceTrackingMode;
  createdBy: ID;
  createdAt: ISODate;
  updatedAt: ISODate;
}

export interface ClassRecurrenceSlot {
  id: ID;
  classSeriesId: ID;
  /** 0 = Sunday .. 6 = Saturday, matching SQL extract(dow) and JS Date.getDay(). */
  dayOfWeek: number;
  /** 24h local time in HH:MM within parent classSeries.timezone. */
  localStartTime: string;
  durationMinutesOverride: number | null;
  locationOverride: string | null;
  leaderOverride: string | null;
  isActive: boolean;
  createdAt: ISODate;
  updatedAt: ISODate;
}

export interface ClassSession {
  id: ID;
  classSeriesId: ID;
  hostId: ID;
  recurrenceSlotId: ID | null;
  startsAt: ISODate;
  durationMinutes: number;
  endsAt: ISODate;
  capacityOverride: number | null;
  effectiveCapacity: number | null;
  spotsAllocated: number;
  locationOverride: string | null;
  leaderOverride: string | null;
  dropInPriceOverrideCents: number | null;
  status: ClassSessionStatus;
  cancellationReason: string | null;
  cancelledAt: ISODate | null;
  createdBy: ID;
  createdAt: ISODate;
  updatedAt: ISODate;
}

export type AuditAction =
  | 'host.created'
  | 'invitation.sent'
  | 'invitation.revoked'
  | 'invitation.accepted'
  | 'invitation.declined'
  | 'member.suspended'
  | 'member.reactivated'
  | 'member.removed'
  | 'member.role_changed'
  /** detail lists the changes, e.g. "+profile.edit -team.view". */
  | 'member.permissions_changed'
  /** subject is the new holder, detail the previous one. */
  | 'payments.holder_changed'
  | 'event.created'
  | 'event.updated'
  | 'event.published'
  | 'event.unpublished'
  | 'event.cancelled'
  | 'ticket_type.upserted'
  | 'ticket_type.deleted'
  | 'class_series.created'
  | 'class_series.updated'
  | 'class_series.status_changed'
  | 'class_slots.updated'
  | 'class_slot.upserted'
  | 'class_slot.deactivated'
  | 'class_sessions.generated'
  | 'class_session.created'
  | 'class_session.updated'
  | 'class_session.cancelled'
  | 'activity.scheduled'
  | 'activity.cancelled'
  | 'payment.settings_updated'
  | 'payment.manual_confirmed'
  | 'payment.stripe_confirmed'
  | 'refund.recorded'
  | 'refund.oversell_auto_requested'
  | 'discount.upserted'
  | 'discount.status_changed'
  | 'attendance.recorded'
  | 'restriction.created'
  | 'restriction.lifted'
  | 'pass.credits_adjusted'
  | 'policy.draft_saved';

export interface AuditEntry {
  id: ID;
  hostId: ID;
  actorId: ID;
  action: AuditAction;
  /** Who/what the action concerned, e.g. an email address, member name, event or class title. */
  subject: string;
  /** Extra structured detail, e.g. a role key. */
  detail: string | null;
  createdAt: ISODate;
  entityId?: ID;
}

export interface OutboxEmail {
  id: ID;
  to: string;
  subject: string;
  body: string;
  actionLabel: string;
  actionPath: string;
  createdAt: ISODate;
}

export interface ResetToken {
  token: string;
  userId: ID;
  expiresAt: ISODate;
  usedAt: ISODate | null;
}

export interface HostFollow {
  hostId: ID;
  userId: ID;
  createdAt: ISODate;
}

export interface ExternalEventListing {
  id: ID;
  categoryId: ID;
  title: string;
  description: string;
  organizerName: string;
  /** Validated https:// URL where booking/registration happens off Joinio. */
  externalUrl: string;
  coverUrl: string | null;
  startsAt: ISODate;
  endsAt: ISODate;
  timezone: string;
  city: string;
  suburb: string;
  venueName: string;
  isFree: boolean;
  priceSummary: string;
  moderationStatus: ExternalModerationStatus;
  createdAt: ISODate;
  updatedAt: ISODate;
}

export interface ClassPassProduct {
  id: ID;
  hostId: ID;
  title: string;
  description: string;
  creditsTotal: number;
  priceCents: number;
  currency: string | null;
  validityDays: number | null;
  appliesToAllSeries: boolean;
  isActive: boolean;
  createdAt: ISODate;
  updatedAt: ISODate;
}

export interface ClassPassEligibleSeries {
  passProductId: ID;
  classSeriesId: ID;
  hostId: ID;
}

export interface ParticipantClassPass {
  id: ID;
  userId: ID;
  hostId: ID;
  passProductId: ID;
  passTitleSnapshot: string;
  creditsGranted: number;
  creditsRemainingCached: number;
  status: ClassPassStatus;
  purchasedAt: ISODate;
  activatedAt: ISODate | null;
  expiresAt: ISODate | null;
  createdAt: ISODate;
  updatedAt: ISODate;
}

export interface PassRefundHold {
  id: ID;
  classPassId: ID;
  status: 'requested' | 'pending_provider' | 'succeeded' | 'failed' | 'cancelled';
  creditsClawbackRequested: number | null;
}

export interface ClassCreditLedgerEntry {
  id: ID;
  classPassId: ID;
  hostId: ID;
  userId: ID;
  entryType: CreditLedgerEntryType;
  creditsDelta: number;
  balanceAfter: number;
  bookingItemId: ID | null;
  actorUserId: ID | null;
  idempotencyKey: string | null;
  reason: string | null;
  createdAt: ISODate;
}

export interface HostParticipantRestriction {
  id: ID;
  hostId: ID;
  userId: ID;
  restrictionType: RestrictionType;
  sourceReason: RestrictionSourceReason;
  status: RestrictionStatus;
  startsAt: ISODate;
  endsAt: ISODate | null;
  participantReason: string;
  /** Host-only note; must never be exposed to participants. */
  internalNote: string;
  createdByUserId: ID | null;
  liftedByUserId?: ID | null;
  liftedAt: ISODate | null;
  liftReason: string | null;
  createdAt: ISODate;
  updatedAt: ISODate;
}

export interface HostNoShowPolicy {
  id: ID;
  hostId: ID;
  policyName: string;
  appliesTo: PolicyAppliesTo;
  penaltyType: NoShowPenaltyType;
  noShowStrikeThreshold: number | null;
  rollingWindowDays: number | null;
  restrictionDurationDays: number | null;
  approvalStatus: PolicyApprovalStatus;
  approvedByPoAt: ISODate | null;
  isActive: boolean;
  notes: string;
  createdByUserId: ID;
  createdAt: ISODate;
  updatedAt: ISODate;
}

export interface AppNotification {
  id: ID;
  recipientUserId: ID;
  hostId: ID | null;
  category: NotificationCategory;
  channel: NotificationChannel;
  title: string;
  body: string;
  actionPath: string | null;
  relatedEntityType: string | null;
  relatedEntityId: ID | null;
  dedupKey: string | null;
  readAt: ISODate | null;
  createdAt: ISODate;
}

export interface HostPaymentAccount {
  hostId: ID;
  stripeAccountId: string | null;
  stripeOnboardingStatus: StripeOnboardingStatus;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
  defaultCurrency: string;
  cashEnabled: boolean;
  cashInstructions: string;
  payidEnabled: boolean;
  payidIdentifierType: PayIdIdentifierType | null;
  payidIdentifier: string;
  payidAccountName: string;
  payidInstructions: string;
  /** Unresolved PO decision: auto-expiry disabled unless Host explicitly enables it. */
  manualPaymentAutoExpireEnabled: boolean;
  manualPaymentHoldMinutes: number | null;
  updatedAt: ISODate;
}

export interface EventPlatformFeeRule {
  id: ID;
  appliesTo: FeeAppliesTo;
  currency: string;
  feeBasis: FeeBasis;
  minUnitPriceCents: number;
  maxUnitPriceCents: number | null;
  fixedFeeCents: number;
  appliesToFreeBookings: boolean;
  zeroNetDiscountPolicy: ZeroNetDiscountFeePolicy;
  effectiveFrom: ISODate;
  effectiveTo: ISODate | null;
  isActive: boolean;
  createdAt: ISODate;
}

export interface DiscountCode {
  id: ID;
  fundingSource: DiscountFundingSource;
  ownerHostId: ID | null;
  code: string;
  discountType: DiscountType;
  percentBps: number | null;
  amountOffCents: number | null;
  currency: string | null;
  scopeType: DiscountScopeType;
  targetHostId: ID | null;
  targetEventId: ID | null;
  targetClassSeriesId: ID | null;
  maxRedemptions: number | null;
  redemptionsCount: number;
  maxRedemptionsPerUser: number | null;
  startsAt: ISODate | null;
  expiresAt: ISODate | null;
  isActive: boolean;
  createdByUserId: ID;
  createdAt: ISODate;
  updatedAt: ISODate;
}

export interface DiscountRedemption {
  id: ID;
  discountCodeId: ID;
  userId: ID;
  bookingId: ID | null;
  classPassId: ID | null;
  fundingSourceSnapshot: DiscountFundingSource;
  codeSnapshot: string;
  discountAppliedCents: number;
  status: DiscountRedemptionStatus;
  createdAt: ISODate;
  updatedAt: ISODate;
}

export interface PaymentRecord {
  id: ID;
  hostId: ID;
  userId: ID;
  bookingId: ID | null;
  classPassId: ID | null;
  method: PaymentMethod;
  status: PaymentStatus;
  currency: string;
  grossSubtotalCents: number;
  hostDiscountCents: number;
  platformDiscountCents: number;
  amountDueCents: number;
  platformFeeCents: number;
  stripeApplicationFeeCents: number | null;
  amountCapturedCents: number;
  stripeConnectedAccountId: string | null;
  stripeCheckoutSessionId: string | null;
  stripePaymentIntentId: string | null;
  stripeChargeId: string | null;
  idempotencyKey: string;
  manualReferenceNote: string | null;
  confirmedAt: ISODate | null;
  confirmedByUserId: ID | null;
  expiresAt: ISODate | null;
  failureReason: string | null;
  createdAt: ISODate;
  updatedAt: ISODate;
}

export interface RefundRecord {
  id: ID;
  hostId: ID;
  paymentId: ID;
  bookingId: ID | null;
  classPassId: ID | null;
  requestedByUserId: ID;
  refundMethod: RefundMethod;
  status: RefundStatus;
  amountCents: number;
  platformFeeRefundedCents: number;
  creditsClawbackRequested: number | null;
  currency: string;
  reason: RefundReason;
  reasonDetail: string | null;
  stripeRefundId: string | null;
  failureReason: string | null;
  processedAt: ISODate | null;
  createdAt: ISODate;
  updatedAt: ISODate;
}

export interface OfflinePlatformFeeRecord {
  id: ID;
  hostId: ID;
  bookingId: ID;
  paymentId: ID | null;
  feeSource: 'manual_payment' | 'zero_net_discount';
  feeRuleId: ID | null;
  feeAmountCents: number;
  currency: string;
  status: OfflineFeeStatus;
  settlementReference: string | null;
  notes: string | null;
  recordedAt: ISODate;
  settledAt: ISODate | null;
  updatedByUserId: ID | null;
}

export interface StripeWebhookEventRecord {
  id: ID;
  stripeEventId: string;
  eventType: string;
  stripeAccountId: string | null;
  apiVersion: string | null;
  livemode: boolean;
  payload: Record<string, unknown>;
  processingStatus: WebhookProcessingStatus;
  attempts: number;
  lastError: string | null;
  receivedAt: ISODate;
  processedAt: ISODate | null;
}

export interface BookingRecord {
  id: ID;
  bookingReference: string;
  idempotencyKey: string | null;
  hostId: ID;
  userId: ID;
  targetKind: BookingTargetKind;
  eventId: ID | null;
  classSessionId: ID | null;
  status: BookingStatus;
  /** Payment state is kept strictly separate from booking status. */
  paymentStatus: BookingPaymentStatus;
  paymentMethod?: PaymentMethod | null;
  discountAppliedCents?: number;
  platformFeeCents?: number;
  totalCents: number;
  currency: string;
  holdExpiresAt: ISODate | null;
  cancelledAt: ISODate | null;
  cancellationReason: string | null;
  /** Tracks whether class-pass credits were forfeited or held without auto-restore on cancellation. */
  cancellationCreditOutcome?: CancellationCreditOutcome;
  attendanceStatus?: AttendanceStatus;
  checkedInCount?: number;
  attendanceRecordedAt?: ISODate | null;
  attendanceRecordedBy?: ID | null;
  createdAt: ISODate;
  updatedAt: ISODate;
}

export interface BookingItemRecord {
  id: ID;
  bookingId: ID;
  itemKind: 'event_ticket' | 'class_spot';
  eventId: ID | null;
  ticketTypeId: ID | null;
  ticketTypeNameSnapshot: string | null;
  classSessionId: ID | null;
  settlementMethod?: ClassSettlementMethod | 'event_ticket';
  pricingTierSnapshot?: PricingTierSnapshot;
  classPassId?: ID | null;
  creditCostSnapshot?: number | null;
  quantity: number;
  unitPriceCentsSnapshot: number;
  currency: string;
  lineGrossCents: number;
  hostDiscountCents?: number;
  platformDiscountCents?: number;
  lineNetDueCents?: number;
  feeRuleId?: ID | null;
  unitPlatformFeeCentsSnapshot?: number;
  linePlatformFeeCentsSnapshot?: number;
  createdAt: ISODate;
}

export interface Database {
  version: number;
  users: UserRecord[];
  profiles: Profile[];
  hosts: Host[];
  hostFollows: HostFollow[];
  memberships: Membership[];
  invitations: Invitation[];
  audit: AuditEntry[];
  outbox: OutboxEmail[];
  resetTokens: ResetToken[];
  categories: Category[];
  events: EventRecord[];
  eventTicketTypes: EventTicketType[];
  externalEventListings: ExternalEventListing[];
  classSeries: ClassSeries[];
  classRecurrenceSlots: ClassRecurrenceSlot[];
  classSessions: ClassSession[];
  classPassProducts: ClassPassProduct[];
  classPassEligibleSeries: ClassPassEligibleSeries[];
  participantClassPasses: ParticipantClassPass[];
  passRefundHolds: PassRefundHold[];
  classCreditLedgerEntries: ClassCreditLedgerEntry[];
  hostParticipantRestrictions: HostParticipantRestriction[];
  hostNoShowPolicies: HostNoShowPolicy[];
  hostPaymentAccounts: HostPaymentAccount[];
  eventPlatformFeeRules: EventPlatformFeeRule[];
  discountCodes: DiscountCode[];
  discountRedemptions: DiscountRedemption[];
  bookings: BookingRecord[];
  bookingItems: BookingItemRecord[];
  payments: PaymentRecord[];
  refunds: RefundRecord[];
  offlinePlatformFeeRecords: OfflinePlatformFeeRecord[];
  stripeWebhookEvents: StripeWebhookEventRecord[];
  notifications: AppNotification[];
}

// ─── View models returned to the UI ──────────────────────────────────────────

export interface SessionUser {
  id: ID;
  email: string;
  fullName: string;
  avatarUrl: string | null;
}

export interface HostSummary {
  id: ID;
  handle: string;
  name: string;
  color: HostColor;
  logoUrl: string | null;
  coverUrl: string | null;
  hostType: HostType;
  activityFocus: ActivityFocus;
  city: string;
  suburb: string;
  timezone: string;
}

export interface MyHost {
  membershipId: ID;
  role: HostRole;
  status: 'active' | 'suspended';
  joinedAt: ISODate;
  host: HostSummary;
}

export type WorkspaceHost = Omit<Host, 'createdBy' | 'paymentSettingsHolderId'>;

export interface Workspace {
  host: WorkspaceHost;
  membership: { id: ID; role: HostRole; status: MembershipStatus };
  /** What the signed-in member can do in this host right now, as the server decides it. */
  permissions: HostAction[];
}

export interface PublicHostView {
  handle: string;
  name: string;
  hostType: HostType;
  activityFocus: ActivityFocus;
  color: HostColor;
  logoUrl: string | null;
  coverUrl: string | null;
  description: string;
  city: string;
  suburb: string;
  website: string;
  instagram: string;
  publicEmail: string;
  createdAt: ISODate;
  viewerCanManage: boolean;
}

export interface TeamMember {
  membershipId: ID;
  fullName: string;
  /** Sign-in email. Null unless the viewer is an Owner of this host, or it's the viewer's own row (decision F-2). */
  email: string | null;
  avatarUrl: string | null;
  role: HostRole;
  status: 'active' | 'suspended';
  joinedAt: ISODate;
  isYou: boolean;
  /**
   * What this member can do while their access is on. Only given to viewers who can change permissions
   * (the Owner) and for the viewer's own row; null otherwise.
   */
  permissions: HostAction[] | null;
}

export interface InvitationView {
  id: ID;
  email: string;
  role: InvitableRole;
  status: InvitationStatus;
  invitedByName: string;
  createdAt: ISODate;
  expiresAt: ISODate;
  respondedAt: ISODate | null;
}

export interface MyInvitation {
  token: string;
  role: InvitableRole;
  host: HostSummary;
  invitedByName: string;
  createdAt: ISODate;
  expiresAt: ISODate;
}

export type InvitationReview =
  | {
      kind: 'ok';
      status: InvitationStatus;
      role: InvitableRole;
      host: HostSummary;
      invitedByName: string;
      createdAt: ISODate;
      expiresAt: ISODate;
      existingMembership: 'active' | 'suspended' | null;
    }
  | { kind: 'email_mismatch'; maskedEmail: string };

export interface AuditView {
  id: ID;
  actorName: string;
  action: AuditAction;
  subject: string;
  detail: string | null;
  createdAt: ISODate;
  entityId?: ID;
}

export interface EventView extends Omit<EventRecord, 'hostId' | 'createdBy'> {
  category: Category;
  ticketTypes: EventTicketType[];
}

export interface ClassSeriesView extends Omit<ClassSeries, 'hostId' | 'createdBy'> {
  category: Category;
  slots: ClassRecurrenceSlot[];
  sessions: ClassSession[];
}

export interface ScheduleItemView {
  id: ID;
  sourceKind: 'event' | 'class_session';
  sourceId: ID;
  parentSeriesId: ID | null;
  title: string;
  categoryName: string;
  startsAt: ISODate;
  endsAt: ISODate;
  durationMinutes: number;
  timezone: string;
  location: string;
  city: string;
  suburb: string;
  leader: string;
  coverUrl: string | null;
  capacity: number | null;
  spotsAllocated: number;
  status: 'draft' | 'published' | 'scheduled' | 'cancelled' | 'completed';
  cancellationReason: string | null;
  priceSummary: string;
  isRecurringInstance: boolean;
}

export interface PublicScheduleItemView {
  id: ID;
  sourceKind: 'event' | 'class_session';
  sourceId: ID;
  parentSeriesId: ID | null;
  title: string;
  categoryName: string;
  startsAt: ISODate;
  endsAt: ISODate;
  durationMinutes: number;
  timezone: string;
  location: string;
  city: string;
  suburb: string;
  leader: string;
  coverUrl: string | null;
  capacity: number | null;
  priceSummary: string;
  status: 'published' | 'scheduled';
}

export interface GenerateSessionsResult {
  created: ClassSession[];
  skippedCount: number;
}

// ─── Module 3: Discovery, Follow & Booking view models ───────────────────────

export interface DiscoveryFilters {
  city?: string;
  suburb?: string;
  categorySlug?: string;
  kind?: DiscoveryItemKind | 'all';
  query?: string;
}

export interface DiscoveryItemView {
  itemKind: DiscoveryItemKind;
  id: ID;
  parentSeriesId: ID | null;
  hostHandle: string | null;
  hostName: string;
  hostColor: HostColor | null;
  hostLogoUrl: string | null;
  categorySlug: string;
  categoryName: string;
  title: string;
  description: string;
  startsAt: ISODate;
  endsAt: ISODate;
  timezone: string;
  city: string;
  suburb: string;
  location: string;
  leader: string;
  coverUrl: string | null;
  capacity: number | null;
  spotsRemaining: number | null;
  priceSummary: string;
  isFree: boolean;
  externalUrl: string | null;
}

export interface DiscoveryFacets {
  cities: string[];
  suburbsByCity: Record<string, string[]>;
  categories: Category[];
}

export interface PublicTicketTypeView {
  id: ID;
  name: string;
  description: string;
  priceCents: number;
  currency: string;
  earlyBirdActive: boolean;
  earlyBirdPriceCents: number | null;
  earlyBirdStartsAt: ISODate | null;
  earlyBirdEndsAt: ISODate | null;
  earlyBirdMaxQuantity: number | null;
  earlyBirdRemaining: number | null;
  effectiveUnitPriceCents: number;
  capacity: number | null;
  spotsRemaining: number | null;
  minPerOrder: number;
  maxPerOrder: number | null;
  salesStartAt: ISODate | null;
  salesEndAt: ISODate | null;
  onSale: boolean;
  saleState: 'on_sale' | 'upcoming' | 'ended' | 'sold_out';
}

export interface PublicEventDetailView {
  id: ID;
  title: string;
  description: string;
  coverUrl: string | null;
  startsAt: ISODate;
  endsAt: ISODate;
  timezone: string;
  city: string;
  suburb: string;
  venueName: string;
  streetAddress: string;
  organizerName: string;
  overallCapacity: number | null;
  spotsRemaining: number | null;
  status: 'published';
  category: Category;
  host: HostSummary;
  ticketTypes: PublicTicketTypeView[];
  acceptsStripe: boolean;
  acceptsManualPayment: boolean;
  stripeReady: boolean;
  cashEnabled: boolean;
  payidEnabled: boolean;
  hasStarted: boolean;
  hasEnded: boolean;
  isSoldOut: boolean;
}

export interface PublicClassSessionView {
  id: ID;
  startsAt: ISODate;
  endsAt: ISODate;
  durationMinutes: number;
  timezone: string;
  location: string;
  leader: string;
  effectiveCapacity: number | null;
  spotsRemaining: number | null;
  priceCents: number;
  currency: string;
  status: 'scheduled' | 'cancelled';
  isPast: boolean;
  isFull: boolean;
  viewerHasActiveBooking: boolean;
  viewerBookingId: ID | null;
}

export interface PublicClassSeriesDetailView {
  id: ID;
  title: string;
  description: string;
  coverUrl: string | null;
  timezone: string;
  defaultDurationMinutes: number;
  defaultCapacity: number | null;
  defaultLocation: string;
  defaultLeader: string;
  city: string;
  suburb: string;
  isRecurring: boolean;
  recurrenceFrequency: RecurrenceFrequency | null;
  recurrenceInterval: number | null;
  seriesStartsOn: string | null;
  seriesEndsOn: string | null;
  dropInPriceCents: number;
  currency: string;
  acceptsClassPass: boolean;
  creditsRequired: number | null;
  acceptsStripe: boolean;
  acceptsManualPayment: boolean;
  stripeReady: boolean;
  cashEnabled: boolean;
  payidEnabled: boolean;
  lateCancelCutoffMinutes: number | null;
  lateCancelForfeitsCredit: boolean;
  cancellationPolicySummary: string;
  category: Category;
  host: HostSummary;
  slots: Array<{
    id: ID;
    dayOfWeek: number;
    localStartTime: string;
    durationMinutesOverride: number | null;
    locationOverride: string | null;
    leaderOverride: string | null;
  }>;
  upcomingSessions: PublicClassSessionView[];
}

export interface ExternalEventDetailView {
  id: ID;
  category: Category;
  title: string;
  description: string;
  organizerName: string;
  externalUrl: string;
  coverUrl: string | null;
  startsAt: ISODate;
  endsAt: ISODate;
  timezone: string;
  city: string;
  suburb: string;
  venueName: string;
  isFree: boolean;
  priceSummary: string;
  hasEnded: boolean;
}

export interface HostFollowStatus {
  followerCount: number;
  isFollowing: boolean;
}

export interface FollowedHostView {
  host: PublicHostView;
  followedAt: ISODate;
}

export interface EligibleClassPassView {
  id: ID;
  passTitle: string;
  creditsGranted: number;
  creditsRemaining: number;
  creditsRequired: number;
  expiresAt: ISODate | null;
  appliesToAllSeries: boolean;
}

export interface BookingItemView {
  id: ID;
  itemKind: 'event_ticket' | 'class_spot';
  label: string;
  settlementMethod: ClassSettlementMethod | 'event_ticket';
  pricingTier?: PricingTierSnapshot;
  classPassId: ID | null;
  creditCostSnapshot: number | null;
  quantity: number;
  unitPriceCents: number;
  currency: string;
  lineTotalCents: number;
  hostDiscountCents?: number;
  platformDiscountCents?: number;
  linePlatformFeeCents?: number;
}

export interface MyRefundSummary {
  id: ID;
  refundMethod: RefundMethod;
  status: RefundStatus;
  amountCents: number;
  currency: string;
  reason: RefundReason;
  reasonDetail: string | null;
  stripeRefundId: string | null;
  failureReason: string | null;
  processedAt: ISODate | null;
  createdAt: ISODate;
  isSimulatedDemo: boolean;
}

export interface MyPaymentTransactionView {
  id: ID;
  bookingId: ID | null;
  bookingReference: string | null;
  bookingStatus: BookingStatus | null;
  targetKind: BookingTargetKind | null;
  activityTitle: string;
  host: HostSummary;
  method: PaymentMethod;
  status: PaymentStatus;
  currency: string;
  grossSubtotalCents: number;
  hostDiscountCents: number;
  platformDiscountCents: number;
  amountDueCents: number;
  amountCapturedCents: number;
  platformFeeCents: number;
  stripePaymentIntentId: string | null;
  stripeCheckoutSessionId: string | null;
  stripeChargeId: string | null;
  failureReason: string | null;
  confirmedAt: ISODate | null;
  createdAt: ISODate;
  updatedAt: ISODate;
  isSimulatedDemo: boolean;
  refundedCents: number;
  refunds: MyRefundSummary[];
}

export interface BookingDetailView {
  id: ID;
  bookingReference: string;
  targetKind: BookingTargetKind;
  eventId: ID | null;
  classSessionId: ID | null;
  parentSeriesId: ID | null;
  status: BookingStatus;
  paymentStatus: BookingPaymentStatus;
  paymentId?: ID | null;
  paymentMethod?: PaymentMethod | null;
  paymentFailureReason?: string | null;
  paymentConfirmedAt?: ISODate | null;
  stripeCheckoutSessionId?: string | null;
  stripePaymentIntentId?: string | null;
  subtotalCents?: number;
  hostDiscountCents?: number;
  platformDiscountCents?: number;
  platformFeeCents?: number;
  discountCode?: string | null;
  feeDisclosure?: string;
  refundedCents?: number;
  refunds?: MyRefundSummary[];
  attendanceStatus?: AttendanceStatus;
  checkedInCount?: number;
  attendanceRecordedAt?: ISODate | null;
  totalCents: number;
  currency: string;
  usesClassPass: boolean;
  creditsUsed: number;
  holdExpiresAt: ISODate | null;
  host: HostSummary;
  title: string;
  coverUrl: string | null;
  startsAt: ISODate;
  endsAt: ISODate;
  timezone: string;
  location: string;
  city: string;
  suburb: string;
  cancellationPolicySummary: string;
  lateCancelCutoffMinutes: number | null;
  lateCancelForfeitsCredit: boolean;
  isPastCancellationCutoff: boolean;
  creditOutcome: CancellationCreditOutcome;
  items: BookingItemView[];
  canCancel: boolean;
  createdAt: ISODate;
  cancelledAt: ISODate | null;
  cancellationReason: string | null;
}

// ─── Module 4: Payments, Pricing, Discounts & Refunds view models ────────────

export interface EventPricingPreviewLine {
  ticketTypeId: ID;
  ticketTypeName: string;
  pricingTier: PricingTierSnapshot;
  quantity: number;
  unitPriceCents: number;
  lineGrossCents: number;
  hostDiscountCents: number;
  platformDiscountCents: number;
  lineNetDueCents: number;
  unitPlatformFeeCents: number;
  linePlatformFeeCents: number;
}

export interface EventPricingPreviewView {
  currency: string;
  lines: EventPricingPreviewLine[];
  grossSubtotalCents: number;
  hostDiscountCents: number;
  platformDiscountCents: number;
  totalDiscountCents: number;
  amountDueCents: number;
  platformFeeCents: number;
  discountCode: string | null;
  discountFundingSource: DiscountFundingSource | null;
  feeDisclosure: string;
  offlineFeeNote: string | null;
  hasZeroNetDecisionBlock: boolean;
}

export interface ManualPaymentInstructionsView {
  bookingId: ID;
  bookingReference: string;
  method: 'cash' | 'payid';
  amountDueCents: number;
  currency: string;
  cashInstructions: string | null;
  payidIdentifierType: PayIdIdentifierType | null;
  payidIdentifier: string | null;
  payidAccountName: string | null;
  payidInstructions: string | null;
  holdExpiresAt: ISODate | null;
  note: string;
}

export type HostPaymentAccountView = HostPaymentAccount;

export interface HostPaymentView {
  id: ID;
  bookingId: ID | null;
  bookingReference: string | null;
  bookingStatus: BookingStatus | null;
  eventTitle: string;
  participantName: string;
  participantEmail: string | null;
  method: PaymentMethod;
  status: PaymentStatus;
  currency: string;
  grossSubtotalCents: number;
  hostDiscountCents: number;
  platformDiscountCents: number;
  amountDueCents: number;
  amountCapturedCents: number;
  platformFeeCents: number;
  stripeApplicationFeeCents: number | null;
  stripePaymentIntentId: string | null;
  stripeCheckoutSessionId: string | null;
  manualReferenceNote: string | null;
  confirmedAt: ISODate | null;
  confirmedByName: string | null;
  failureReason: string | null;
  refundedCents: number;
  refundableCents: number;
  createdAt: ISODate;
}

export interface RefundView {
  id: ID;
  paymentId: ID;
  bookingId: ID | null;
  bookingReference: string | null;
  refundMethod: RefundMethod;
  status: RefundStatus;
  amountCents: number;
  platformFeeRefundedCents: number;
  currency: string;
  reason: RefundReason;
  reasonDetail: string | null;
  stripeRefundId: string | null;
  requestedByName: string;
  failureReason: string | null;
  processedAt: ISODate | null;
  createdAt: ISODate;
}

export interface OfflineFeeView {
  id: ID;
  bookingId: ID;
  bookingReference: string | null;
  paymentId: ID | null;
  feeSource: 'manual_payment' | 'zero_net_discount';
  feeAmountCents: number;
  currency: string;
  status: OfflineFeeStatus;
  settlementReference: string | null;
  notes: string | null;
  recordedAt: ISODate;
  settledAt: ISODate | null;
}

export interface HostFinancialSummaryView {
  currency: string;
  stripeGrossCapturedCents: number;
  stripePlatformFeeCents: number;
  stripeRefundedCents: number;
  manualGrossConfirmedCents: number;
  manualRefundedCents: number;
  awaitingManualCount: number;
  awaitingManualCents: number;
  offlineFeesAccruedCents: number;
  offlineFeesSettledCents: number;
  pendingRefundCount: number;
  discountHostFundedCents: number;
  discountPlatformFundedCents: number;
}

/** Legacy compatibility view for Module 1 schedule tests; derived from canonical events & class_sessions. */
export interface ActivityView {
  id: ID;
  kind: ActivityKind;
  title: string;
  startsAt: ISODate;
  durationMinutes: number;
  capacity: number | null;
  spotsTaken: number;
  location: string;
  leader: string;
  imageUrl: string | null;
  status: 'scheduled' | 'cancelled';
  createdAt: ISODate;
}

// ─── Module 5: Host Bookings, Attendance, Restrictions, Passes, Reports & Notifications ───

export interface HostBookingItemView {
  id: ID;
  itemKind: 'event_ticket' | 'class_spot';
  label: string;
  settlementMethod: ClassSettlementMethod | 'event_ticket';
  pricingTier?: PricingTierSnapshot;
  quantity: number;
  creditCostSnapshot: number | null;
  /** Null unless caller is Owner or holds finance.view. */
  lineNetDueCents: number | null;
  unitPriceCents: number | null;
}

export interface HostBookingView {
  id: ID;
  bookingReference: string;
  targetKind: BookingTargetKind;
  eventId: ID | null;
  classSessionId: ID | null;
  parentSeriesId: ID | null;
  activityTitle: string;
  startsAt: ISODate;
  endsAt: ISODate;
  timezone: string;
  location: string;
  participantUserId: ID;
  participantName: string;
  /** Null unless caller is Owner or holds finance.view (Decision F-2 privacy boundary). */
  participantEmail: string | null;
  /** Status fields kept strictly separate per requirements. */
  status: BookingStatus;
  paymentStatus: BookingPaymentStatus;
  paymentMethod: PaymentMethod | null;
  /** Financial amount masked (null) unless caller holds finance.view or Owner. */
  totalCents: number | null;
  currency: string;
  totalQuantity: number;
  usesClassPass: boolean;
  creditsUsed: number;
  attendanceTrackingMode: AttendanceTrackingMode;
  attendanceStatus: AttendanceStatus;
  checkedInCount: number;
  attendanceRecordedAt: ISODate | null;
  attendanceRecordedByName: string | null;
  hasActiveRestriction: boolean;
  itemsSummary: string;
  items: HostBookingItemView[];
  createdAt: ISODate;
  cancelledAt: ISODate | null;
  cancellationReason: string | null;
}

export interface HostKnownParticipantView {
  userId: ID;
  fullName: string;
  /** Null unless caller is Owner or holds finance.view. */
  email: string | null;
  totalBookingsCount: number;
  confirmedBookingsCount: number;
  activePassCount: number;
  lastActivityAt: ISODate | null;
}

export interface HostParticipantRestrictionView {
  id: ID;
  userId: ID;
  participantName: string;
  /** Null unless caller is Owner or holds finance.view. */
  participantEmail: string | null;
  restrictionType: RestrictionType;
  sourceReason: RestrictionSourceReason;
  status: RestrictionStatus;
  isCurrentlyEnforced: boolean;
  startsAt: ISODate;
  endsAt: ISODate | null;
  /** Host-entered internal note; null unless caller holds restrictions.manage. */
  internalNote: string | null;
  createdByName: string;
  liftedByName: string | null;
  liftedAt: ISODate | null;
  liftReason: string | null;
  createdAt: ISODate;
}

export type HostNoShowPolicyView = HostNoShowPolicy;

export interface HostClassPassView {
  id: ID;
  userId: ID;
  participantName: string;
  /** Null unless caller is Owner or holds finance.view. */
  participantEmail: string | null;
  passTitle: string;
  status: ClassPassStatus;
  creditsGranted: number;
  creditsRemaining: number;
  expiresAt: ISODate | null;
  purchasedAt: ISODate;
  recentLedger: ClassCreditLedgerEntry[];
}

export interface OperationalActivitySummary {
  sourceKind: 'event' | 'class_session';
  sourceId: ID;
  parentSeriesId: ID | null;
  title: string;
  startsAt: ISODate;
  timezone: string;
  status: string;
  capacity: number | null;
  spotsBooked: number;
  utilisationPct: number | null;
  confirmedBookings: number;
  pendingBookings: number;
  cancelledOrExpiredBookings: number;
  attendanceTrackingMode: AttendanceTrackingMode;
  checkedInBookings: number;
  checkedInHeadcount: number;
  noShowBookings: number;
  excusedBookings: number;
  unrecordedBookings: number;
}

export interface HostOperationalReportView {
  totalBookings: number;
  eventBookingsCount: number;
  classBookingsCount: number;
  distinctParticipantsCount: number;
  /** Capacity utilisation computed strictly over upcoming/active finite-capacity items. */
  finiteCapacityActivityCount: number;
  unlimitedCapacityActivityCount: number;
  finiteCapacityTotal: number;
  finiteSpotsBooked: number;
  capacityUtilisationPct: number | null;
  bookingStatusCounts: Record<BookingStatus, number>;
  paymentStatusCounts: Record<BookingPaymentStatus, number>;
  /** Attendance metrics computed strictly over confirmed bookings whose parent enables optional tracking. */
  attendanceEnabledActivitiesCount: number;
  attendanceTrackableConfirmedCount: number;
  attendanceCounts: Record<AttendanceStatus, number>;
  checkedInHeadcountTotal: number;
  activeRestrictionsCount: number;
  activities: OperationalActivitySummary[];
}

export type NotificationView = AppNotification;

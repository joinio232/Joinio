import type { HostAction } from './backend/permissions';
import type {
  ActivityFocus,
  AttendanceStatus,
  AttendanceTrackingMode,
  BookingPaymentStatus,
  BookingStatus,
  ClassSeriesStatus,
  ClassSessionStatus,
  DiscoveryItemKind,
  EventStatus,
  HostRole,
  HostType,
  InvitableRole,
  NotificationCategory,
  OfflineFeeStatus,
  PaymentMethod,
  PaymentStatus,
  RecurrenceFrequency,
  RefundReason,
  RefundStatus,
  RestrictionStatus,
  RestrictionType,
} from './backend/types';

export const ROLE_LABELS: Record<HostRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  manager: 'Manager',
  staff: 'Staff',
};

/**
 * Intended scope from the consolidated spec. These roles are PROPOSED and their
 * permissions are not approved yet, so the copy describes intent, not current access.
 */
export const INVITABLE_ROLE_DETAILS: Record<InvitableRole, string> = {
  admin: 'Helps run the host account. Exact permissions are still being finalised.',
  manager: 'Intended to manage activities, sessions, bookings, participants and attendance.',
  staff: 'Intended for day-to-day tasks like checking booking lists and recording attendance.',
};

export const HOST_TYPE_LABELS: Record<HostType, string> = {
  individual: 'Independent operator',
  business: 'Business',
  studio: 'Studio',
  group: 'Group or club',
  charity: 'Charity',
  organisation: 'Organisation',
};

export const HOST_TYPE_DETAILS: Record<HostType, string> = {
  individual: 'You run things yourself: an instructor, coach, artist or organiser.',
  business: 'A company or small business that runs events or classes.',
  studio: 'A studio or venue with a regular class timetable.',
  group: 'A community group, club or meetup.',
  charity: 'A registered charity or not-for-profit.',
  organisation: 'A larger organisation, institution or association.',
};

export const ACTIVITY_FOCUS_LABELS: Record<ActivityFocus, string> = {
  events: 'Events',
  classes: 'Classes',
  both: 'Events & classes',
};

export const ACTIVITY_FOCUS_DETAILS: Record<ActivityFocus, string> = {
  events: 'One-off or occasional events, usually with tickets.',
  classes: 'Scheduled classes, including recurring sessions.',
  both: 'A mix of events and classes under one host.',
};

/** Lower-case noun phrase for sentences, e.g. "events and classes". */
export const ACTIVITY_FOCUS_NOUN: Record<ActivityFocus, string> = {
  events: 'events',
  classes: 'classes',
  both: 'events and classes',
};

/** A permission as a phrase that follows "can", e.g. "can edit the public profile". */
export function permissionPhrase(permission: HostAction): string {
  const label = PERMISSION_LABELS[permission].label;
  return label.charAt(0).toLowerCase() + label.slice(1);
}

/** Plain-language names for host permissions, as the Owner sees them when changing a member's access. */
export const PERMISSION_LABELS: Record<HostAction, { label: string; detail: string }> = {
  'workspace.view': { label: 'Open the workspace', detail: 'Comes with every active membership.' },
  'profile.edit': { label: 'Edit the public profile', detail: 'Name, web address, description, photos, location and links.' },
  'settings.edit': { label: 'Change host settings', detail: 'Host type, what you run, and the workspace colour.' },
  'team.view': { label: 'See the team', detail: 'Names and roles of everyone on the team.' },
  'team.invite': { label: 'Invite people', detail: 'Send invitations and withdraw pending ones.' },
  'team.manage': { label: 'Manage team access', detail: 'Suspend, reactivate or remove members, and see the access history.' },
  'team.permissions': { label: 'Change roles and permissions', detail: 'Kept with the Owner.' },
  'events.manage': { label: 'Manage events', detail: 'Create drafts, edit details, publish and cancel events.' },
  'tickets.manage': { label: 'Configure event tickets', detail: 'Create and edit ticket tiers, prices and tier capacity.' },
  'classes.manage': { label: 'Manage classes & recurring series', detail: 'Create class offerings, define weekday schedules and pause or resume classes.' },
  'schedule.manage': { label: 'Manage individual sessions', detail: 'Generate, edit and cancel scheduled class sessions.' },
  'bookings.view': { label: 'View participant bookings', detail: 'See Event and Class participant rosters and booking details.' },
  'bookings.manage': { label: 'Manage bookings', detail: 'Prepared for host-side booking actions once cancellation policies are approved.' },
  'attendance.record': { label: 'Record optional attendance', detail: 'Mark confirmed bookings as checked in, no-show, excused or unrecorded where enabled.' },
  'passes.manage': { label: 'Manage class pass credits', detail: 'View participant passes at this host and record audited manual credit adjustments.' },
  'policies.manage': { label: 'Draft no-show policies', detail: 'Save draft host no-show policies; activation stays disabled pending PO sign-off.' },
  'restrictions.manage': { label: 'Manage participant restrictions', detail: 'Create and lift manual host-scoped booking or cash/PayID restrictions.' },
  'payments.manual_confirm': { label: 'Confirm Cash & PayID payments', detail: 'Mark awaiting Cash or PayID bookings as paid and record manual payment notes.' },
  'refunds.manage': { label: 'Manage refunds', detail: 'Submit Stripe refund requests and record manual Cash or PayID refunds.' },
  'discounts.manage': { label: 'Manage discount codes', detail: 'Create and pause Host-funded promo codes scoped to this host.' },
  'reports.view': { label: 'View operational reports', detail: 'See booking summaries, capacity utilisation and attendance breakdowns without financial PII.' },
  'finance.view': { label: 'View payments & fee ledger', detail: 'Read Host payment records, refunds, accrued offline fees and financial summaries.' },
  'payments.settings': { label: 'Manage Stripe payment settings', detail: 'Only one person per host can hold this.' },
};

export const EVENT_STATUS_LABELS: Record<EventStatus, string> = {
  draft: 'Draft',
  published: 'Published',
  cancelled: 'Cancelled',
  completed: 'Completed',
};

export const CLASS_SERIES_STATUS_LABELS: Record<ClassSeriesStatus, string> = {
  active: 'Active',
  paused: 'Paused',
  archived: 'Archived',
};

export const CLASS_SESSION_STATUS_LABELS: Record<ClassSessionStatus, string> = {
  scheduled: 'Scheduled',
  cancelled: 'Cancelled',
  completed: 'Completed',
};

export const RECURRENCE_FREQUENCY_LABELS: Record<RecurrenceFrequency, string> = {
  weekly: 'Weekly',
  biweekly: 'Every 2 weeks',
  monthly: 'Monthly',
};

export const WEEKDAY_SHORT_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
export const WEEKDAY_FULL_LABELS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

export const DISCOVERY_KIND_LABELS: Record<DiscoveryItemKind, string> = {
  event: 'Event',
  class: 'Class',
  external: 'External event',
};

export const BOOKING_STATUS_LABELS: Record<BookingStatus, string> = {
  confirmed: 'Confirmed',
  pending_payment: 'Pending payment',
  awaiting_manual_confirmation: 'Awaiting confirmation',
  cancelled: 'Cancelled',
  expired: 'Expired',
};

export const BOOKING_PAYMENT_STATUS_LABELS: Record<BookingPaymentStatus, string> = {
  not_required: 'Not required',
  pending: 'Unpaid',
  awaiting_manual_confirmation: 'Awaiting manual receipt',
  succeeded: 'Paid',
  failed: 'Declined',
  expired: 'Expired',
  cancelled: 'Cancelled',
};

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  stripe_card: 'Card (Stripe)',
  cash: 'Cash',
  payid: 'PayID',
};

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  initiated: 'Initiated',
  pending_customer_action: 'Awaiting card checkout',
  awaiting_manual_confirmation: 'Awaiting manual confirmation',
  succeeded: 'Paid',
  failed: 'Failed',
  expired: 'Expired',
  cancelled: 'Cancelled',
};

export const REFUND_STATUS_LABELS: Record<RefundStatus, string> = {
  requested: 'Requested',
  pending_provider: 'Pending Stripe confirmation',
  succeeded: 'Refunded',
  failed: 'Refund failed',
  cancelled: 'Cancelled',
};

export const REFUND_REASON_LABELS: Record<RefundReason, string> = {
  customer_cancelled: 'Participant cancelled',
  host_cancelled: 'Host cancelled',
  duplicate: 'Duplicate / oversell recovery',
  dispute: 'Dispute',
  goodwill: 'Goodwill',
  other: 'Other',
};

export const OFFLINE_FEE_STATUS_LABELS: Record<OfflineFeeStatus, string> = {
  accrued: 'Accrued (not deducted)',
  invoiced: 'Invoiced',
  settled: 'Settled',
  waived: 'Waived',
  voided_refund: 'Voided (refund)',
};

export const ATTENDANCE_MODE_LABELS: Record<AttendanceTrackingMode, { label: string; description: string }> = {
  disabled: {
    label: 'Disabled (attendance not tracked)',
    description: 'Confirmed bookings remain not applicable; no check-in or no-show marking appears on the roster.',
  },
  optional: {
    label: 'Optional tracking enabled',
    description: 'Authorised members can mark check-in, no-show, or excused. Unrecorded stays distinct from no-show.',
  },
};

export const ATTENDANCE_STATUS_LABELS: Record<AttendanceStatus, string> = {
  not_applicable: 'Not applicable',
  unrecorded: 'Unrecorded',
  checked_in: 'Attended',
  no_show: 'No-show',
  excused: 'Excused',
};

export const RESTRICTION_TYPE_LABELS: Record<RestrictionType, { label: string; description: string }> = {
  booking_blocked: {
    label: 'Booking blocked',
    description: 'Blocks new event and class bookings with this host while active.',
  },
  manual_payment_blocked: {
    label: 'Cash / PayID blocked',
    description: 'Blocks manual offline payment methods (Cash and PayID) for bookings with this host.',
  },
  prepayment_required: {
    label: 'Prepayment required',
    description: 'Requires upfront Stripe or eligible Class Pass settlement for this host.',
  },
};

export const RESTRICTION_STATUS_LABELS: Record<RestrictionStatus, string> = {
  active: 'Active',
  lifted: 'Lifted',
  expired: 'Expired',
};

export const NOTIFICATION_CATEGORY_LABELS: Record<NotificationCategory, string> = {
  team_invite: 'Team invitation',
  booking: 'Booking',
  payment: 'Payment',
  schedule_change: 'Schedule change',
  pass_credit: 'Class Pass credit',
  restriction: 'Account restriction',
  system: 'System',
};

export const CREDIT_LEDGER_ENTRY_LABELS: Record<import('./backend/types').CreditLedgerEntryType, string> = {
  grant_purchase: 'Credits granted',
  redeem_booking: 'Redeemed for booking',
  restore_cancellation: 'Restored on cancellation',
  restore_host_cancelled: 'Restored (host cancelled)',
  forfeit_late_cancel: 'Forfeited (late cancel)',
  forfeit_no_show: 'Forfeited (no-show)',
  expire: 'Expired',
  refund_clawback: 'Refund clawback',
  manual_adjustment: 'Manual adjustment',
};

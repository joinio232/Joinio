/**
 * Joinio Module 1 & Module 2 domain types.
 *
 * Mirror the normalized PostgreSQL tables (migrations 0001..0005):
 *   users/profiles           -> auth.users + public.profiles
 *   hosts                    -> public.hosts
 *   memberships              -> public.host_memberships
 *   invitations              -> public.host_invitations
 *   audit                    -> public.host_audit_logs
 *   categories               -> public.categories
 *   events                   -> public.events
 *   eventTicketTypes         -> public.event_ticket_types
 *   classSeries              -> public.class_series
 *   classRecurrenceSlots     -> public.class_recurrence_slots
 *   classSessions            -> public.class_sessions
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
export type ClassSeriesStatus = 'active' | 'paused' | 'archived';
export type ClassSessionStatus = 'scheduled' | 'cancelled' | 'completed';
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
  /** Module 3/4 compatibility flag; always false in Module 2. */
  acceptsClassPass: boolean;
  creditsRequired: number | null;
  cancellationPolicySummary: string;
  status: ClassSeriesStatus;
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
  | 'activity.cancelled';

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

export interface Database {
  version: number;
  users: UserRecord[];
  profiles: Profile[];
  hosts: Host[];
  memberships: Membership[];
  invitations: Invitation[];
  audit: AuditEntry[];
  outbox: OutboxEmail[];
  resetTokens: ResetToken[];
  categories: Category[];
  events: EventRecord[];
  eventTicketTypes: EventTicketType[];
  classSeries: ClassSeries[];
  classRecurrenceSlots: ClassRecurrenceSlot[];
  classSessions: ClassSession[];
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

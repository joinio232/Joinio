/**
 * Joinio Module 1 domain types.
 *
 * These mirror the logical entities in the Module 1 brief (§5.2) and are shaped
 * so they can map 1:1 onto Supabase tables later:
 *   users/profiles  -> auth.users + public.profiles
 *   hosts           -> public.hosts (host account + public profile)
 *   memberships     -> public.host_memberships (user <-> host, role, status)
 *   invitations     -> public.host_invitations
 *   audit           -> public.host_audit_log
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
  | 'activity.scheduled'
  | 'activity.cancelled';

export const ACTIVITY_KINDS = ['class', 'event'] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

/** One scheduled occurrence of a class or event. */
export interface Activity {
  id: ID;
  hostId: ID;
  kind: ActivityKind;
  title: string;
  startsAt: ISODate;
  durationMinutes: number;
  /** null means no limit. */
  capacity: number | null;
  /** DEMO ONLY: booking isn't built yet, so this number is seeded. */
  spotsTaken: number;
  location: string;
  /** Instructor or leader, free text. */
  leader: string;
  status: 'scheduled' | 'cancelled';
  createdBy: ID;
  createdAt: ISODate;
}

export interface AuditEntry {
  id: ID;
  hostId: ID;
  actorId: ID;
  action: AuditAction;
  /** Who/what the action concerned, e.g. an email address or member name. */
  subject: string;
  /** Extra structured detail, e.g. a role key. */
  detail: string | null;
  createdAt: ISODate;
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
  activities: Activity[];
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
}

export type ActivityView = Omit<Activity, 'hostId' | 'createdBy'>;

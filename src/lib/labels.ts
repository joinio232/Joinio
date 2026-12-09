import type { HostAction } from './backend/permissions';
import type { ActivityFocus, HostRole, HostType, InvitableRole } from './backend/types';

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
  'schedule.manage': { label: 'Manage the schedule', detail: 'Add and cancel sessions.' },
  'payments.settings': { label: 'Manage Stripe payment settings', detail: 'Only one person per host can hold this.' },
};

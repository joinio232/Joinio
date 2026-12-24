import type { HostRole, ID, Membership } from './types';

/**
 * Action-specific permissions for host-scoped operations (brief §4.7). Every host-scoped call checks
 * one of these on the server, never "is this person a host?".
 *
 * CONFIRMED by the product owner (2026-12-09):
 * - Access is permission-driven. Roles only supply default permissions.
 * - The Owner can grant, revoke and change individual permissions for each team member.
 * - Stripe payment settings access ('payments.settings') is its own permission, and only one member
 *   of a host may hold it at a time. It is stored once per host (Host.paymentSettingsHolderId), so a
 *   second holder can't exist, and it is never part of the ordinary permission list.
 */
export const HOST_ACTIONS = [
  'workspace.view',
  'profile.edit',
  'settings.edit',
  'team.view',
  'team.invite',
  'team.manage',
  'team.permissions',
  'events.manage',
  'tickets.manage',
  'classes.manage',
  'schedule.manage',
  'bookings.view',
  'bookings.manage',
  'attendance.record',
  'passes.manage',
  'policies.manage',
  'restrictions.manage',
  'payments.manual_confirm',
  'refunds.manage',
  'discounts.manage',
  'reports.view',
  'finance.view',
  'payments.settings',
] as const;
export type HostAction = (typeof HOST_ACTIONS)[number];

/**
 * Permissions the Owner can switch on or off for an individual member.
 * Not in this list, so never grantable:
 * - 'workspace.view': comes with any active membership; taking it away is what suspending does.
 * - 'team.permissions' (change roles and permissions, choose the Stripe settings holder): kept with the
 *   Owner so the Owner's overall control of the host account is preserved.
 * - 'payments.settings': assigned to one member through the holder, never granted in bulk.
 */
export const GRANTABLE_PERMISSIONS = [
  'profile.edit',
  'settings.edit',
  'team.view',
  'team.invite',
  'team.manage',
  'events.manage',
  'tickets.manage',
  'classes.manage',
  'schedule.manage',
  'bookings.view',
  'bookings.manage',
  'attendance.record',
  'passes.manage',
  'policies.manage',
  'restrictions.manage',
  'payments.manual_confirm',
  'refunds.manage',
  'discounts.manage',
  'reports.view',
  'finance.view',
] as const;
export type GrantablePermission = (typeof GRANTABLE_PERMISSIONS)[number];

export function isGrantablePermission(value: unknown): value is GrantablePermission {
  return typeof value === 'string' && (GRANTABLE_PERMISSIONS as readonly string[]).includes(value);
}

/**
 * Starting permissions for each role.
 *
 * CONFIRMED: the Owner has full control.
 * PENDING PRODUCT-OWNER CONFIRMATION: the defaults for Admin, Manager and Staff. Until the product owner
 * sets them, they stay at the minimum (open the workspace and see the team). The Owner can give any
 * individual member more. Changing a role's defaults here reaches every member who hasn't been customised.
 */
export const ROLE_DEFAULT_PERMISSIONS: Record<HostRole, readonly GrantablePermission[]> = {
  owner: GRANTABLE_PERMISSIONS,
  admin: ['team.view'],
  manager: ['team.view'],
  staff: ['team.view'],
};

/** A member's individual differences from their role's defaults. Only the differences are stored. */
export interface PermissionOverrides {
  granted: GrantablePermission[];
  revoked: GrantablePermission[];
}

type MembershipAccess = Pick<Membership, 'id' | 'role' | 'status' | 'permissionOverrides'>;

/**
 * What a membership allows when its access is on, ignoring suspension. The Owner always has every
 * grantable permission plus 'team.permissions'; individual changes never apply to an Owner.
 */
export function configuredPermissions(membership: MembershipAccess, paymentSettingsHolderId: ID | null): HostAction[] {
  const allowed = new Set<HostAction>(['workspace.view', ...ROLE_DEFAULT_PERMISSIONS[membership.role]]);
  if (membership.role === 'owner') {
    allowed.add('team.permissions');
  } else {
    for (const p of membership.permissionOverrides?.granted ?? []) if (isGrantablePermission(p)) allowed.add(p);
    for (const p of membership.permissionOverrides?.revoked ?? []) if (isGrantablePermission(p)) allowed.delete(p);
  }
  if (paymentSettingsHolderId !== null && paymentSettingsHolderId === membership.id) allowed.add('payments.settings');
  return HOST_ACTIONS.filter((action) => allowed.has(action));
}

/** What a membership allows right now: nothing unless it's active. */
export function permissionsFor(membership: MembershipAccess | null | undefined, paymentSettingsHolderId: ID | null): HostAction[] {
  if (!membership || membership.status !== 'active') return [];
  return configuredPermissions(membership, paymentSettingsHolderId);
}

export function can(membership: MembershipAccess | null | undefined, paymentSettingsHolderId: ID | null, action: HostAction): boolean {
  return permissionsFor(membership, paymentSettingsHolderId).includes(action);
}

/** The grantable permissions a member ends up with, from their role's defaults and their individual changes. */
export function grantedPermissions(role: HostRole, overrides: PermissionOverrides | undefined): GrantablePermission[] {
  const allowed = new Set<GrantablePermission>(ROLE_DEFAULT_PERMISSIONS[role]);
  for (const p of overrides?.granted ?? []) allowed.add(p);
  for (const p of overrides?.revoked ?? []) allowed.delete(p);
  return GRANTABLE_PERMISSIONS.filter((p) => allowed.has(p));
}

/** The smallest set of individual changes that turns a role's defaults into the wanted permissions. */
export function overridesFor(role: HostRole, wanted: readonly GrantablePermission[]): PermissionOverrides {
  const defaults = new Set<GrantablePermission>(ROLE_DEFAULT_PERMISSIONS[role]);
  const want = new Set(wanted);
  return {
    granted: GRANTABLE_PERMISSIONS.filter((p) => want.has(p) && !defaults.has(p)),
    revoked: GRANTABLE_PERMISSIONS.filter((p) => !want.has(p) && defaults.has(p)),
  };
}

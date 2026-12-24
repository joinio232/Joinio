import { beforeEach, describe, expect, it } from 'vitest';
import { ApiError } from './errors';
import { MockBackend, memoryStore } from './mockBackend';
import { DEMO_PASSWORD } from './seed';

const NORTHSIDE = 'hst_northside';
const BRUNSWICK = 'hst_brunswick';

let now: Date;
let api: MockBackend;

function fresh() {
  now = new Date('2026-12-07T10:00:00.000Z');
  api = new MockBackend({ store: memoryStore(), latencyMs: [0, 0], now: () => now });
}

async function expectCode(promise: Promise<unknown>, code: ApiError['code']) {
  await expect(promise).rejects.toBeInstanceOf(ApiError);
  await promise.catch((e: ApiError) => expect(e.code).toBe(code));
}

const signInAs = (email: string) => api.signIn({ email, password: DEMO_PASSWORD });

beforeEach(fresh);

describe('authentication & single identity', () => {
  it('registers one identity that can sign out and back in', async () => {
    const user = await api.signUp({ fullName: 'Ada Brooks', email: 'Ada@Example.com', password: 'longenough' });
    expect(user.email).toBe('ada@example.com');
    await api.signOut();
    expect(api.currentUser()).toBeNull();
    const again = await api.signIn({ email: 'ada@example.com', password: 'longenough' });
    expect(again.id).toBe(user.id);
  });

  it('does not allow a second account with the same email', async () => {
    await expectCode(api.signUp({ fullName: 'Maya Again', email: 'maya@example.com', password: 'longenough' }), 'conflict');
  });

  it('uses the same identity for participant and host access', async () => {
    const user = await api.signUp({ fullName: 'Ada Brooks', email: 'ada@example.com', password: 'longenough' });
    const profile = await api.getMyProfile();
    const host = await api.createHost({ name: 'Ada Yoga', handle: 'ada-yoga', hostType: 'individual', activityFocus: 'classes' });
    const ws = await api.getWorkspace(host.handle);
    expect(profile.id).toBe(user.id);
    expect(ws.membership.role).toBe('owner');
    expect(api.currentUser()?.id).toBe(user.id);
  });

  it('rejects host-scoped calls when signed out', async () => {
    await expectCode(api.getWorkspace('northside-pilates'), 'unauthenticated');
    await expectCode(api.listMembers(NORTHSIDE), 'unauthenticated');
  });

  it('resets a password with a single-use token and never reveals unknown emails', async () => {
    await api.requestPasswordReset('nobody@example.com');
    const before = (await api.listOutbox()).length;
    await api.requestPasswordReset('tom@example.com');
    const email = (await api.listOutbox())[0];
    expect((await api.listOutbox()).length).toBe(before + 1);
    const token = new URL(`https://x${email.actionPath}`).searchParams.get('token')!;
    await api.resetPassword(token, 'brand-new-pass');
    await api.signOut();
    await api.signIn({ email: 'tom@example.com', password: 'brand-new-pass' });
    await expectCode(api.resetPassword(token, 'another-pass'), 'expired');
  });

  const latestResetToken = async () => new URL(`https://x${(await api.listOutbox())[0].actionPath}`).searchParams.get('token')!;

  it('voids every outstanding reset link once the password is reset', async () => {
    await api.requestPasswordReset('tom@example.com');
    const older = await latestResetToken();
    await api.requestPasswordReset('tom@example.com');
    const newer = await latestResetToken();
    await api.resetPassword(newer, 'brand-new-pass');
    await expectCode(api.resetPassword(older, 'attacker-pass'), 'expired');
    await api.signOut();
    await expect(api.signIn({ email: 'tom@example.com', password: 'brand-new-pass' })).resolves.toBeTruthy();
  });

  it('voids outstanding reset links when the password is changed in account settings', async () => {
    await api.requestPasswordReset('tom@example.com');
    const token = await latestResetToken();
    await signInAs('tom@example.com');
    await api.changePassword(DEMO_PASSWORD, 'changed-pass-1');
    await api.signOut();
    await expectCode(api.resetPassword(token, 'attacker-pass'), 'expired');
  });
});

describe('data integrity', () => {
  /** A store whose database writes can be made to fail, as a full localStorage would. */
  function flakyStore() {
    const base = memoryStore();
    const control = { failDbWrites: false };
    const store = {
      getItem: base.getItem,
      removeItem: base.removeItem,
      setItem(key: string, value: string) {
        if (control.failDbWrites && key === 'joinio.demo.db') throw new DOMException('Quota exceeded', 'QuotaExceededError');
        base.setItem(key, value);
      },
    };
    return { store, control };
  }

  it('does not show a change as saved when storage rejects the write', async () => {
    const { store, control } = flakyStore();
    api = new MockBackend({ store, latencyMs: [0, 0], now: () => now });
    await signInAs('maya@example.com');
    control.failDbWrites = true;
    await expectCode(api.updateHostProfile(NORTHSIDE, { name: 'Renamed While Full' }), 'unavailable');
    expect((await api.getPublicHost('northside-pilates')).name).toBe('Northside Pilates Studio');

    control.failDbWrites = false;
    await api.updateHostProfile(NORTHSIDE, { name: 'Renamed Later' });
    const reloaded = new MockBackend({ store, latencyMs: [0, 0], now: () => now });
    expect((await reloaded.getPublicHost('northside-pilates')).name).toBe('Renamed Later');
  });

  it('does not create half-saved records when storage rejects the write', async () => {
    const { store, control } = flakyStore();
    api = new MockBackend({ store, latencyMs: [0, 0], now: () => now });
    await signInAs('maya@example.com');
    control.failDbWrites = true;
    await expectCode(api.createInvitation(NORTHSIDE, { email: 'full@example.com', role: 'staff' }), 'unavailable');
    control.failDbWrites = false;
    const pending = (await api.listInvitations(NORTHSIDE)).filter((i) => i.email === 'full@example.com');
    expect(pending).toHaveLength(0);
    expect((await api.listOutbox()).some((e) => e.to === 'full@example.com')).toBe(false);
  });
});

describe('host creation & ownership', () => {
  it('makes the creator the initial Owner of a separate host identity', async () => {
    const user = await api.signUp({ fullName: 'Ada Brooks', email: 'ada@example.com', password: 'longenough' });
    const host = await api.createHost({ name: 'Ada Yoga', handle: 'ada-yoga', hostType: 'individual', activityFocus: 'both' });
    expect(host.id).not.toBe(user.id);
    const mine = await api.listMyHosts();
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ role: 'owner', status: 'active' });
    const publicView = await api.getPublicHost('ada-yoga');
    expect(publicView.name).toBe('Ada Yoga');
    expect(publicView).not.toHaveProperty('createdBy');
    expect(publicView).not.toHaveProperty('id');
  });

  it('rejects taken or reserved handles', async () => {
    await signInAs('priya@example.com');
    await expectCode(api.createHost({ name: 'Copy', handle: 'northside-pilates', hostType: 'studio', activityFocus: 'classes' }), 'validation');
    await expectCode(api.createHost({ name: 'Admin', handle: 'admin', hostType: 'studio', activityFocus: 'classes' }), 'validation');
  });

  it('supports membership of several hosts with a different role in each', async () => {
    await signInAs('maya@example.com');
    const mine = await api.listMyHosts();
    const roles = Object.fromEntries(mine.map((m) => [m.host.handle, m.role]));
    expect(roles).toEqual({ 'northside-pilates': 'owner', 'brunswick-run-club': 'manager' });
  });
});

describe('cross-host isolation', () => {
  it('blocks a user from another host by URL, id or payload', async () => {
    await signInAs('tom@example.com');
    await expectCode(api.getWorkspace('northside-pilates'), 'forbidden');
    await expectCode(api.listMembers(NORTHSIDE), 'forbidden');
    await expectCode(api.listInvitations(NORTHSIDE), 'forbidden');
    await expectCode(api.updateHostProfile(NORTHSIDE, { name: 'Hijacked' }), 'forbidden');
    await expectCode(api.createInvitation(NORTHSIDE, { email: 'x@example.com', role: 'staff' }), 'forbidden');
    await expectCode(api.listAudit(NORTHSIDE), 'forbidden');
  });

  it('cannot act on another host’s member by pairing it with a host you own', async () => {
    await signInAs('maya@example.com');
    // mem_c_ines belongs to Clay & Co.; Maya owns Northside.
    await expectCode(api.setMemberStatus(NORTHSIDE, 'mem_c_ines', 'suspended'), 'not_found');
    await expectCode(api.removeMember(NORTHSIDE, 'mem_c_ines'), 'not_found');
  });

  it('limits proposed roles to viewing until permissions are approved', async () => {
    await signInAs('maya@example.com'); // Manager at Brunswick
    const ws = await api.getWorkspace('brunswick-run-club');
    expect(ws.permissions).toEqual(['workspace.view', 'team.view']);
    await expect(api.listMembers(BRUNSWICK)).resolves.toBeTruthy();
    await expectCode(api.updateHostProfile(BRUNSWICK, { name: 'Renamed' }), 'forbidden');
    await expectCode(api.createInvitation(BRUNSWICK, { email: 'new@example.com', role: 'staff' }), 'forbidden');
  });

  it('accepts uploaded cover photos and rejects arbitrary external image URLs', async () => {
    await signInAs('maya@example.com'); // Owner at Northside
    const seeded = (await api.getWorkspace('northside-pilates')).host.coverUrl;
    // Saving the form with the existing cover untouched is fine.
    await expect(api.updateHostProfile(NORTHSIDE, { coverUrl: seeded })).resolves.toBeTruthy();
    await expectCode(api.updateHostProfile(NORTHSIDE, { coverUrl: 'https://tracker.example/pixel.jpg' }), 'validation');
    await api.updateHostProfile(NORTHSIDE, { coverUrl: 'data:image/jpeg;base64,AAAA' });
    expect((await api.getPublicHost('northside-pilates')).coverUrl).toBe('data:image/jpeg;base64,AAAA');
    await api.updateHostProfile(NORTHSIDE, { coverUrl: null });
    expect((await api.getPublicHost('northside-pilates')).coverUrl).toBeNull();
  });

  it('keeps a seeded logo when the profile is saved unchanged, but only accepts uploads as new logos', async () => {
    await signInAs('maya@example.com'); // Owner at Northside
    const seeded = (await api.getWorkspace('northside-pilates')).host.logoUrl;
    expect(seeded).toBe('/images/hosts/northside-logo.svg');
    await expect(api.updateHostProfile(NORTHSIDE, { name: 'Northside Pilates Studio', logoUrl: seeded })).resolves.toBeTruthy();
    await expectCode(api.updateHostProfile(NORTHSIDE, { logoUrl: '/images/hosts/brunswick-logo.svg' }), 'validation');
    await expectCode(api.updateHostProfile(NORTHSIDE, { logoUrl: 'https://tracker.example/logo.png' }), 'validation');
    await api.updateHostProfile(NORTHSIDE, { logoUrl: null });
    expect((await api.getPublicHost('northside-pilates')).logoUrl).toBeNull();
  });

  // Decision F-2 (2026-12-09): only Owners see teammates' sign-in emails; everyone else sees names and roles.
  it('shows teammates’ sign-in emails to Owners', async () => {
    await signInAs('maya@example.com'); // Owner at Northside
    const members = await api.listMembers(NORTHSIDE);
    expect(members.find((m) => m.fullName === 'Jordan Lee')?.email).toBe('jordan@example.com');
    expect(members.find((m) => m.fullName === 'Sam Whitfield')?.email).toBe('sam@example.com');
  });

  it('withholds teammates’ sign-in emails from non-Owners in the response itself, keeping names and roles', async () => {
    await signInAs('maya@example.com'); // Manager at Brunswick
    const managerView = await api.listMembers(BRUNSWICK);
    const tom = managerView.find((m) => m.fullName === 'Tom Reilly');
    expect(tom).toMatchObject({ role: 'owner', status: 'active', email: null });
    expect(managerView.find((m) => m.isYou)?.email).toBe('maya@example.com'); // your own row is still yours
    expect(JSON.stringify(managerView)).not.toContain('tom@example.com');

    await signInAs('jordan@example.com'); // Staff at Northside
    const staffView = await api.listMembers(NORTHSIDE);
    expect(staffView.map((m) => m.fullName).sort()).toEqual(['Jordan Lee', 'Maya Okafor', 'Sam Whitfield']);
    expect(staffView.filter((m) => !m.isYou).every((m) => m.email === null)).toBe(true);
    expect(JSON.stringify(staffView)).not.toMatch(/maya@example\.com|sam@example\.com/);
  });

  it('keeps inviting independent of email visibility', async () => {
    // Hidden emails don't give non-Owners invite rights…
    await signInAs('jordan@example.com'); // Staff at Northside
    await expectCode(api.createInvitation(NORTHSIDE, { email: 'someone@example.com', role: 'staff' }), 'forbidden');
    // …and the server still recognises existing members by email when an Owner invites.
    await signInAs('maya@example.com');
    await expectCode(api.createInvitation(NORTHSIDE, { email: 'jordan@example.com', role: 'staff' }), 'conflict');
    await expect(api.createInvitation(NORTHSIDE, { email: 'someone@example.com', role: 'staff' })).resolves.toMatchObject({ email: 'someone@example.com' });
  });

  it('only exposes public fields on the public host page', async () => {
    const view = await api.getPublicHost('northside-pilates');
    expect(Object.keys(view).sort()).toEqual(
      ['activityFocus', 'city', 'color', 'createdAt', 'description', 'handle', 'hostType', 'instagram', 'coverUrl', 'logoUrl', 'name', 'publicEmail', 'suburb', 'viewerCanManage', 'website'].sort(),
    );
  });
});

describe('invitations', () => {
  it('requires the invitee to authenticate and accept before membership is active', async () => {
    await expectCode(api.reviewInvitation('seed-a1d64c2b9f7e0358'), 'unauthenticated');
    await expectCode(api.acceptInvitation('seed-a1d64c2b9f7e0358'), 'unauthenticated');

    await signInAs('priya@example.com');
    const review = await api.reviewInvitation('seed-a1d64c2b9f7e0358');
    expect(review.kind).toBe('ok');
    // Reviewing alone grants nothing.
    await expectCode(api.getWorkspace('northside-pilates'), 'forbidden');

    await api.acceptInvitation('seed-a1d64c2b9f7e0358');
    const ws = await api.getWorkspace('northside-pilates');
    expect(ws.membership.role).toBe('staff');
  });

  it('cannot be accepted by a different signed-in account', async () => {
    await signInAs('tom@example.com');
    const review = await api.reviewInvitation('seed-a1d64c2b9f7e0358');
    expect(review).toEqual({ kind: 'email_mismatch', maskedEmail: 'p•••@example.com' });
    await expectCode(api.acceptInvitation('seed-a1d64c2b9f7e0358'), 'forbidden');
  });

  it('records inviter, role, status, expiry and acceptance time', async () => {
    await signInAs('maya@example.com');
    const created = await api.createInvitation(NORTHSIDE, { email: 'Lee@Example.com', role: 'manager' });
    expect(created).toMatchObject({ email: 'lee@example.com', role: 'manager', status: 'pending', invitedByName: 'Maya Okafor', respondedAt: null });
    expect(Date.parse(created.expiresAt) - Date.parse(created.createdAt)).toBe(7 * 86_400_000);
    await expectCode(api.createInvitation(NORTHSIDE, { email: 'lee@example.com', role: 'staff' }), 'conflict');
    await expectCode(api.createInvitation(NORTHSIDE, { email: 'jordan@example.com', role: 'staff' }), 'conflict');
  });

  it('lets an authorised inviter revoke a pending invitation, which then cannot be accepted', async () => {
    await signInAs('maya@example.com');
    await api.revokeInvitation(NORTHSIDE, 'inv_n_priya');
    await api.signOut();
    await signInAs('priya@example.com');
    await expectCode(api.acceptInvitation('seed-a1d64c2b9f7e0358'), 'conflict');
    await expectCode(api.getWorkspace('northside-pilates'), 'forbidden');
  });

  it('rejects expired invitations', async () => {
    now = new Date(now.getTime() + 6 * 86_400_000);
    await signInAs('priya@example.com');
    await expectCode(api.acceptInvitation('seed-a1d64c2b9f7e0358'), 'expired');
  });
});

describe('membership lifecycle', () => {
  it('suspending revokes host access without touching the account or other memberships', async () => {
    await signInAs('tom@example.com');
    await api.setMemberStatus(BRUNSWICK, 'mem_b_maya', 'suspended');
    await api.signOut();

    await signInAs('maya@example.com');
    await expectCode(api.getWorkspace('brunswick-run-club'), 'forbidden');
    await expectCode(api.listMembers(BRUNSWICK), 'forbidden');
    await expect(api.getWorkspace('northside-pilates')).resolves.toBeTruthy();
    const mine = await api.listMyHosts();
    expect(mine.find((m) => m.host.handle === 'brunswick-run-club')?.status).toBe('suspended');
  });

  it('removing ends access but keeps the user and history', async () => {
    await signInAs('maya@example.com');
    await api.removeMember(NORTHSIDE, 'mem_n_jordan');
    const audit = await api.listAudit(NORTHSIDE);
    expect(audit[0]).toMatchObject({ action: 'member.removed', subject: 'Jordan Lee' });
    await api.signOut();

    const jordan = await signInAs('jordan@example.com');
    expect(jordan.fullName).toBe('Jordan Lee');
    await expectCode(api.getWorkspace('northside-pilates'), 'forbidden');
    expect(await api.listMyHosts()).toHaveLength(0);
  });

  it('does not let a suspended member rejoin through a fresh invitation', async () => {
    await signInAs('maya@example.com');
    await expectCode(api.createInvitation(NORTHSIDE, { email: 'sam@example.com', role: 'staff' }), 'conflict');
  });

  it('protects Owners and stops people changing their own access', async () => {
    await signInAs('maya@example.com');
    await expectCode(api.setMemberStatus(NORTHSIDE, 'mem_n_maya', 'suspended'), 'forbidden');
    await api.signOut();
    await signInAs('tom@example.com');
    await expectCode(api.removeMember(BRUNSWICK, 'mem_b_tom'), 'forbidden');
  });

  it('non-owners cannot manage team members', async () => {
    await signInAs('jordan@example.com');
    await expectCode(api.setMemberStatus(NORTHSIDE, 'mem_n_sam', 'active'), 'forbidden');
    await expectCode(api.changeMemberRole(NORTHSIDE, 'mem_n_sam', 'manager'), 'forbidden');
  });
});

// Product-owner decisions (2026-12-09): access is permission-driven. Roles give default permissions, the Owner can
// grant or revoke individual permissions per member, and Stripe payment settings access is held by one member at a time.
const ALL_OWNER_PERMISSIONS = [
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
];

describe('permissions', () => {
  it('starts every role from its defaults: the Owner gets everything, other roles can view', async () => {
    await signInAs('maya@example.com'); // Owner at Northside
    expect((await api.getWorkspace('northside-pilates')).permissions).toEqual(ALL_OWNER_PERMISSIONS);
    expect((await api.getWorkspace('brunswick-run-club')).permissions).toEqual(['workspace.view', 'team.view']); // Manager
    await signInAs('jordan@example.com'); // Staff
    expect((await api.getWorkspace('northside-pilates')).permissions).toEqual(['workspace.view', 'team.view']);
  });

  it('lets the Owner grant a Staff member one extra permission, enforced by the server, and revoke it again', async () => {
    await signInAs('jordan@example.com');
    await expectCode(api.updateHostProfile(NORTHSIDE, { description: 'Jordan was here' }), 'forbidden');

    await signInAs('maya@example.com');
    await api.setMemberPermissions(NORTHSIDE, 'mem_n_jordan', ['team.view', 'profile.edit']);
    await signInAs('jordan@example.com');
    expect((await api.getWorkspace('northside-pilates')).permissions).toEqual(['workspace.view', 'profile.edit', 'team.view']);
    await expect(api.updateHostProfile(NORTHSIDE, { description: 'Updated by Jordan' })).resolves.toBeTruthy();
    expect((await api.getPublicHost('northside-pilates')).viewerCanManage).toBe(true);
    // Only what was granted: settings, invitations and payments stay closed.
    await expectCode(api.updateHostSettings(NORTHSIDE, { color: 'moss' }), 'forbidden');
    await expectCode(api.createInvitation(NORTHSIDE, { email: 'x@example.com', role: 'staff' }), 'forbidden');

    await signInAs('maya@example.com');
    await api.setMemberPermissions(NORTHSIDE, 'mem_n_jordan', ['team.view']);
    await signInAs('jordan@example.com');
    await expectCode(api.updateHostProfile(NORTHSIDE, { description: 'Again' }), 'forbidden');
    expect((await api.getWorkspace('northside-pilates')).permissions).toEqual(['workspace.view', 'team.view']);
  });

  it('can take a default away from one member without affecting others in the same role', async () => {
    await signInAs('priya@example.com');
    await api.acceptInvitation('seed-a1d64c2b9f7e0358'); // joins Northside as Staff, like Jordan
    await signInAs('maya@example.com');
    await api.setMemberPermissions(NORTHSIDE, 'mem_n_jordan', []);
    await signInAs('jordan@example.com');
    await expectCode(api.listMembers(NORTHSIDE), 'forbidden');
    await expect(api.getWorkspace('northside-pilates')).resolves.toMatchObject({ permissions: ['workspace.view'] });
    await signInAs('priya@example.com');
    await expect(api.listMembers(NORTHSIDE)).resolves.toHaveLength(4);
  });

  it('gives a helper limited operational access without admin or payment access', async () => {
    await signInAs('tom@example.com'); // Owner of Brunswick Run Club (events)
    await api.setMemberPermissions(BRUNSWICK, 'mem_b_maya', ['team.view', 'team.invite']);
    await signInAs('maya@example.com');
    const ws = await api.getWorkspace('brunswick-run-club');
    expect(ws.permissions).toEqual(['workspace.view', 'team.view', 'team.invite']);
    await expect(api.createInvitation(BRUNSWICK, { email: 'volunteer@example.com', role: 'staff' })).resolves.toBeTruthy();
    await expectCode(api.updateHostSettings(BRUNSWICK, { color: 'moss' }), 'forbidden');
    await expectCode(api.setMemberStatus(BRUNSWICK, 'mem_b_tom', 'suspended'), 'forbidden');
    await expectCode(api.setPaymentSettingsHolder(BRUNSWICK, 'mem_b_maya'), 'forbidden');
  });

  it('keeps changing roles and permissions with the Owner, even for members trusted to manage the team', async () => {
    await signInAs('maya@example.com');
    await api.setMemberPermissions(NORTHSIDE, 'mem_n_jordan', ['team.view', 'team.manage']);
    await signInAs('jordan@example.com');
    // Team management is delegated…
    await api.setMemberStatus(NORTHSIDE, 'mem_n_sam', 'active');
    await expect(api.listAudit(NORTHSIDE)).resolves.toBeTruthy();
    // …but not permission management, role changes, the Owner, or their own access.
    await expectCode(api.setMemberPermissions(NORTHSIDE, 'mem_n_sam', ['team.view', 'profile.edit']), 'forbidden');
    await expectCode(api.setMemberPermissions(NORTHSIDE, 'mem_n_jordan', ['team.view', 'settings.edit']), 'forbidden');
    await expectCode(api.changeMemberRole(NORTHSIDE, 'mem_n_sam', 'admin'), 'forbidden');
    await expectCode(api.setMemberStatus(NORTHSIDE, 'mem_n_maya', 'suspended'), 'forbidden');
    await expectCode(api.setMemberStatus(NORTHSIDE, 'mem_n_jordan', 'suspended'), 'forbidden');
  });

  it('never grants Owner-only or unknown permissions, and never edits the Owner', async () => {
    await signInAs('maya@example.com');
    for (const bad of [['team.permissions'], ['payments.settings'], ['workspace.view'], ['owner'], ['team.view', 'root']]) {
      await expectCode(api.setMemberPermissions(NORTHSIDE, 'mem_n_jordan', bad as never), 'validation');
    }
    expect((await api.listMembers(NORTHSIDE)).find((m) => m.membershipId === 'mem_n_jordan')?.permissions).toEqual(['workspace.view', 'team.view']);
    await expectCode(api.setMemberPermissions(NORTHSIDE, 'mem_n_maya', ['team.view']), 'forbidden');

    await signInAs('tom@example.com');
    await expectCode(api.setMemberPermissions(NORTHSIDE, 'mem_n_jordan', ['profile.edit']), 'forbidden'); // not his host
    await expectCode(api.setMemberPermissions(BRUNSWICK, 'mem_n_jordan', ['profile.edit']), 'not_found'); // another host's member
  });

  it('keeps individual permissions through a role change and a suspension', async () => {
    await signInAs('maya@example.com');
    await api.setMemberPermissions(NORTHSIDE, 'mem_n_jordan', ['team.view', 'profile.edit']);
    await api.changeMemberRole(NORTHSIDE, 'mem_n_jordan', 'manager');
    await api.setMemberStatus(NORTHSIDE, 'mem_n_jordan', 'suspended');
    await signInAs('jordan@example.com');
    await expectCode(api.updateHostProfile(NORTHSIDE, { description: 'While suspended' }), 'forbidden');

    await signInAs('maya@example.com');
    await api.setMemberStatus(NORTHSIDE, 'mem_n_jordan', 'active');
    await signInAs('jordan@example.com');
    const ws = await api.getWorkspace('northside-pilates');
    expect(ws.membership.role).toBe('manager');
    expect(ws.permissions).toEqual(['workspace.view', 'profile.edit', 'team.view']);
  });

  it('shows each member’s permissions to the Owner only', async () => {
    await signInAs('maya@example.com');
    await api.setMemberPermissions(NORTHSIDE, 'mem_n_jordan', ['team.view', 'profile.edit']);
    const asOwner = await api.listMembers(NORTHSIDE);
    expect(asOwner.find((m) => m.membershipId === 'mem_n_jordan')?.permissions).toEqual(['workspace.view', 'profile.edit', 'team.view']);
    // A suspended member shows what they'd get back on reactivation.
    expect(asOwner.find((m) => m.membershipId === 'mem_n_sam')?.permissions).toEqual(['workspace.view', 'team.view']);

    await signInAs('jordan@example.com');
    const asStaff = await api.listMembers(NORTHSIDE);
    expect(asStaff.filter((m) => !m.isYou).every((m) => m.permissions === null)).toBe(true);
    expect(asStaff.find((m) => m.isYou)?.permissions).toEqual(['workspace.view', 'profile.edit', 'team.view']);
  });

  it('records permission changes in the access history', async () => {
    await signInAs('maya@example.com');
    await api.setMemberPermissions(NORTHSIDE, 'mem_n_jordan', ['profile.edit', 'team.invite']);
    const [entry] = await api.listAudit(NORTHSIDE);
    expect(entry).toMatchObject({ action: 'member.permissions_changed', subject: 'Jordan Lee', detail: '+profile.edit +team.invite -team.view' });
    // Saving the same permissions again changes nothing and logs nothing.
    await api.setMemberPermissions(NORTHSIDE, 'mem_n_jordan', ['team.invite', 'profile.edit']);
    expect((await api.listAudit(NORTHSIDE))[0].id).toBe(entry.id);
  });
});

describe('Stripe payment settings access', () => {
  const holders = async (hostId: string) =>
    (await api.listMembers(hostId)).filter((m) => m.permissions?.includes('payments.settings')).map((m) => m.fullName);

  it('is held by exactly one member and moves whole when the Owner reassigns it', async () => {
    await signInAs('maya@example.com');
    expect(await holders(NORTHSIDE)).toEqual(['Maya Okafor']);
    await api.setPaymentSettingsHolder(NORTHSIDE, 'mem_n_jordan');
    expect(await holders(NORTHSIDE)).toEqual(['Jordan Lee']);
    expect((await api.getWorkspace('northside-pilates')).permissions).not.toContain('payments.settings');

    await signInAs('jordan@example.com');
    expect((await api.getWorkspace('northside-pilates')).permissions).toEqual(['workspace.view', 'team.view', 'payments.settings']);
    // Holding Stripe access grants nothing else.
    await expectCode(api.updateHostSettings(NORTHSIDE, { color: 'moss' }), 'forbidden');

    await signInAs('maya@example.com');
    await api.setPaymentSettingsHolder(NORTHSIDE, 'mem_n_maya');
    expect(await holders(NORTHSIDE)).toEqual(['Maya Okafor']);
    expect((await api.listAudit(NORTHSIDE)).slice(0, 2).map((a) => [a.action, a.subject, a.detail])).toEqual([
      ['payments.holder_changed', 'Maya Okafor', 'Jordan Lee'],
      ['payments.holder_changed', 'Jordan Lee', 'Maya Okafor'],
    ]);
  });

  it('cannot be handed out as an ordinary permission, or by anyone but the Owner', async () => {
    await signInAs('maya@example.com');
    await expectCode(api.setMemberPermissions(NORTHSIDE, 'mem_n_jordan', ['team.view', 'payments.settings'] as never), 'validation');
    await api.setMemberPermissions(NORTHSIDE, 'mem_n_jordan', ['profile.edit', 'settings.edit', 'team.view', 'team.invite', 'team.manage']);
    await signInAs('jordan@example.com');
    await expectCode(api.setPaymentSettingsHolder(NORTHSIDE, 'mem_n_jordan'), 'forbidden');

    await signInAs('tom@example.com');
    await expectCode(api.setPaymentSettingsHolder(NORTHSIDE, 'mem_n_jordan'), 'forbidden');
    await expectCode(api.setPaymentSettingsHolder(BRUNSWICK, 'mem_n_jordan'), 'not_found');
    expect(await holders(BRUNSWICK)).toEqual(['Tom Reilly']);
  });

  it('only goes to an active member, stops working during a suspension, and returns to the Owner when its holder leaves', async () => {
    await signInAs('maya@example.com');
    await expectCode(api.setPaymentSettingsHolder(NORTHSIDE, 'mem_n_sam'), 'conflict'); // suspended

    await api.setPaymentSettingsHolder(NORTHSIDE, 'mem_n_jordan');
    await api.setMemberStatus(NORTHSIDE, 'mem_n_jordan', 'suspended');
    await signInAs('jordan@example.com');
    await expectCode(api.getWorkspace('northside-pilates'), 'forbidden');

    await signInAs('maya@example.com');
    expect(await holders(NORTHSIDE)).toEqual(['Jordan Lee']); // still reserved for them; the Owner can move it
    await api.removeMember(NORTHSIDE, 'mem_n_jordan');
    expect(await holders(NORTHSIDE)).toEqual(['Maya Okafor']);
    await expectCode(api.setPaymentSettingsHolder(NORTHSIDE, 'mem_n_jordan'), 'not_found');
  });
});

describe('single-owner workflow', () => {
  it('lets one person set up and run a host with nobody else on the team', async () => {
    await api.signUp({ fullName: 'Ada Brooks', email: 'ada@example.com', password: 'longenough' });
    const host = await api.createHost({ name: 'Ada Yoga', handle: 'ada-yoga', hostType: 'individual', activityFocus: 'classes' });
    expect((await api.getWorkspace('ada-yoga')).permissions).toEqual(ALL_OWNER_PERMISSIONS);
    await api.updateHostProfile(host.id, { description: 'Small-group yoga in Fitzroy.', city: 'Melbourne' });
    await api.updateHostSettings(host.id, { color: 'moss' });
    const team = await api.listMembers(host.id);
    expect(team).toHaveLength(1);
    expect(team[0]).toMatchObject({ isYou: true, role: 'owner' });
    expect(team[0].permissions).toContain('payments.settings');
    expect(await api.listInvitations(host.id)).toEqual([]);
  });
});

describe('schedule', () => {
  const tomorrow = () => {
    const d = new Date(now.getTime() + 86_400_000);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };
  const base = { kind: 'class' as const, title: 'Beginners Reformer', time: '18:00', durationMinutes: 50, capacity: 8, location: 'Studio 1', leader: 'Maya Okafor' };

  it('publishes upcoming sessions without internal fields', async () => {
    const schedule = await api.listPublicSchedule('northside-pilates');
    expect(schedule.length).toBeGreaterThan(5);
    for (const a of schedule) {
      expect(Date.parse(a.startsAt) + a.durationMinutes * 60_000).toBeGreaterThan(now.getTime());
      expect(a).not.toHaveProperty('hostId');
      expect(a).not.toHaveProperty('createdBy');
    }
  });

  it('lets team members view the schedule but only Owners change it', async () => {
    await signInAs('maya@example.com'); // Manager at Brunswick
    const schedule = await api.listSchedule(BRUNSWICK);
    expect(schedule.length).toBeGreaterThan(0);
    await expectCode(api.scheduleActivity(BRUNSWICK, { ...base, kind: 'event', date: tomorrow() }), 'forbidden');
    await expectCode(api.cancelActivity(BRUNSWICK, schedule[0].id), 'forbidden');
  });

  it('validates input, respects the host focus and stays within the host', async () => {
    await signInAs('maya@example.com'); // Owner at Northside (classes only)
    await expectCode(api.scheduleActivity(NORTHSIDE, { ...base, date: '2020-01-01' }), 'validation');
    await expectCode(api.scheduleActivity(NORTHSIDE, { ...base, kind: 'event', date: tomorrow() }), 'validation');
    await expectCode(api.scheduleActivity(NORTHSIDE, { ...base, capacity: 0, date: tomorrow() }), 'validation');

    const created = await api.scheduleActivity(NORTHSIDE, { ...base, date: tomorrow() });
    expect((await api.listPublicSchedule('northside-pilates')).some((a) => a.id === created.id)).toBe(true);
    await api.cancelActivity(NORTHSIDE, created.id);
    expect((await api.listSchedule(NORTHSIDE)).find((a) => a.id === created.id)?.status).toBe('cancelled');

    const brunswickSession = (await api.listPublicSchedule('brunswick-run-club'))[0];
    await expectCode(api.cancelActivity(NORTHSIDE, brunswickSession.id), 'not_found');
    await expectCode(api.listSchedule(BRUNSWICK.replace('brunswick', 'clay')), 'forbidden');
  });
});

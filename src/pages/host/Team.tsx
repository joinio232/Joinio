import { useMutation, useQuery } from '@tanstack/react-query';
import { Info, MoreHorizontal, UserPlus } from 'lucide-react';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { ErrorState, NoPermissionPanel } from '../../components/StateViews';
import { UserAvatar } from '../../components/ui/Avatar';
import { Badge, InvitationBadge, MembershipBadge, RoleBadge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardHeader } from '../../components/ui/Card';
import { Dialog } from '../../components/ui/Dialog';
import { FormError, TextField } from '../../components/ui/Field';
import { RadioCard } from '../../components/ui/RadioCard';
import { Select } from '../../components/ui/Select';
import { Skeleton } from '../../components/ui/Spinner';
import { useToast } from '../../components/ui/Toast';
import { usePopover } from '../../components/ui/usePopover';
import {
  api,
  ApiError,
  errorMessage,
  GRANTABLE_PERMISSIONS,
  INVITABLE_ROLES,
  ROLE_DEFAULT_PERMISSIONS,
  type AuditView,
  type GrantablePermission,
  type HostAction,
  type InvitableRole,
  type InvitationView,
  type TeamMember,
} from '../../lib/backend';
import { INVITATION_TTL_DAYS } from '../../lib/backend/mockBackend';
import { cx } from '../../lib/cx';
import { FEATURES } from '../../lib/features';
import { expiryLabel, formatDate, listWords, relativeTime } from '../../lib/format';
import { INVITABLE_ROLE_DETAILS, PERMISSION_LABELS, permissionPhrase, ROLE_LABELS } from '../../lib/labels';
import { useRefreshAll, useWorkspace } from '../../lib/queries';

type MemberDialog = { kind: 'permissions' | 'role' | 'suspend' | 'reactivate' | 'remove'; member: TeamMember } | null;

// ─── Permissions helpers ─────────────────────────────────────────────────────

/** Scheduling is hidden until Module 2 (decision E-1), so its permission isn't offered either. */
const OFFERED_PERMISSIONS = GRANTABLE_PERMISSIONS.filter((p) => p !== 'schedule.manage' || FEATURES.schedule);
/** The team page is built around the member list, so these come with seeing the team. */
const NEEDS_TEAM_VIEW: readonly GrantablePermission[] = ['team.invite', 'team.manage'];

function grantableOf(permissions: readonly HostAction[] | null): GrantablePermission[] {
  return GRANTABLE_PERMISSIONS.filter((p) => permissions?.includes(p));
}

function sameSet<T>(a: readonly T[], b: readonly T[]) {
  return a.length === b.length && a.every((x) => b.includes(x));
}

/** True when the Owner has changed this member's permissions from their role's defaults. */
function isCustomised(member: TeamMember) {
  return member.role !== 'owner' && member.permissions !== null && !sameSet(grantableOf(member.permissions), ROLE_DEFAULT_PERMISSIONS[member.role]);
}


/** Turns an audit detail like "+profile.edit -team.view" into words. */
function permissionChanges(detail: string | null): string {
  if (!detail) return '';
  const name = (p: string) => (p in PERMISSION_LABELS ? permissionPhrase(p as HostAction) : p);
  const parts = detail.split(' ');
  const added = parts.filter((x) => x.startsWith('+')).map((x) => name(x.slice(1)));
  const removed = parts.filter((x) => x.startsWith('-')).map((x) => name(x.slice(1)));
  const bits = [added.length ? `can now ${listWords(added)}` : '', removed.length ? `can no longer ${listWords(removed)}` : ''].filter(Boolean);
  return bits.length ? `: ${bits.join('; ')}` : '';
}

// ─── Member row actions ──────────────────────────────────────────────────────

function MemberMenu({
  member,
  canChangeAccess,
  canManage,
  onPick,
}: {
  member: TeamMember;
  canChangeAccess: boolean;
  canManage: boolean;
  onPick: (kind: NonNullable<MemberDialog>['kind']) => void;
}) {
  const pop = usePopover();
  const id = useId();
  const item = 'flex w-full items-center rounded-lg px-3 py-2 text-left text-sm hover:bg-paper';
  const pick = (kind: NonNullable<MemberDialog>['kind']) => {
    // Park focus on the menu button before the menu closes, so the dialog hands focus back to it.
    pop.triggerRef.current?.focus();
    pop.close();
    onPick(kind);
  };
  return (
    <div ref={pop.rootRef} className="relative">
      <button
        ref={pop.triggerRef}
        type="button"
        onClick={pop.toggle}
        aria-expanded={pop.open}
        aria-controls={id}
        className="grid size-9 place-items-center rounded-full text-ink-2 transition-colors hover:bg-ink/[0.06] hover:text-ink"
      >
        <MoreHorizontal className="size-5" aria-hidden="true" />
        <span className="sr-only">Manage {member.fullName}</span>
      </button>
      {pop.open && (
        <div id={id} className="absolute top-full right-0 z-30 mt-1 w-52 origin-top-right animate-pop rounded-xl border border-line bg-surface p-1.5 shadow-pop">
          {canChangeAccess && (
            <>
              <button type="button" className={item} onClick={() => pick('permissions')}>
                Permissions
              </button>
              <button type="button" className={item} onClick={() => pick('role')}>
                Change role
              </button>
            </>
          )}
          {canManage && (
            <>
              {member.status === 'active' ? (
                <button type="button" className={item} onClick={() => pick('suspend')}>
                  Suspend access
                </button>
              ) : (
                <button type="button" className={item} onClick={() => pick('reactivate')}>
                  Reactivate access
                </button>
              )}
              <button type="button" className={cx(item, 'text-danger')} onClick={() => pick('remove')}>
                Remove from team
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function RolePicker({ value, onChange, name }: { value: InvitableRole | null; onChange: (r: InvitableRole) => void; name: string }) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium">Role</legend>
      <div className="flex flex-col gap-2">
        {INVITABLE_ROLES.map((role) => (
          <RadioCard key={role} compact name={name} value={role} checked={value === role} onChange={onChange} title={ROLE_LABELS[role]} description={INVITABLE_ROLE_DETAILS[role]} />
        ))}
      </div>
    </fieldset>
  );
}

function PermissionsDialog({ hostId, member, paymentHolderNote, onClose }: { hostId: string; member: TeamMember; paymentHolderNote: string | null; onClose: () => void }) {
  const toast = useToast();
  const refreshAll = useRefreshAll();
  const baseId = useId();
  const initial = grantableOf(member.permissions);
  const [selected, setSelected] = useState<GrantablePermission[]>(initial);
  const defaults = ROLE_DEFAULT_PERMISSIONS[member.role];
  const roleLabel = ROLE_LABELS[member.role];
  const firstName = member.fullName.split(' ')[0];

  const toggle = (permission: GrantablePermission, on: boolean) =>
    setSelected((current) => {
      let next = on ? [...current, permission] : current.filter((p) => p !== permission);
      if (on && NEEDS_TEAM_VIEW.includes(permission)) next = [...next, 'team.view'];
      if (!on && permission === 'team.view') next = next.filter((p) => !NEEDS_TEAM_VIEW.includes(p));
      return GRANTABLE_PERMISSIONS.filter((p) => next.includes(p));
    });

  const save = useMutation({
    mutationFn: () => api.setMemberPermissions(hostId, member.membershipId, selected),
    onSuccess: () => {
      toast.success(`${member.fullName}’s permissions are updated.`);
      refreshAll();
      onClose();
    },
  });

  const close = () => {
    save.reset();
    onClose();
  };

  return (
    <Dialog
      open
      onClose={close}
      title={`${member.fullName}’s permissions`}
      description={`Each ${roleLabel} starts with the permissions marked “${roleLabel} default”. Changes apply as soon as you save.`}
      footer={
        <>
          <Button variant="ghost" className="mr-auto" onClick={() => setSelected([...defaults])} disabled={sameSet(selected, defaults) || save.isPending}>
            Reset to {roleLabel} defaults
          </Button>
          <Button variant="ghost" onClick={close} disabled={save.isPending}>
            Cancel
          </Button>
          <Button loading={save.isPending} disabled={sameSet(selected, initial)} onClick={() => save.mutate()}>
            Save permissions
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {save.isError && <FormError message={errorMessage(save.error)} />}
        {member.status === 'suspended' && (
          <p className="rounded-xl bg-warn-soft px-3.5 py-3 text-[13px] text-warn">
            {firstName}’s access is suspended, so none of these apply until you reactivate them.
          </p>
        )}
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-ink">What {firstName} can do</legend>
          <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line-strong">
            {OFFERED_PERMISSIONS.map((permission) => {
              const id = `${baseId}-${permission}`;
              return (
                <li key={permission}>
                  <label htmlFor={id} className="flex cursor-pointer items-start gap-3 px-4 py-3.5 transition-colors hover:bg-paper/60">
                    <input
                      id={id}
                      type="checkbox"
                      checked={selected.includes(permission)}
                      onChange={(e) => toggle(permission, e.target.checked)}
                      className="mt-0.5 size-[18px] shrink-0 accent-ink"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-baseline gap-x-2 font-medium text-ink">
                        {PERMISSION_LABELS[permission].label}
                        {defaults.includes(permission) && <span className="text-xs font-normal text-ink-3">{roleLabel} default</span>}
                      </span>
                      <span className="block text-[13px] leading-snug text-ink-3">
                        {PERMISSION_LABELS[permission].detail}
                        {NEEDS_TEAM_VIEW.includes(permission) && ' Includes seeing the team.'}
                      </span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </fieldset>
        <p className="flex gap-2 rounded-xl bg-paper px-3.5 py-3 text-[13px] text-ink-2">
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>
            Stripe payment settings are assigned on their own, because only one person can hold them.{paymentHolderNote && ` ${paymentHolderNote}`}
          </span>
        </p>
      </div>
    </Dialog>
  );
}

function MemberDialogs({
  hostId,
  hostName,
  dialog,
  paymentHolderNote,
  onClose,
}: {
  hostId: string;
  hostName: string;
  dialog: MemberDialog;
  paymentHolderNote: string | null;
  onClose: () => void;
}) {
  if (dialog?.kind === 'permissions') return <PermissionsDialog hostId={hostId} member={dialog.member} paymentHolderNote={paymentHolderNote} onClose={onClose} />;
  return <AccessDialog hostId={hostId} hostName={hostName} dialog={dialog} onClose={onClose} />;
}

function AccessDialog({ hostId, hostName, dialog, onClose }: { hostId: string; hostName: string; dialog: MemberDialog; onClose: () => void }) {
  const toast = useToast();
  const refreshAll = useRefreshAll();
  const [role, setRole] = useState<InvitableRole | null>(null);
  const member = dialog?.member;

  const action = useMutation({
    mutationFn: async () => {
      if (!dialog) return;
      const { kind, member: m } = dialog;
      if (kind === 'role') await api.changeMemberRole(hostId, m.membershipId, role ?? 'staff');
      if (kind === 'suspend') await api.setMemberStatus(hostId, m.membershipId, 'suspended');
      if (kind === 'reactivate') await api.setMemberStatus(hostId, m.membershipId, 'active');
      if (kind === 'remove') await api.removeMember(hostId, m.membershipId);
    },
    onSuccess: () => {
      const name = dialog?.member.fullName ?? 'Member';
      const messages = {
        permissions: `${name}’s permissions are updated.`,
        role: `${name} is now ${ROLE_LABELS[role ?? 'staff']}.`,
        suspend: `${name}’s access is suspended.`,
        reactivate: `${name}’s access is back on.`,
        remove: `${name} was removed from the team.`,
      };
      if (dialog) toast.success(messages[dialog.kind]);
      refreshAll();
      onClose();
    },
  });

  const close = () => {
    action.reset();
    onClose();
  };

  if (!dialog || !member) return null;

  const copy: Record<NonNullable<MemberDialog>['kind'], { title: string; body: ReactNode; confirm: string; danger?: boolean }> = {
    permissions: { title: '', body: null, confirm: '' },
    role: { title: `Change ${member.fullName}’s role`, body: null, confirm: 'Save role' },
    suspend: {
      title: `Suspend ${member.fullName}?`,
      body: (
        <p>
          They’ll lose access to {hostName} straight away. Their personal Joinio account and any other hosts they belong to aren’t affected. You
          can reactivate them at any time.
        </p>
      ),
      confirm: 'Suspend access',
      danger: true,
    },
    reactivate: {
      title: `Reactivate ${member.fullName}?`,
      body: <p>They’ll get their {ROLE_LABELS[member.role]} access to {hostName} back immediately, with the permissions they had before.</p>,
      confirm: 'Reactivate access',
    },
    remove: {
      title: `Remove ${member.fullName}?`,
      body: (
        <p>
          They’ll lose access to {hostName} straight away. Their personal account stays, and records of what they did here are kept. To bring
          them back later, send a new invitation.
        </p>
      ),
      confirm: 'Remove from team',
      danger: true,
    },
  };
  const c = copy[dialog.kind];

  return (
    <Dialog
      open
      onClose={close}
      title={c.title}
      footer={
        <>
          <Button variant="ghost" onClick={close} disabled={action.isPending}>
            Cancel
          </Button>
          <Button
            variant={c.danger ? 'danger' : 'primary'}
            loading={action.isPending}
            disabled={dialog.kind === 'role' && (!role || role === member.role)}
            onClick={() => action.mutate()}
          >
            {c.confirm}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 text-[15px] text-ink-2">
        {action.isError && <FormError message={errorMessage(action.error)} />}
        {dialog.kind === 'role' ? (
          <>
            <RolePicker name="member-role" value={role ?? (member.role === 'owner' ? null : member.role)} onChange={setRole} />
            <p className="text-[13px] text-ink-3">The role sets their default permissions. Anything you’ve changed for them individually stays as it is.</p>
          </>
        ) : (
          c.body
        )}
      </div>
    </Dialog>
  );
}

// ─── Invite dialog ───────────────────────────────────────────────────────────

function InviteDialog({ hostId, hostName, open, onClose }: { hostId: string; hostName: string; open: boolean; onClose: () => void }) {
  const toast = useToast();
  const refreshAll = useRefreshAll();
  const formId = useId();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<InvitableRole | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const reset = () => {
    setEmail('');
    setRole(null);
    setFieldErrors({});
    invite.reset();
  };

  const invite = useMutation({
    mutationFn: () => api.createInvitation(hostId, { email, role: role! }),
    onSuccess: (inv) => {
      toast.success(`Invitation sent to ${inv.email}.`);
      refreshAll();
      reset();
      onClose();
    },
    onError: (err) => {
      if (err instanceof ApiError) setFieldErrors(err.fieldErrors);
    },
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!email.trim()) errs.email = 'Enter an email address.';
    if (!role) errs.role = 'Choose a role.';
    setFieldErrors(errs);
    if (Object.keys(errs).length === 0) invite.mutate();
  };

  const close = () => {
    reset();
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      title={`Invite someone to ${hostName}`}
      description="We’ll email them a link. They only get access after they sign in or create an account with that email address and accept."
      footer={
        <>
          <Button variant="ghost" onClick={close} disabled={invite.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={invite.isPending}>
            Send invitation
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        <FormError message={invite.isError && Object.keys(fieldErrors).length === 0 ? errorMessage(invite.error) : null} />
        <TextField
          label="Email address"
          type="email"
          autoComplete="off"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            if (fieldErrors.email) setFieldErrors(({ email: _, ...rest }) => rest);
          }}
          error={fieldErrors.email}
          autoFocus
        />
        <div>
          <RolePicker name="invite-role" value={role} onChange={setRole} />
          {fieldErrors.role && <p className="mt-2 text-[13px] text-danger">{fieldErrors.role}</p>}
        </div>
        <p className="flex gap-2 rounded-xl bg-paper px-3.5 py-3 text-[13px] text-ink-2">
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>
            Invitations expire after {INVITATION_TTL_DAYS} days. Each role starts with its default permissions, and the Owner can change them for each
            person once they’ve joined.
          </span>
        </p>
      </form>
    </Dialog>
  );
}

// ─── Stripe payment settings ─────────────────────────────────────────────────

/** Owner only. One member holds Stripe payment settings access at a time (product-owner decision, 2026-12-09). */
function PaymentSettingsCard({ hostId, hostName, members }: { hostId: string; hostName: string; members: TeamMember[] }) {
  const toast = useToast();
  const refreshAll = useRefreshAll();
  const selectId = useId();
  const [choice, setChoice] = useState('');
  const [confirming, setConfirming] = useState(false);
  const holder = members.find((m) => m.permissions?.includes('payments.settings')) ?? null;
  const candidates = members.filter((m) => m.status === 'active' && m.membershipId !== holder?.membershipId);
  const target = candidates.find((m) => m.membershipId === choice) ?? null;

  const move = useMutation({
    mutationFn: () => api.setPaymentSettingsHolder(hostId, choice),
    onSuccess: () => {
      toast.success(target?.isYou ? 'You hold Stripe settings access again.' : `${target?.fullName} now holds Stripe settings access.`);
      setConfirming(false);
      setChoice('');
      refreshAll();
    },
  });

  const closeConfirm = () => {
    move.reset();
    setConfirming(false);
  };

  return (
    <Card>
      <CardHeader title="Stripe payment settings" description="One person at a time can manage them." />
      <div className="px-5 pt-4 pb-5 sm:px-6 sm:pb-6">
        {holder ? (
          <div className="flex items-center gap-3 rounded-2xl bg-paper px-3.5 py-3">
            <UserAvatar name={holder.fullName} avatarUrl={holder.avatarUrl} size="sm" className={holder.status === 'suspended' ? 'opacity-50' : undefined} />
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">
                {holder.fullName}
                {holder.isYou && <span className="font-normal text-ink-3"> (you)</span>}
              </p>
              <p className={cx('text-xs', holder.status === 'suspended' ? 'text-warn' : 'text-ink-3')}>
                {holder.status === 'suspended' ? 'Holds access, but is suspended' : 'Holds access'}
              </p>
            </div>
          </div>
        ) : (
          <p className="text-sm text-ink-3">Nobody holds it right now.</p>
        )}
        {candidates.length > 0 ? (
          <div className="mt-4 flex flex-col gap-2">
            <label htmlFor={selectId} className="text-sm font-medium">
              Give it to someone else
            </label>
            <div className="flex gap-2">
              <Select
                id={selectId}
                size="sm"
                value={choice}
                onChange={setChoice}
                placeholder="Choose a team member"
                className="min-w-0 flex-1"
                options={candidates.map((m) => ({
                  value: m.membershipId,
                  label: `${m.isYou ? `${m.fullName} (you)` : m.fullName} · ${ROLE_LABELS[m.role]}`,
                }))}
              />
              <Button variant="secondary" disabled={!target} onClick={() => setConfirming(true)}>
                Move
              </Button>
            </div>
          </div>
        ) : (
          <p className="mt-3 text-[13px] text-ink-3">Once someone else is active on the team, you can give it to them.</p>
        )}
        <p className="mt-4 text-[13px] leading-snug text-ink-3">
          Payments aren’t connected yet. When they are, only this person can change {hostName}’s Stripe settings. It doesn’t give access to
          anything else.
        </p>
      </div>
      <Dialog
        open={confirming && !!target}
        onClose={closeConfirm}
        title={target?.isYou ? 'Take back Stripe settings access?' : `Give ${target?.fullName ?? ''} Stripe settings access?`}
        footer={
          <>
            <Button variant="ghost" onClick={closeConfirm} disabled={move.isPending}>
              Cancel
            </Button>
            <Button loading={move.isPending} onClick={() => move.mutate()}>
              Move access
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4 text-[15px] text-ink-2">
          {move.isError && <FormError message={errorMessage(move.error)} />}
          <p>
            Only one person can hold it, so {holder ? (holder.isYou ? 'you’ll lose it' : `${holder.fullName} will lose it`) : 'nobody else will have it'}{' '}
            straight away. You can move it again at any time.
          </p>
        </div>
      </Dialog>
    </Card>
  );
}

// ─── Lists ───────────────────────────────────────────────────────────────────

function InvitationRow({ inv, canRevoke, onRevoke }: { inv: InvitationView; canRevoke: boolean; onRevoke: () => void }) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4 sm:px-6">
      <div className="min-w-0 flex-1 basis-56">
        <p className="truncate font-medium">{inv.email}</p>
        <p className="text-[13px] text-ink-3">
          {ROLE_LABELS[inv.role]} · Invited by {inv.invitedByName} · <time dateTime={inv.createdAt}>{relativeTime(inv.createdAt)}</time>
        </p>
      </div>
      {inv.status === 'pending' && <span className="text-[13px] text-ink-2">{expiryLabel(inv.expiresAt)}</span>}
      <InvitationBadge status={inv.status} />
      {canRevoke && inv.status === 'pending' && (
        <Button variant="ghost" size="sm" onClick={onRevoke}>
          Revoke
        </Button>
      )}
    </li>
  );
}

function auditSentence(entry: AuditView): ReactNode {
  const actor = <strong className="font-semibold text-ink">{entry.actorName}</strong>;
  const role = entry.detail && entry.detail in ROLE_LABELS ? ROLE_LABELS[entry.detail as InvitableRole] : '';
  switch (entry.action) {
    case 'host.created':
      return <>{actor} created the host</>;
    case 'invitation.sent':
      return <>{actor} invited {entry.subject} as {role}</>;
    case 'invitation.revoked':
      return <>{actor} revoked the invitation for {entry.subject}</>;
    case 'invitation.accepted':
      return <>{actor} accepted an invitation and joined as {role}</>;
    case 'invitation.declined':
      return <>{actor} declined an invitation</>;
    case 'member.suspended':
      return <>{actor} suspended {entry.subject}</>;
    case 'member.reactivated':
      return <>{actor} reactivated {entry.subject}</>;
    case 'member.removed':
      return <>{actor} removed {entry.subject} from the team</>;
    case 'member.role_changed':
      return <>{actor} changed {entry.subject}’s role to {role}</>;
    case 'member.permissions_changed':
      return (
        <>
          {actor} changed {entry.subject}’s permissions{permissionChanges(entry.detail)}
        </>
      );
    case 'attendance.recorded':
      return (
        <>
          {actor} recorded attendance for {entry.subject}
          {entry.detail && ` (${entry.detail})`}
        </>
      );
    case 'restriction.created':
      return (
        <>
          {actor} placed a manual restriction on {entry.subject}
          {entry.detail && ` (${entry.detail})`}
        </>
      );
    case 'restriction.lifted':
      return (
        <>
          {actor} lifted the restriction on {entry.subject}
        </>
      );
    case 'pass.credits_adjusted':
      return (
        <>
          {actor} adjusted Class Pass credits for {entry.subject}
          {entry.detail && `: ${entry.detail}`}
        </>
      );
    case 'policy.draft_saved':
      return <>{actor} saved a dormant no-show policy draft</>;
    case 'payments.holder_changed':
      return entry.subject === entry.actorName ? (
        <>
          {actor} took back Stripe settings access{entry.detail && ` from ${entry.detail}`}
        </>
      ) : (
        <>
          {actor} gave Stripe settings access to {entry.subject}
          {entry.detail && ` (from ${entry.detail})`}
        </>
      );
    case 'activity.scheduled':
      return (
        <>
          {actor} scheduled {entry.subject}
          {entry.detail && ` for ${formatDate(entry.detail)}`}
        </>
      );
    case 'activity.cancelled':
      return (
        <>
          {actor} cancelled {entry.subject}
          {entry.detail && ` on ${formatDate(entry.detail)}`}
        </>
      );
    case 'event.created':
      return <>{actor} created event draft {entry.subject}</>;
    case 'event.updated':
      return <>{actor} updated event {entry.subject}</>;
    case 'event.published':
      return <>{actor} published event {entry.subject}</>;
    case 'event.unpublished':
      return <>{actor} moved event {entry.subject} back to draft</>;
    case 'event.cancelled':
      return (
        <>
          {actor} cancelled event {entry.subject}
          {entry.detail && ` (${entry.detail})`}
        </>
      );
    case 'ticket_type.upserted':
      return (
        <>
          {actor} saved ticket tier {entry.subject}
          {entry.detail && ` (${entry.detail})`}
        </>
      );
    case 'ticket_type.deleted':
      return <>{actor} removed draft ticket tier {entry.subject}</>;
    case 'class_series.created':
      return <>{actor} created class offering {entry.subject}</>;
    case 'class_series.updated':
      return <>{actor} updated class offering {entry.subject}</>;
    case 'class_series.status_changed':
      return (
        <>
          {actor} marked class {entry.subject} as {entry.detail ?? 'updated'}
        </>
      );
    case 'class_slots.updated':
      return (
        <>
          {actor} updated recurring slots for {entry.subject}
          {entry.detail && ` (${entry.detail})`}
        </>
      );
    case 'class_slot.upserted':
      return <>{actor} saved a recurring slot for {entry.subject}</>;
    case 'class_slot.deactivated':
      return <>{actor} deactivated a recurring slot for {entry.subject}</>;
    case 'class_sessions.generated':
      return (
        <>
          {actor} generated {entry.detail ?? 'sessions'} for {entry.subject}
        </>
      );
    case 'class_session.created':
      return <>{actor} added a single class session for {entry.subject}</>;
    case 'class_session.updated':
      return <>{actor} updated an individual session of {entry.subject}</>;
    case 'class_session.cancelled':
      return (
        <>
          {actor} cancelled a session of {entry.subject}
          {entry.detail && ` (${entry.detail})`}
        </>
      );
  }
}

// ─── Page ────────────────────────────────────────────────────────────────────

export default function Team() {
  const ws = useWorkspace();
  const { host } = ws;
  const toast = useToast();
  const refreshAll = useRefreshAll();
  const canView = ws.permissions.includes('team.view');
  const canInvite = ws.permissions.includes('team.invite');
  const canManage = ws.permissions.includes('team.manage');
  const canChangeAccess = ws.permissions.includes('team.permissions');

  const [inviteOpen, setInviteOpen] = useState(false);
  const [memberDialog, setMemberDialog] = useState<MemberDialog>(null);
  const [revokeTarget, setRevokeTarget] = useState<InvitationView | null>(null);
  const [filter, setFilter] = useState<'pending' | 'all'>('pending');

  const members = useQuery({ queryKey: ['members', host.id], queryFn: () => api.listMembers(host.id), enabled: canView });
  const invitations = useQuery({ queryKey: ['invitations', host.id], queryFn: () => api.listInvitations(host.id), enabled: canInvite });
  const audit = useQuery({ queryKey: ['audit', host.id], queryFn: () => api.listAudit(host.id), enabled: canManage });

  const revoke = useMutation({
    mutationFn: (inv: InvitationView) => api.revokeInvitation(host.id, inv.id),
    onSuccess: (_, inv) => {
      toast.success(`Invitation for ${inv.email} revoked.`);
      setRevokeTarget(null);
      refreshAll();
    },
  });

  if (!canView) return <NoPermissionPanel what="see the team" />;

  const pending = invitations.data?.filter((i) => i.status === 'pending') ?? [];
  const shownInvites = filter === 'pending' ? pending : invitations.data ?? [];
  // Only the Owner's view of the team carries everyone's permissions, so only they can see who holds Stripe access.
  const paymentHolder = canChangeAccess ? (members.data?.find((m) => m.permissions?.includes('payments.settings')) ?? null) : null;
  const paymentHolderNote = paymentHolder ? (paymentHolder.isYou ? 'You have them now.' : `${paymentHolder.fullName} has them now.`) : null;
  const sideColumn = canManage || canChangeAccess;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-3xl">Team</h2>
          <p className="mt-1 max-w-xl text-ink-2">The people who help run {host.name}. Each person signs in with their own Joinio account.</p>
        </div>
        {canInvite && (
          <Button onClick={() => setInviteOpen(true)}>
            <UserPlus className="size-4" aria-hidden="true" />
            Invite someone
          </Button>
        )}
      </div>

      {!canInvite && !canManage && (
        <p className="flex items-start gap-2.5 rounded-2xl bg-paper-2 px-4 py-3.5 text-sm text-ink-2">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          Your access doesn’t include inviting people or changing anyone’s access. The Owner can change what you can do.
        </p>
      )}

      <div className={cx('grid gap-6', sideColumn && 'lg:grid-cols-3')}>
        <div className={cx('flex min-w-0 flex-col gap-6', sideColumn && 'lg:col-span-2')}>
          <Card>
            <CardHeader title="Members" description={members.data ? `${members.data.length} ${members.data.length === 1 ? 'person' : 'people'}` : undefined} />
            {members.isPending ? (
              <div className="flex flex-col gap-3 p-6">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-12" />
                ))}
              </div>
            ) : members.isError ? (
              <ErrorState error={members.error} onRetry={() => members.refetch()} />
            ) : (
              <>
                <div className="mt-4 hidden grid-cols-[minmax(0,2.2fr)_1fr_1fr_36px] gap-4 border-y border-line bg-paper/60 px-6 py-2 sm:grid" aria-hidden="true">
                  <span className="eyebrow">Member</span>
                  <span className="eyebrow">Role</span>
                  <span className="eyebrow">Status</span>
                  <span />
                </div>
                <ul className="divide-y divide-line max-sm:mt-4 max-sm:border-t max-sm:border-line">
                  {members.data.map((m) => {
                    const manageable = (canManage || canChangeAccess) && !m.isYou && m.role !== 'owner';
                    const holdsPayments = canChangeAccess && m.permissions?.includes('payments.settings');
                    return (
                      <li key={m.membershipId} className="grid grid-cols-[minmax(0,1fr)_36px] items-center gap-x-4 gap-y-2.5 px-5 py-4 sm:grid-cols-[minmax(0,2.2fr)_1fr_1fr_36px] sm:px-6">
                        <div className="flex min-w-0 items-center gap-3">
                          <UserAvatar name={m.fullName} avatarUrl={m.avatarUrl} size="md" className={m.status === 'suspended' ? 'opacity-50' : undefined} />
                          <div className="min-w-0">
                            <p className="truncate font-medium">
                              {m.fullName}
                              {m.isYou && <span className="ml-1.5 font-normal text-ink-3">(you)</span>}
                            </p>
                            <p className="truncate text-[13px] text-ink-3">
                              {m.email && <>{m.email} · </>}Joined {formatDate(m.joinedAt)}
                            </p>
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-1.5 max-sm:order-3 max-sm:col-span-2 max-sm:pl-[52px]">
                          <RoleBadge role={m.role} />
                          <span className="sm:hidden">
                            <MembershipBadge status={m.status} />
                          </span>
                          {canChangeAccess && isCustomised(m) && <Badge tone="neutral">Custom access</Badge>}
                          {holdsPayments && <Badge tone="info">Stripe settings</Badge>}
                        </div>
                        <div className="hidden sm:block">
                          <MembershipBadge status={m.status} />
                        </div>
                        <div className="max-sm:order-2">
                          {manageable && (
                            <MemberMenu member={m} canChangeAccess={canChangeAccess} canManage={canManage} onPick={(kind) => setMemberDialog({ kind, member: m })} />
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </Card>

          {canInvite && (
            <Card>
              <CardHeader
                title="Invitations"
                description="Nobody gets access until they accept."
                action={
                  <div className="flex rounded-full bg-paper-2 p-1" role="group" aria-label="Filter invitations">
                    {(['pending', 'all'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        aria-pressed={filter === f}
                        onClick={() => setFilter(f)}
                        className={cx(
                          'h-8 rounded-full px-3.5 text-[13px] font-medium transition-colors',
                          filter === f ? 'bg-surface text-ink shadow-sm' : 'text-ink-2 hover:text-ink',
                        )}
                      >
                        {f === 'pending' ? `Pending (${pending.length})` : `All (${invitations.data?.length ?? 0})`}
                      </button>
                    ))}
                  </div>
                }
              />
              {invitations.isPending ? (
                <div className="p-6">
                  <Skeleton className="h-12" />
                </div>
              ) : invitations.isError ? (
                <ErrorState error={invitations.error} onRetry={() => invitations.refetch()} />
              ) : shownInvites.length === 0 ? (
                <p className="mx-5 my-5 rounded-2xl border border-dashed border-line-strong px-4 py-6 text-center text-sm text-ink-3 sm:mx-6">
                  {filter === 'pending' ? 'No pending invitations.' : 'No invitations sent yet.'}
                </p>
              ) : (
                <ul className="mt-4 divide-y divide-line border-t border-line">
                  {shownInvites.map((inv) => (
                    <InvitationRow key={inv.id} inv={inv} canRevoke={canInvite} onRevoke={() => setRevokeTarget(inv)} />
                  ))}
                </ul>
              )}
            </Card>
          )}
        </div>

        {sideColumn && (
          <div className="flex min-w-0 flex-col gap-6 self-start">
            {canChangeAccess && members.isSuccess && <PaymentSettingsCard hostId={host.id} hostName={host.name} members={members.data} />}
            {canManage && (
              <Card>
                <CardHeader title="Activity" description="Events, classes, invitations and access changes." />
                {audit.isPending ? (
                  <div className="p-6">
                    <Skeleton className="h-40" />
                  </div>
                ) : audit.isError ? (
                  <ErrorState error={audit.error} onRetry={() => audit.refetch()} />
                ) : (
                  <ol className="relative mx-5 mt-5 mb-6 flex flex-col gap-4 border-l border-line pl-5 sm:mx-6">
                    {audit.data.map((entry) => (
                      <li key={entry.id} className="relative text-sm text-ink-2">
                        <span className="absolute top-1.5 -left-[24.5px] size-2 rounded-full bg-[var(--host)] ring-4 ring-surface" aria-hidden="true" />
                        <p>{auditSentence(entry)}</p>
                        <time dateTime={entry.createdAt} className="text-xs text-ink-3">
                          {relativeTime(entry.createdAt)}
                        </time>
                      </li>
                    ))}
                  </ol>
                )}
              </Card>
            )}
          </div>
        )}
      </div>

      <InviteDialog hostId={host.id} hostName={host.name} open={inviteOpen} onClose={() => setInviteOpen(false)} />
      <MemberDialogs
        key={memberDialog ? `${memberDialog.kind}-${memberDialog.member.membershipId}` : 'none'}
        hostId={host.id}
        hostName={host.name}
        dialog={memberDialog}
        paymentHolderNote={paymentHolderNote}
        onClose={() => setMemberDialog(null)}
      />
      <Dialog
        open={!!revokeTarget}
        onClose={() => {
          revoke.reset();
          setRevokeTarget(null);
        }}
        title="Revoke this invitation?"
        footer={
          <>
            <Button variant="ghost" onClick={() => setRevokeTarget(null)} disabled={revoke.isPending}>
              Keep it
            </Button>
            <Button variant="danger" loading={revoke.isPending} onClick={() => revokeTarget && revoke.mutate(revokeTarget)}>
              Revoke invitation
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4 text-[15px] text-ink-2">
          {revoke.isError && <FormError message={errorMessage(revoke.error)} />}
          <p>
            The link sent to <strong className="font-semibold text-ink">{revokeTarget?.email}</strong> will stop working. You can invite them
            again later.
          </p>
        </div>
      </Dialog>
    </div>
  );
}

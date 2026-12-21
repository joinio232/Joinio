import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Check } from 'lucide-react';
import { Link } from 'react-router';
import { UserAvatar } from '../../components/ui/Avatar';
import { Card } from '../../components/ui/Card';
import { Skeleton } from '../../components/ui/Spinner';
import { api } from '../../lib/backend';
import { cx } from '../../lib/cx';
import { listWords } from '../../lib/format';
import { ACTIVITY_FOCUS_NOUN, permissionPhrase, ROLE_LABELS } from '../../lib/labels';
import { useHostSchedule, useWorkspace } from '../../lib/queries';
import { formatDayInZone, formatTimeInZone } from '../../lib/timezone';

/** A failed card query must say so, not fall back to "0" or "nothing scheduled". */
function LoadError({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <p role="alert" className="mt-3 text-sm text-ink-2">
      We couldn’t load {what}.{' '}
      <button type="button" onClick={onRetry} className="font-semibold text-ink underline underline-offset-4 hover:no-underline">
        Try again
      </button>
    </p>
  );
}

export default function Overview() {
  const ws = useWorkspace();
  const { host } = ws;
  const canEdit = ws.permissions.includes('profile.edit');
  const canInvite = ws.permissions.includes('team.invite');

  const members = useQuery({ queryKey: ['members', host.id], queryFn: () => api.listMembers(host.id), enabled: ws.permissions.includes('team.view') });
  const invites = useQuery({ queryKey: ['invitations', host.id], queryFn: () => api.listInvitations(host.id), enabled: canInvite });
  const schedule = useHostSchedule(host.id);
  const comingUp = (schedule.data ?? [])
    .filter((a) => (a.status === 'published' || a.status === 'scheduled') && Date.parse(a.endsAt) > Date.now())
    .slice(0, 4);

  const activeMembers = members.data?.filter((m) => m.status === 'active') ?? [];
  const pendingInvites = invites.data?.filter((i) => i.status === 'pending') ?? [];

  const checklist = [
    { key: 'logo', done: !!host.logoUrl, label: 'Add a logo or profile image', detail: 'Helps people recognise you at a glance.', to: 'profile' },
    { key: 'cover', done: !!host.coverUrl, label: 'Add a cover photo', detail: 'A photo of your space or people sets the tone.', to: 'profile' },
    { key: 'about', done: host.description.length > 0, label: 'Describe what you run', detail: 'A few sentences on what people can expect.', to: 'profile' },
    { key: 'place', done: !!(host.city || host.suburb), label: 'Add your location', detail: 'Your city and suburb help people find you.', to: 'profile' },
    { key: 'links', done: !!(host.website || host.instagram || host.publicEmail), label: 'Add a way to reach you', detail: 'A website, Instagram or public email.', to: 'profile' },
    // No "invite your team" step: most hosts run on their own, so a complete page never depends on having a team.
  ];
  const abilities = ws.permissions
    .filter((p) => p !== 'workspace.view')
    .map(permissionPhrase);
  const doneCount = checklist.filter((c) => c.done).length;

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      {canEdit ? (
        <Card className="overflow-hidden lg:col-span-2">
          <div className="p-5 sm:p-6">
            <div className="flex items-start justify-between gap-6">
              <div>
                <h2 className="text-2xl">{doneCount === checklist.length ? 'Your public page is ready' : 'Get your public page ready'}</h2>
                <p className="mt-1 text-sm text-ink-2">
                  {doneCount === checklist.length
                    ? 'Everything’s filled in. You can keep it fresh from the Public profile tab.'
                    : 'A complete page tells people who you are before they ever book.'}
                </p>
              </div>
              <p className="shrink-0 font-display text-3xl font-semibold tabular-nums">
                {doneCount}
                <span className="text-ink-3">/{checklist.length}</span>
              </p>
            </div>
            <div
              className="mt-5 h-1.5 overflow-hidden rounded-full bg-paper-2"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={checklist.length}
              aria-valuenow={doneCount}
              aria-label="Profile checklist progress"
            >
              {/* Fills from empty when the page opens, so progress reads as progress rather than a static bar. */}
              <div
                className="h-full origin-left animate-[progress_0.9s_var(--ease-settle)_0.15s_both] rounded-full bg-[var(--host)] transition-[width] duration-500"
                style={{ width: `${(doneCount / checklist.length) * 100}%` }}
              />
            </div>
          </div>
          <ul className="divide-y divide-line border-t border-line">
            {checklist.map((item, i) => (
              <li key={item.key}>
                <Link to={item.to} className="group flex items-center gap-4 px-5 py-4 transition-colors hover:bg-paper/60 active:bg-paper sm:px-6">
                  <span
                    className={cx(
                      'grid size-7 shrink-0 place-items-center rounded-full',
                      // Done items tick in one after another as the bar fills.
                      item.done ? 'animate-check-pop bg-[var(--host)] text-white' : 'border-2 border-dashed border-line-strong',
                    )}
                    style={item.done ? { animationDelay: `${200 + i * 80}ms` } : undefined}
                    aria-hidden="true"
                  >
                    {item.done && <Check className="size-3.5" strokeWidth={3} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={cx('block', item.done ? 'text-ink-3' : 'font-medium text-ink')}>
                      {item.label}
                      <span className="sr-only">{item.done ? ' (done)' : ' (to do)'}</span>
                    </span>
                    {!item.done && <span className="block text-sm text-ink-3">{item.detail}</span>}
                  </span>
                  {!item.done && <ArrowRight className="size-4 text-ink-3 transition-transform group-hover:translate-x-0.5 group-hover:text-ink" aria-hidden="true" />}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : (
        <Card className="self-start p-5 sm:p-6 lg:col-span-2">
          <h2 className="text-2xl">You’re on the {host.name} team</h2>
          <p className="mt-2 max-w-lg text-ink-2">
            As {ROLE_LABELS[ws.membership.role]}, you can {abilities.length > 0 ? listWords(abilities) : 'open this workspace'}. The Owner can change
            what you can do.
          </p>
          <Link to={`/h/${host.handle}`} className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--host)] hover:underline">
            See the public page
            <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </Card>
      )}

      <div className="flex flex-col gap-6">
        <Card className="p-5 sm:p-6">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-xl">Team</h2>
            <Link to="team" className="text-sm font-semibold text-ink-2 underline-offset-4 hover:text-ink hover:underline">
              {canInvite ? 'Manage' : 'View'}
            </Link>
          </div>
          {members.isPending ? (
            <Skeleton className="mt-4 h-24" />
          ) : members.isError ? (
            <LoadError what="the team" onRetry={() => members.refetch()} />
          ) : (
            <>
              <div className="mt-4 flex -space-x-2">
                {activeMembers.slice(0, 5).map((m) => (
                  <UserAvatar key={m.membershipId} name={m.fullName} avatarUrl={m.avatarUrl} size="md" className="ring-[3px] ring-surface" />
                ))}
                {activeMembers.length > 5 && (
                  <span className="grid size-10 place-items-center rounded-full bg-paper-2 text-xs font-semibold text-ink-2 ring-[3px] ring-surface">
                    +{activeMembers.length - 5}
                  </span>
                )}
              </div>
              <dl className="mt-5 grid grid-cols-2 gap-3">
                <div className="rounded-xl bg-paper px-3.5 py-3">
                  <dt className="text-xs text-ink-3">Active members</dt>
                  <dd className="font-display text-2xl font-semibold tabular-nums">{activeMembers.length}</dd>
                </div>
                {canInvite && (
                  <div className="rounded-xl bg-paper px-3.5 py-3">
                    <dt className="text-xs text-ink-3">Pending invites</dt>
                    <dd className="font-display text-2xl font-semibold tabular-nums">{invites.isSuccess ? pendingInvites.length : '–'}</dd>
                  </div>
                )}
              </dl>
            </>
          )}
        </Card>

        <Card className="p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-xl">Coming up</h2>
            <Link to="schedule" viewTransition className="text-sm font-semibold text-[var(--host)] underline-offset-4 hover:underline">
              Schedule
            </Link>
          </div>
          {schedule.isPending ? (
            <div className="mt-4 flex flex-col gap-2">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : schedule.isError ? (
            <LoadError what="the schedule" onRetry={() => schedule.refetch()} />
          ) : comingUp.length === 0 ? (
            <p className="mt-2 text-sm text-ink-2">
              Nothing upcoming. Create {ACTIVITY_FOCUS_NOUN[host.activityFocus]} from the Events or Classes tabs to build your schedule.
            </p>
          ) : (
            <ol className="mt-3 flex flex-col">
              {comingUp.map((a) => (
                <li key={a.id} className="flex items-baseline gap-3 border-b border-line py-2.5 last:border-0">
                  <span className="w-[4.75rem] shrink-0 text-[13px] font-semibold text-ink tabular-nums">
                    {formatTimeInZone(a.startsAt, a.timezone)}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-ink">{a.title}</span>
                    <span className="block text-[13px] text-ink-3">
                      {formatDayInZone(a.startsAt, a.timezone)} · {a.sourceKind === 'event' ? 'Event' : 'Class'}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          )}
          <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-3 text-xs font-semibold">
            <Link to="events" className="text-ink-2 hover:text-ink hover:underline">
              Events →
            </Link>
            <span className="text-line-strong" aria-hidden="true">·</span>
            <Link to="classes" className="text-ink-2 hover:text-ink hover:underline">
              Classes →
            </Link>
          </div>
        </Card>
      </div>
    </div>
  );
}

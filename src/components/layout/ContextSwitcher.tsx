import { Check, ChevronsUpDown, Plus } from 'lucide-react';
import { useEffect, useId } from 'react';
import { Link, useLocation, useMatch } from 'react-router';
import { useAuth } from '../../auth/AuthProvider';
import { cx } from '../../lib/cx';
import { ROLE_LABELS } from '../../lib/labels';
import { useMyHosts } from '../../lib/queries';
import { HostMark, UserAvatar } from '../ui/Avatar';
import { Skeleton } from '../ui/Spinner';
import { usePopover } from '../ui/usePopover';

/**
 * Shows who you are acting as right now, Personal or a specific Host, and lets
 * you switch. The URL (/manage/:handle) is the single source of truth.
 */
export function ContextSwitcher() {
  const { user } = useAuth();
  const match = useMatch('/manage/:handle/*');
  const { data: hosts = [], isPending: hostsLoading } = useMyHosts();
  const active = hosts.find((h) => h.status === 'active' && h.host.handle === match?.params.handle);
  // On a host URL, wait for the host list instead of briefly claiming you're in your personal account.
  const resolving = !!match && hostsLoading;
  const pop = usePopover();
  const panelId = useId();
  const { pathname } = useLocation();
  const close = pop.close;

  useEffect(() => close(), [pathname, close]);

  if (!user) return null;

  return (
    <div ref={pop.rootRef} className="relative min-w-0">
      <button
        ref={pop.triggerRef}
        type="button"
        onClick={pop.toggle}
        aria-expanded={pop.open}
        aria-controls={panelId}
        className={cx(
          'press flex h-11 max-w-full min-w-0 items-center gap-2.5 rounded-full border py-1 pr-3 pl-1 text-left',
          active ? 'border-[var(--host)]/30 bg-[var(--host-soft)] hover:border-[var(--host)]/60' : 'border-line bg-surface hover:border-ink/30',
        )}
      >
        {resolving ? (
          <>
            <Skeleton className="size-8 shrink-0 !rounded-full" />
            <span className="flex w-24 flex-col gap-1.5">
              <Skeleton className="h-2.5 w-14" />
              <Skeleton className="h-3.5 w-24" />
            </span>
          </>
        ) : (
          <>
            {/* Keyed on the context, so switching host visibly swaps who you're acting as. */}
            <span key={active?.host.handle ?? 'personal'} className="shrink-0 animate-check-pop">
              {active ? (
                <HostMark name={active.host.name} logoUrl={active.host.logoUrl} color={active.host.color} size="sm" className="!rounded-full" />
              ) : (
                <UserAvatar name={user.fullName} avatarUrl={user.avatarUrl} size="sm" />
              )}
            </span>
            <span key={`label-${active?.host.handle ?? 'personal'}`} className="flex min-w-0 animate-rise flex-col leading-tight">
              <span className="text-[11px] font-medium tracking-wide text-ink-3 uppercase">{active ? `Host · ${ROLE_LABELS[active.role]}` : 'Personal'}</span>
              <span className="truncate text-sm font-semibold text-ink">{active ? active.host.name : user.fullName}</span>
            </span>
          </>
        )}
        <ChevronsUpDown
          className={cx('ml-0.5 size-4 shrink-0 text-ink-3 transition-[scale,color] duration-200', pop.open && 'scale-y-75 text-ink')}
          aria-hidden="true"
        />
        <span className="sr-only">Switch between your personal account and your hosts</span>
      </button>

      {pop.open && (
        <div
          id={panelId}
          // The panel starts ~62px in (after the logo), so on phones its width leaves room for that offset plus a margin.
          className="absolute top-full left-0 z-50 mt-2 w-[min(20rem,calc(100vw-5rem))] origin-top-left animate-pop rounded-2xl border border-line bg-surface p-2 shadow-pop"
        >
          <p className="eyebrow px-2.5 pt-1.5 pb-1">Personal</p>
          <Link
            to="/home"
            aria-current={!active ? 'true' : undefined}
            className="flex items-center gap-3 rounded-xl px-2.5 py-2 hover:bg-paper"
          >
            <UserAvatar name={user.fullName} avatarUrl={user.avatarUrl} size="sm" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{user.fullName}</span>
              <span className="block truncate text-xs text-ink-3">Your personal account</span>
            </span>
            {!active && <Check className="size-4 text-ink" aria-hidden="true" />}
          </Link>

          <p className="eyebrow px-2.5 pt-3 pb-1">Hosts</p>
          {hosts.length === 0 && <p className="px-2.5 py-1.5 text-sm text-ink-3">You're not part of any hosts yet.</p>}
          <ul>
            {hosts.map((h) => {
              const isActive = h.host.handle === active?.host.handle;
              return (
                <li key={h.membershipId}>
                  {h.status === 'active' ? (
                    <Link
                      to={`/manage/${h.host.handle}`}
                      aria-current={isActive ? 'true' : undefined}
                      className="flex items-center gap-3 rounded-xl px-2.5 py-2 hover:bg-paper"
                    >
                      <HostMark name={h.host.name} logoUrl={h.host.logoUrl} color={h.host.color} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{h.host.name}</span>
                        <span className="block text-xs text-ink-3">{ROLE_LABELS[h.role]}</span>
                      </span>
                      {isActive && <Check className="size-4 text-ink" aria-hidden="true" />}
                    </Link>
                  ) : (
                    <div className="flex items-center gap-3 rounded-xl px-2.5 py-2 opacity-60" aria-disabled="true">
                      <HostMark name={h.host.name} logoUrl={h.host.logoUrl} color={h.host.color} size="sm" className="grayscale" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{h.host.name}</span>
                        <span className="block text-xs text-warn">Access suspended</span>
                      </span>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="mt-1.5 border-t border-line pt-1.5">
            <Link to="/hosts/new" className="flex items-center gap-3 rounded-xl px-2.5 py-2 text-sm font-medium hover:bg-paper">
              <span className="grid size-8 place-items-center rounded-[9px] border border-dashed border-line-strong text-ink-2" aria-hidden="true">
                <Plus className="size-4" />
              </span>
              Create a host
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

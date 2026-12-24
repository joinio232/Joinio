import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight } from 'lucide-react';
import { NavLink, Outlet, useParams } from 'react-router';
import { ErrorState } from '../../components/StateViews';
import { HostMark } from '../../components/ui/Avatar';
import { RoleBadge } from '../../components/ui/Badge';
import { ButtonLink } from '../../components/ui/Button';
import { Skeleton } from '../../components/ui/Spinner';
import { api, type HostAction } from '../../lib/backend';
import { useDisplayedHostColor } from '../../lib/colorPreview';
import { cx } from '../../lib/cx';
import { hostVars } from '../../lib/hostColors';
import { HOST_TYPE_LABELS } from '../../lib/labels';

const TABS: Array<{ to: string; label: string; end?: boolean; requires?: HostAction; requiresAny?: HostAction[] }> = [
  { to: '', label: 'Overview', end: true },
  { to: 'events', label: 'Events', requires: 'workspace.view' },
  { to: 'classes', label: 'Classes', requires: 'workspace.view' },
  { to: 'schedule', label: 'Schedule', requires: 'workspace.view' },
  {
    to: 'bookings',
    label: 'Bookings',
    requiresAny: ['bookings.view', 'attendance.record', 'passes.manage'],
  },
  {
    to: 'restrictions',
    label: 'Restrictions',
    requiresAny: ['restrictions.manage', 'policies.manage', 'bookings.view'],
  },
  { to: 'reports', label: 'Reports', requires: 'reports.view' },
  {
    to: 'payments',
    label: 'Payments',
    requiresAny: ['payments.settings', 'finance.view', 'payments.manual_confirm', 'refunds.manage'],
  },
  { to: 'discounts', label: 'Discounts', requires: 'discounts.manage' },
  { to: 'profile', label: 'Public profile', requires: 'profile.edit' },
  { to: 'team', label: 'Team', requires: 'team.view' },
  { to: 'settings', label: 'Settings', requires: 'settings.edit' },
];

function WorkspaceSkeleton() {
  return (
    <div>
      <div className="border-b border-line bg-paper-2/60">
        <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 pt-8 pb-16 sm:px-6">
          <Skeleton className="size-14 !rounded-2xl" />
          <div className="flex flex-col gap-2">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-8 w-64" />
          </div>
        </div>
      </div>
      <div className="mx-auto grid max-w-6xl gap-6 px-4 py-8 sm:px-6 lg:grid-cols-3">
        <Skeleton className="h-72 !rounded-card lg:col-span-2" />
        <Skeleton className="h-72 !rounded-card" />
      </div>
    </div>
  );
}

/**
 * Host-scoped area. The backend verifies an active membership of THIS host
 * before returning anything; changing the URL to another host's handle just
 * results in the access-denied state.
 */
export default function HostWorkspaceLayout() {
  const { handle = '' } = useParams();
  // Refetched when the tab regains focus, so permission changes made elsewhere show up here too.
  const query = useQuery({ queryKey: ['workspace', handle], queryFn: () => api.getWorkspace(handle), refetchOnWindowFocus: true });
  // Shows an unsaved colour from Settings while it's being tried out.
  const color = useDisplayedHostColor(query.data?.host.id, query.data?.host.color);

  if (query.isPending) return <WorkspaceSkeleton />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => query.refetch()} />;

  const ws = query.data;
  const { host } = ws;
  const tabs = TABS.filter((t) => {
    if (t.requiresAny) return t.requiresAny.some((p) => ws.permissions.includes(p));
    return !t.requires || ws.permissions.includes(t.requires);
  });

  return (
    <div style={hostVars(color ?? host.color)}>
      {/* A deeper wash of the host's colour than the soft tint, so the workspace clearly belongs to this host. */}
      <section className="relative overflow-hidden border-b border-[var(--host)]/20 bg-[color-mix(in_oklab,var(--host)_16%,var(--host-soft))] transition-colors duration-500">
        {host.coverUrl && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 w-full sm:w-[58%]"
            style={{ viewTransitionName: `ws-cover-${host.handle}` }}
          >
            <img
              src={host.coverUrl}
              alt=""
              className="size-full object-cover opacity-25 [mask-image:linear-gradient(to_left,black_35%,transparent)] sm:opacity-90"
            />
            <div className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-[color-mix(in_oklab,var(--host)_16%,var(--host-soft))] via-[color-mix(in_oklab,var(--host)_16%,var(--host-soft))]/75 to-transparent" />
          </div>
        )}
        <div className="relative mx-auto max-w-6xl px-4 pt-8 sm:px-6 sm:pt-10">
          <div className="flex flex-wrap items-end justify-between gap-5">
            <div className="flex min-w-0 items-center gap-4">
              <HostMark name={host.name} logoUrl={host.logoUrl} color={host.color} size="lg" />
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-[13px] font-medium text-ink-2">
                  Host workspace
                  <span aria-hidden="true">·</span>
                  {HOST_TYPE_LABELS[host.hostType]}
                </p>
                <h1 className="mt-0.5 truncate text-3xl sm:text-4xl">{host.name}</h1>
              </div>
            </div>
            <div className="flex items-center gap-3 rounded-full bg-surface/85 py-1.5 pr-1.5 pl-4 shadow-lift backdrop-blur">
              <span className="flex items-center gap-2 text-sm text-ink-2">
                You’re working as <RoleBadge role={ws.membership.role} />
              </span>
              <ButtonLink to={`/h/${host.handle}`} viewTransition variant="secondary" size="sm">
                Public page
                <ArrowUpRight className="size-3.5" aria-hidden="true" />
              </ButtonLink>
            </div>
          </div>
          <nav aria-label={`${host.name} workspace`} className="mt-7 -mb-px flex gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {tabs.map((tab) => (
              <NavLink
                key={tab.label}
                to={tab.to}
                end={tab.end}
                viewTransition
                className={({ isActive }) =>
                  cx(
                    'relative px-3.5 pt-1 pb-3 text-sm font-medium whitespace-nowrap transition-colors',
                    // Inactive tabs preview the indicator on hover; the active one slides across on change (view transition).
                    isActive
                      ? 'text-ink'
                      : 'text-ink-2 after:absolute after:inset-x-2 after:bottom-0 after:h-[3px] after:origin-bottom after:scale-y-0 after:rounded-t-full after:bg-ink/15 after:transition-[scale] after:duration-200 hover:text-ink hover:after:scale-y-100',
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    {tab.label}
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-2 bottom-0 h-[3px] rounded-t-full bg-[var(--host)]"
                        style={{ viewTransitionName: 'tab-indicator' }}
                      />
                    )}
                  </>
                )}
              </NavLink>
            ))}
          </nav>
        </div>
      </section>
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
        <Outlet context={ws} />
      </div>
    </div>
  );
}

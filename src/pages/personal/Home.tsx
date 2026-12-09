import { useQueryClient } from '@tanstack/react-query';
import { ArrowRight, ArrowUpRight, Plus } from 'lucide-react';
import { Link } from 'react-router';
import { useAuth } from '../../auth/AuthProvider';
import { ErrorState } from '../../components/StateViews';
import { HostMark } from '../../components/ui/Avatar';
import { Badge, RoleBadge } from '../../components/ui/Badge';
import { ButtonLink } from '../../components/ui/Button';
import { Page } from '../../components/ui/Card';
import { Skeleton } from '../../components/ui/Spinner';
import { api, type MyHost } from '../../lib/backend';
import { expiryLabel, firstName, initials } from '../../lib/format';
import { hostVars } from '../../lib/hostColors';
import { HOST_TYPE_LABELS, ROLE_LABELS } from '../../lib/labels';
import { useMyHosts, useMyInvitations } from '../../lib/queries';

function HostTile({ item }: { item: MyHost }) {
  const { host } = item;
  const queryClient = useQueryClient();
  const place = host.suburb || host.city;
  if (item.status === 'suspended') {
    return (
      <div className="flex flex-col rounded-card border border-line bg-surface/60 p-5" aria-disabled="true">
        <div className="flex items-start justify-between gap-3">
          <HostMark name={host.name} logoUrl={host.logoUrl} color={host.color} size="lg" className="opacity-50 grayscale" />
          <Badge tone="warn">Access suspended</Badge>
        </div>
        <h3 className="mt-5 text-xl text-ink-2">{host.name}</h3>
        <p className="mt-1 text-sm text-ink-3">An Owner of this host has suspended your access. Your personal account isn’t affected.</p>
      </div>
    );
  }
  const prefetch = () => queryClient.prefetchQuery({ queryKey: ['workspace', host.handle], queryFn: () => api.getWorkspace(host.handle) });
  return (
    <Link
      to={`/manage/${host.handle}`}
      viewTransition
      onPointerEnter={prefetch}
      onFocus={prefetch}
      style={hostVars(host.color)}
      className="group relative flex flex-col overflow-hidden rounded-card border border-line bg-surface shadow-card transition-[border-color,box-shadow,translate,scale] duration-300 ease-settle hover:-translate-y-1 hover:border-[var(--host)]/40 hover:shadow-pop active:scale-[0.985]"
    >
      <div className="relative h-32 overflow-hidden bg-[var(--host-soft)]" style={{ viewTransitionName: `ws-cover-${host.handle}` }}>
        {host.coverUrl ? (
          <img
            src={host.coverUrl}
            alt=""
            className="size-full object-cover transition-transform duration-[1.2s] ease-out group-hover:scale-110"
          />
        ) : (
          <span
            aria-hidden="true"
            className="absolute right-3 -bottom-8 font-display text-[110px] leading-none font-bold tracking-tighter text-[var(--host)] opacity-10"
          >
            {initials(host.name)}
          </span>
        )}
        <span className="absolute inset-x-0 bottom-0 h-1 bg-[var(--host)]" aria-hidden="true" />
      </div>
      <div className="relative flex flex-1 flex-col p-5 pt-0">
        <div className="-mt-7 flex items-end justify-between gap-3">
          <HostMark name={host.name} logoUrl={host.logoUrl} color={host.color} size="lg" className="ring-4 ring-surface" />
          <RoleBadge role={item.role} />
        </div>
        <h3 className="mt-4 text-xl">{host.name}</h3>
        <p className="mt-1 text-sm text-ink-3">
          {HOST_TYPE_LABELS[host.hostType]}
          {place && ` · ${place}`}
        </p>
        <span className="mt-auto inline-flex items-center gap-1.5 pt-6 text-sm font-semibold text-[var(--host)]">
          Open workspace
          <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" aria-hidden="true" />
        </span>
      </div>
    </Link>
  );
}

function CreateHostTile({ prominent }: { prominent: boolean }) {
  return (
    <Link
      to="/hosts/new"
      className="group flex flex-col justify-between gap-6 rounded-card border border-dashed border-line-strong p-5 transition-[border-color,background-color,scale] duration-300 ease-settle hover:border-ink/40 hover:bg-surface/70 active:scale-[0.985]"
    >
      <span className="grid size-14 place-items-center rounded-2xl bg-paper-2 text-ink-2 transition-colors group-hover:bg-ink group-hover:text-paper" aria-hidden="true">
        <Plus className="size-6 transition-[rotate] duration-500 ease-spring group-hover:rotate-90" />
      </span>
      <span>
        <span className="block font-display text-xl font-semibold tracking-tight">{prominent ? 'Run classes or events?' : 'Create a host'}</span>
        <span className="mt-1 block text-sm text-ink-3">
          {prominent
            ? 'Create a host for your studio, club, business or yourself. You’ll be its Owner.'
            : 'Set up another studio, club or business. You’ll be its Owner.'}
        </span>
      </span>
    </Link>
  );
}

export default function Home() {
  const { user } = useAuth();
  const hostsQuery = useMyHosts();
  const invitesQuery = useMyInvitations();
  const invitations = invitesQuery.data ?? [];

  if (!user) return null;

  return (
    <Page>
      <header className="max-w-2xl">
        <p className="eyebrow">Personal</p>
        <h1 className="mt-2 text-5xl sm:text-6xl">Hi, {firstName(user.fullName)}.</h1>
        <p className="mt-4 text-[17px] text-ink-2">
          This is your personal space on Joinio. To work on a host, switch to it from the menu at the top. Your personal account always stays
          separate.
        </p>
      </header>

      {invitations.length > 0 && (
        <section id="invitations" className="mt-12 scroll-mt-24" aria-labelledby="invites-heading">
          <h2 id="invites-heading" className="text-2xl">
            Invitations
          </h2>
          <ul className="mt-4 flex flex-col gap-3">
            {invitations.map((inv) => (
              <li
                key={inv.token}
                style={hostVars(inv.host.color)}
                className="flex flex-col gap-4 rounded-card border border-[var(--host)]/25 bg-[var(--host-soft)] p-4 sm:flex-row sm:items-center sm:p-5"
              >
                <HostMark name={inv.host.name} logoUrl={inv.host.logoUrl} color={inv.host.color} size="lg" />
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-ink">
                    {inv.invitedByName} invited you to join <strong className="font-semibold">{inv.host.name}</strong> as {ROLE_LABELS[inv.role]}.
                  </p>
                  <p className="mt-0.5 text-sm text-ink-2">{expiryLabel(inv.expiresAt)}</p>
                </div>
                <ButtonLink to={`/invite/${inv.token}`} size="md">
                  Review invitation
                </ButtonLink>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-12" aria-labelledby="hosts-heading">
        <div className="flex items-end justify-between gap-4">
          <h2 id="hosts-heading" className="text-2xl">
            Your hosts
          </h2>
          {hostsQuery.data && hostsQuery.data.length > 0 && (
            <p className="text-sm text-ink-3">
              {hostsQuery.data.length} {hostsQuery.data.length === 1 ? 'host' : 'hosts'}
            </p>
          )}
        </div>
        {hostsQuery.isPending ? (
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-64 !rounded-card" />
            ))}
          </div>
        ) : hostsQuery.isError ? (
          <ErrorState error={hostsQuery.error} onRetry={() => hostsQuery.refetch()} />
        ) : (
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {hostsQuery.data.map((item, i) => (
              <div key={item.membershipId} className="flex animate-[rise_0.5s_cubic-bezier(0.2,0.8,0.2,1)_both] *:flex-1" style={{ animationDelay: `${i * 70}ms` }}>
                <HostTile item={item} />
              </div>
            ))}
            <CreateHostTile prominent={hostsQuery.data.length === 0} />
          </div>
        )}
      </section>

      <section className="mt-12 flex flex-col gap-2 rounded-card bg-paper-2 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6" aria-labelledby="activity-heading">
        <div>
          <h2 id="activity-heading" className="font-sans text-base font-semibold tracking-normal">
            Bookings and follows
          </h2>
          <p className="mt-0.5 text-sm text-ink-2">Classes you book and hosts you follow will show up here once booking opens on Joinio.</p>
        </div>
        <Link to="/account" className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-ink underline-offset-4 hover:underline">
          Account settings
          <ArrowUpRight className="size-4" aria-hidden="true" />
        </Link>
      </section>
    </Page>
  );
}

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Compass, HeartOff, Plus, Ticket } from 'lucide-react';
import { Link } from 'react-router';
import { useAuth } from '../../auth/AuthProvider';
import { ErrorState } from '../../components/StateViews';
import { HostMark } from '../../components/ui/Avatar';
import { Badge, BookingStatusBadge, PaymentStatusBadge, RoleBadge } from '../../components/ui/Badge';
import { Button, ButtonLink } from '../../components/ui/Button';
import { Card, Page } from '../../components/ui/Card';
import { Skeleton } from '../../components/ui/Spinner';
import { useToast } from '../../components/ui/Toast';
import { api, errorMessage, type MyHost } from '../../lib/backend';
import { expiryLabel, firstName, initials } from '../../lib/format';
import { hostVars } from '../../lib/hostColors';
import { HOST_TYPE_LABELS, ROLE_LABELS } from '../../lib/labels';
import { useMyBookings, useMyFollowedHosts, useMyHosts, useMyInvitations, useRefreshAll } from '../../lib/queries';
import { formatDayInZone, formatMoneyCents, formatTimeInZone } from '../../lib/timezone';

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
  const toast = useToast();
  const refreshAll = useRefreshAll();
  const hostsQuery = useMyHosts();
  const invitesQuery = useMyInvitations();
  const bookingsQuery = useMyBookings();
  const followedQuery = useMyFollowedHosts();
  const invitations = invitesQuery.data ?? [];
  const bookings = bookingsQuery.data ?? [];
  const followedHosts = followedQuery.data ?? [];

  const unfollow = useMutation({
    mutationFn: (handle: string) => api.unfollowHost(handle),
    onSuccess: () => {
      refreshAll();
      toast.info('Host unfollowed.');
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  if (!user) return null;

  return (
    <Page>
      <header className="flex flex-wrap items-end justify-between gap-6">
        <div className="max-w-2xl">
          <p className="eyebrow">Personal</p>
          <h1 className="mt-2 text-5xl sm:text-6xl">Hi, {firstName(user.fullName)}.</h1>
          <p className="mt-4 text-[17px] text-ink-2">
            This is your personal space on Joinio. To work on a host, switch to it from the menu at the top. Your personal account always stays
            separate.
          </p>
        </div>
        <ButtonLink to="/explore" variant="accent" size="lg">
          <Compass className="size-4" aria-hidden="true" />
          Explore events &amp; classes
        </ButtonLink>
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

      <section id="bookings" className="mt-12 scroll-mt-24" aria-labelledby="bookings-heading">
        <div className="flex items-end justify-between gap-4">
          <h2 id="bookings-heading" className="text-2xl">
            Your bookings
          </h2>
          <Link to="/explore" className="text-sm font-semibold text-ember-strong underline-offset-4 hover:underline">
            Browse more →
          </Link>
        </div>
        {bookingsQuery.isPending ? (
          <div className="mt-4 flex flex-col gap-3">
            <Skeleton className="h-24 !rounded-card" />
          </div>
        ) : bookingsQuery.isError ? (
          <ErrorState error={bookingsQuery.error} onRetry={() => bookingsQuery.refetch()} />
        ) : bookings.length === 0 ? (
          <Card className="mt-4 flex flex-wrap items-center justify-between gap-4 p-5 sm:p-6">
            <div className="flex items-center gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-paper-2 text-ink-2" aria-hidden="true">
                <Ticket className="size-5" />
              </span>
              <div>
                <p className="font-medium text-ink">No bookings yet</p>
                <p className="text-sm text-ink-3">Find a published event or class session to reserve your spot.</p>
              </div>
            </div>
            <ButtonLink to="/explore" variant="secondary" size="sm">
              Explore
            </ButtonLink>
          </Card>
        ) : (
          <ul className="mt-4 flex flex-col gap-3">
            {bookings.map((b) => (
              <li key={b.id}>
                <Link
                  to={`/bookings/${b.id}`}
                  viewTransition
                  style={hostVars(b.host.color)}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-card border border-line bg-surface p-4 shadow-card transition-[border-color,box-shadow] hover:border-[var(--host)]/45 hover:shadow-lift sm:p-5"
                >
                  <div className="flex min-w-0 items-center gap-3.5">
                    <HostMark name={b.host.name} logoUrl={b.host.logoUrl} color={b.host.color} size="md" />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold tracking-wide text-ink-3 uppercase">
                        {b.bookingReference} · {b.targetKind === 'event' ? 'Event' : 'Class'}
                      </p>
                      <p className="truncate font-semibold text-ink">{b.title}</p>
                      <p className="text-xs text-ink-2">
                        {formatDayInZone(b.startsAt, b.timezone)} · {formatTimeInZone(b.startsAt, b.timezone)} ·{' '}
                        {b.usesClassPass
                          ? `${b.creditsUsed} ${b.creditsUsed === 1 ? 'credit' : 'credits'}`
                          : formatMoneyCents(b.totalCents, b.currency)}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <BookingStatusBadge status={b.status} />
                    <PaymentStatusBadge status={b.paymentStatus} />
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section id="following" className="mt-12 scroll-mt-24" aria-labelledby="following-heading">
        <h2 id="following-heading" className="text-2xl">
          Hosts you follow
        </h2>
        {followedQuery.isPending ? (
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Skeleton className="h-24 !rounded-card" />
          </div>
        ) : followedQuery.isError ? (
          <ErrorState error={followedQuery.error} onRetry={() => followedQuery.refetch()} />
        ) : followedHosts.length === 0 ? (
          <p className="mt-3 rounded-card border border-dashed border-line-strong px-5 py-6 text-sm text-ink-3">
            You aren’t following any hosts yet. Visit a host’s public page to follow their updates.
          </p>
        ) : (
          <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {followedHosts.map(({ host }) => (
              <li
                key={host.handle}
                style={hostVars(host.color)}
                className="flex items-center justify-between gap-3 rounded-card border border-line bg-surface p-4 shadow-card"
              >
                <Link to={`/h/${host.handle}`} viewTransition className="flex min-w-0 flex-1 items-center gap-3">
                  <HostMark name={host.name} logoUrl={host.logoUrl} color={host.color} size="md" />
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-ink hover:underline">{host.name}</p>
                    <p className="truncate text-xs text-ink-3">
                      {HOST_TYPE_LABELS[host.hostType]}
                      {host.suburb || host.city ? ` · ${host.suburb || host.city}` : ''}
                    </p>
                  </div>
                </Link>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Unfollow ${host.name}`}
                  disabled={unfollow.isPending}
                  onClick={() => unfollow.mutate(host.handle)}
                >
                  <HeartOff className="size-4 text-ink-3" aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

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
    </Page>
  );
}

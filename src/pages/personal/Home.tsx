import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Compass, HeartOff, Plus, Receipt, Ticket } from 'lucide-react';
import { Link } from 'react-router';
import { useAuth } from '../../auth/AuthProvider';
import { ErrorState } from '../../components/StateViews';
import { HostMark } from '../../components/ui/Avatar';
import {
  Badge,
  BookingStatusBadge,
  DemoBadge,
  PaymentRecordStatusBadge,
  PaymentStatusBadge,
  RefundStatusBadge,
  RoleBadge,
} from '../../components/ui/Badge';
import { Button, ButtonLink } from '../../components/ui/Button';
import { Card, Page } from '../../components/ui/Card';
import { Skeleton } from '../../components/ui/Spinner';
import { useToast } from '../../components/ui/Toast';
import { api, errorMessage, type MyHost } from '../../lib/backend';
import { cx } from '../../lib/cx';
import { expiryLabel, firstName, initials } from '../../lib/format';
import { hostVars } from '../../lib/hostColors';
import { HOST_TYPE_LABELS, PAYMENT_METHOD_LABELS, REFUND_REASON_LABELS, ROLE_LABELS } from '../../lib/labels';
import { useMyBookings, useMyFollowedHosts, useMyHosts, useMyInvitations, useMyTransactions, useRefreshAll } from '../../lib/queries';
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
  const transactionsQuery = useMyTransactions();
  const followedQuery = useMyFollowedHosts();
  const invitations = invitesQuery.data ?? [];
  const bookings = bookingsQuery.data ?? [];
  const transactions = transactionsQuery.data ?? [];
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
                  <div className="flex flex-col items-start gap-1.5 sm:items-end">
                    <div className="flex flex-wrap items-center gap-2.5 text-xs text-ink-3">
                      <span className="inline-flex items-center gap-1.5">
                        <span>Booking</span>
                        <BookingStatusBadge status={b.status} />
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span>Payment</span>
                        <PaymentStatusBadge status={b.paymentStatus} />
                      </span>
                      {b.paymentMethod === 'stripe_card' && <DemoBadge className="h-5 px-2 text-[10px]" />}
                    </div>
                    {b.status === 'pending_payment' && b.paymentMethod === 'stripe_card' && (
                      <span className={cx('text-xs font-medium', b.paymentStatus === 'failed' ? 'text-danger' : 'text-info')}>
                        {b.paymentStatus === 'failed' ? 'Card declined (DEMO) · Retry checkout →' : 'Complete DEMO card checkout →'}
                      </span>
                    )}
                    {b.status === 'awaiting_manual_confirmation' && (
                      <span className="text-xs font-medium text-warn">
                        {b.paymentMethod === 'payid' ? 'Follow PayID instructions →' : 'Follow Cash instructions →'}
                      </span>
                    )}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section id="transactions" className="mt-12 scroll-mt-24" aria-labelledby="transactions-heading">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 id="transactions-heading" className="text-2xl">
              Transaction history
            </h2>
            <p className="mt-1 text-sm text-ink-2">
              Payments, Cash/PayID confirmations, and refund outcomes. Simulated Stripe card transactions are clearly marked DEMO.
            </p>
          </div>
          {transactions.length > 0 && (
            <p className="text-sm text-ink-3">
              {transactions.length} {transactions.length === 1 ? 'transaction' : 'transactions'}
            </p>
          )}
        </div>
        {transactionsQuery.isPending ? (
          <div className="mt-4 flex flex-col gap-3">
            <Skeleton className="h-24 !rounded-card" />
          </div>
        ) : transactionsQuery.isError ? (
          <ErrorState error={transactionsQuery.error} onRetry={() => transactionsQuery.refetch()} />
        ) : transactions.length === 0 ? (
          <Card className="mt-4 flex items-center gap-3 p-5 sm:p-6">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-paper-2 text-ink-2" aria-hidden="true">
              <Receipt className="size-5" />
            </span>
            <div>
              <p className="font-medium text-ink">No payment transactions yet</p>
              <p className="text-sm text-ink-3">Paid Event and Class drop-in transactions will appear here with receipts and refund status.</p>
            </div>
          </Card>
        ) : (
          <ul className="mt-4 flex flex-col gap-3">
            {transactions.map((tx) => (
              <li key={tx.id}>
                <Card className="p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-ink-3">{tx.bookingReference ?? tx.id}</span>
                        <Badge tone="outline">{PAYMENT_METHOD_LABELS[tx.method]}</Badge>
                        {tx.isSimulatedDemo && <DemoBadge className="h-5 px-2 text-[10px]" />}
                        <PaymentRecordStatusBadge status={tx.status} />
                      </div>
                      <p className="mt-1.5 font-semibold text-ink">{tx.activityTitle}</p>
                      <p className="text-xs text-ink-2">
                        {tx.host.name} · {formatDayInZone(tx.createdAt, tx.host.timezone || 'Australia/Melbourne')} at{' '}
                        {formatTimeInZone(tx.createdAt, tx.host.timezone || 'Australia/Melbourne')}
                        {tx.stripePaymentIntentId ? ` · ${tx.stripePaymentIntentId}` : ''}
                      </p>
                      {tx.failureReason && (
                        <p className="mt-1.5 text-xs font-medium text-danger">{tx.failureReason}</p>
                      )}
                      {tx.refunds.length > 0 && (
                        <div className="mt-2.5 flex flex-col gap-1.5 border-t border-line pt-2.5">
                          {tx.refunds.map((rf) => (
                            <div key={rf.id} className="flex flex-wrap items-center gap-2 text-xs text-ink-2">
                              <RefundStatusBadge status={rf.status} />
                              {rf.isSimulatedDemo && <DemoBadge className="h-5 px-2 text-[10px]" />}
                              <span className="font-semibold text-ink tabular-nums">
                                {formatMoneyCents(rf.amountCents, rf.currency)}
                              </span>
                              <span>· {REFUND_REASON_LABELS[rf.reason]}</span>
                              {rf.stripeRefundId && <span className="font-mono text-[11px] text-ink-3">{rf.stripeRefundId}</span>}
                              {rf.failureReason && <span className="text-danger">({rf.failureReason})</span>}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="flex flex-col items-end gap-2">
                      <div className="text-right">
                        <p className="font-display text-lg font-semibold text-ink tabular-nums">
                          {formatMoneyCents(tx.amountDueCents, tx.currency)}
                        </p>
                        {tx.refundedCents > 0 && (
                          <p className="text-xs text-danger tabular-nums">
                            Refunded {formatMoneyCents(tx.refundedCents, tx.currency)}
                          </p>
                        )}
                      </div>
                      {tx.bookingId && (
                        <Link
                          to={`/bookings/${tx.bookingId}`}
                          className="text-xs font-semibold text-ember-strong underline-offset-4 hover:underline"
                        >
                          View booking →
                        </Link>
                      )}
                    </div>
                  </div>
                </Card>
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

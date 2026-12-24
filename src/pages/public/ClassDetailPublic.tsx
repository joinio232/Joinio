import { useMutation } from '@tanstack/react-query';
import { ArrowLeft, CalendarDays, CheckCircle2, Clock, MapPin, Repeat, UserRound } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useAuth } from '../../auth/AuthProvider';
import { PublicHeader } from '../../components/layout/PublicHeader';
import { PaymentMethodSelector } from '../../components/PaymentMethodSelector';
import { ErrorState } from '../../components/StateViews';
import { HostMark } from '../../components/ui/Avatar';
import { Badge } from '../../components/ui/Badge';
import { Button, ButtonLink } from '../../components/ui/Button';
import { Card, CardHeader } from '../../components/ui/Card';
import { CoverMedia } from '../../components/ui/CoverMedia';
import { FormError } from '../../components/ui/Field';
import { Skeleton } from '../../components/ui/Spinner';
import { useToast } from '../../components/ui/Toast';
import { api, errorMessage, type PaymentMethod, type PublicClassSessionView } from '../../lib/backend';
import { cx } from '../../lib/cx';
import { durationLabel, initials } from '../../lib/format';
import { hostVars } from '../../lib/hostColors';
import { RECURRENCE_FREQUENCY_LABELS, WEEKDAY_SHORT_LABELS } from '../../lib/labels';
import { useMyEligibleClassPasses, usePublicClassSeries, useRefreshAll } from '../../lib/queries';
import { formatDayInZone, formatLocalTimeLabel, formatMoneyCents, formatTimeInZone, getZoneShortName } from '../../lib/timezone';

function cutoffLabel(minutes: number): string {
  if (minutes % 1440 === 0 && minutes >= 1440) {
    const days = minutes / 1440;
    return `${days} ${days === 1 ? 'day' : 'days'}`;
  }
  if (minutes % 60 === 0 && minutes >= 60) {
    const hours = minutes / 60;
    return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  }
  return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
}

export default function ClassDetailPublic() {
  const { seriesId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const preselectedSession = params.get('session') ?? '';
  const { user } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const refreshAll = useRefreshAll();
  const query = usePublicClassSeries(seriesId);
  const series = query.data;
  const passesQuery = useMyEligibleClassPasses(series?.id, !!series?.acceptsClassPass);
  const eligiblePasses = passesQuery.data ?? [];

  const [selectedId, setSelectedId] = useState<string>(preselectedSession);
  /** '' = drop-in / free, otherwise participant class pass ID. */
  const [selectedPassId, setSelectedPassId] = useState<string>('');
  const [selectedMethod, setSelectedMethod] = useState<PaymentMethod | null>(null);
  const [bookingError, setBookingError] = useState<string | null>(null);
  const idempotencyRef = useRef<{ signature: string; key: string } | null>(null);

  const availableMethods = useMemo<PaymentMethod[]>(() => {
    if (!series) return [];
    const list: PaymentMethod[] = [];
    if (series.acceptsStripe && series.stripeReady) list.push('stripe_card');
    if (series.acceptsManualPayment && series.cashEnabled) list.push('cash');
    if (series.acceptsManualPayment && series.payidEnabled) list.push('payid');
    return list;
  }, [series]);

  const effectiveMethod: PaymentMethod | undefined =
    selectedMethod && availableMethods.includes(selectedMethod)
      ? selectedMethod
      : availableMethods[0];

  useEffect(() => {
    if (query.data) document.title = `${query.data.title} · Joinio`;
    return () => {
      document.title = 'Joinio';
    };
  }, [query.data]);

  const activePass = eligiblePasses.find((p) => p.id === selectedPassId);
  const usingClassPass = !!activePass;

  const bookableSessions = series?.upcomingSessions.filter((s) => s.status === 'scheduled' && !s.isPast && !s.isFull && !s.viewerHasActiveBooking) ?? [];
  const activeSession: PublicClassSessionView | undefined =
    series?.upcomingSessions.find((s) => s.id === selectedId) ??
    series?.upcomingSessions.find((s) => s.id === preselectedSession) ??
    bookableSessions[0] ??
    series?.upcomingSessions[0];

  const selectSession = (sessionId: string) => {
    setSelectedId(sessionId);
    setBookingError(null);
    const next = new URLSearchParams(params);
    next.set('session', sessionId);
    setParams(next, { replace: true });
  };

  const book = useMutation({
    mutationFn: async () => {
      if (!activeSession) throw new Error('Choose a session first.');
      const settlement = usingClassPass
        ? 'class_credit'
        : activeSession.priceCents === 0
          ? 'free'
          : 'drop_in';
      const methodToUse = settlement === 'drop_in' && activeSession.priceCents > 0 ? effectiveMethod : undefined;
      const sig = `${activeSession.id}:${settlement}:${activePass?.id ?? ''}:${methodToUse ?? 'none'}`;
      if (!idempotencyRef.current || idempotencyRef.current.signature !== sig) {
        idempotencyRef.current = { signature: sig, key: `cls_${crypto.randomUUID()}` };
      }
      return api.createClassBooking({
        classSessionId: activeSession.id,
        settlement,
        ...(activePass ? { classPassId: activePass.id } : {}),
        ...(methodToUse ? { paymentMethod: methodToUse } : {}),
        idempotencyKey: idempotencyRef.current.key,
      });
    },
    onSuccess: (booking) => {
      idempotencyRef.current = null;
      refreshAll();
      toast.success(
        booking.status === 'confirmed'
          ? `Class spot confirmed (${booking.bookingReference}).`
          : booking.status === 'awaiting_manual_confirmation'
            ? `Class spot reserved (${booking.bookingReference}). Follow the payment instructions.`
            : booking.paymentMethod === 'stripe_card'
              ? `Reservation created (${booking.bookingReference}). Complete DEMO payment to confirm.`
              : `Class spot reserved (${booking.bookingReference}) — awaiting payment.`,
      );
      navigate(`/bookings/${booking.id}`, { replace: false });
    },
    onError: (err) => setBookingError(errorMessage(err)),
  });

  const handleBookClick = () => {
    if (!series || !activeSession) return;
    if (!user) {
      navigate(`/signin?next=${encodeURIComponent(`/classes/${series.id}?session=${activeSession.id}&book=1`)}`);
      return;
    }
    setBookingError(null);
    book.mutate();
  };

  const canBookSelected =
    !!activeSession &&
    activeSession.status === 'scheduled' &&
    !activeSession.isPast &&
    !activeSession.isFull &&
    !activeSession.viewerHasActiveBooking;

  const place = series ? [series.defaultLocation, series.suburb, series.city].filter(Boolean).join(', ') : '';

  return (
    <div className="min-h-dvh">
      <PublicHeader next={`/classes/${seriesId}${activeSession ? `?session=${activeSession.id}&book=1` : '?book=1'}`} />
      <main id="main" className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-10">
        <Link to="/explore?kind=class" className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-2 hover:text-ink">
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back to Explore
        </Link>

        {query.isPending ? (
          <div className="mt-6 grid gap-8 lg:grid-cols-[minmax(0,1fr)_380px]">
            <Skeleton className="h-[480px] !rounded-card" />
            <Skeleton className="h-96 !rounded-card" />
          </div>
        ) : query.isError ? (
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        ) : series ? (
          <div style={hostVars(series.host.color)} className="mt-6 grid gap-8 lg:grid-cols-[minmax(0,1fr)_380px]">
            {/* Left: Class overview + recurring schedule + sessions */}
            <div className="flex min-w-0 flex-col gap-6">
              <div className="overflow-hidden rounded-card border border-line bg-surface shadow-card">
                <CoverMedia
                  src={series.coverUrl}
                  alt={series.title}
                  bgClass="bg-[var(--host-soft)]"
                  fallback={
                    <span
                      aria-hidden="true"
                      className="grid size-full place-items-center font-display text-7xl font-bold text-[var(--host)]/25"
                    >
                      {initials(series.title)}
                    </span>
                  }
                  badges={
                    <>
                      <Badge tone="ink" className="shadow-xs">Class</Badge>
                      <Badge tone="neutral" className="bg-surface/95 text-ink shadow-xs backdrop-blur-xs">{series.category.name}</Badge>
                      {series.isRecurring && series.recurrenceFrequency && (
                        <Badge tone="outline" className="bg-surface/95 shadow-xs backdrop-blur-xs">
                          <Repeat className="size-3" aria-hidden="true" />
                          {RECURRENCE_FREQUENCY_LABELS[series.recurrenceFrequency]}
                        </Badge>
                      )}
                      {series.acceptsClassPass && series.creditsRequired && (
                        <Badge tone="success" className="shadow-xs">
                          Pass accepted · {series.creditsRequired} {series.creditsRequired === 1 ? 'credit' : 'credits'}
                        </Badge>
                      )}
                    </>
                  }
                />

                <div className="p-5 sm:p-7">
                  <Link
                    to={`/h/${series.host.handle}`}
                    viewTransition
                    className="inline-flex items-center gap-2.5 rounded-full border border-line bg-paper/60 py-1 pr-3.5 pl-1 text-sm font-medium text-ink transition-colors hover:border-[var(--host)]/50"
                  >
                    <HostMark name={series.host.name} logoUrl={series.host.logoUrl} color={series.host.color} size="xs" />
                    <span>{series.host.name}</span>
                  </Link>

                  <h1 className="mt-4 text-3xl sm:text-5xl">{series.title}</h1>

                  <dl className="mt-6 grid gap-4 border-y border-line py-5 sm:grid-cols-2">
                    <div className="flex items-start gap-3">
                      <Clock className="mt-0.5 size-4 shrink-0 text-[var(--host)]" aria-hidden="true" />
                      <div>
                        <dt className="text-xs font-semibold tracking-wide text-ink-3 uppercase">Typical length & price</dt>
                        <dd className="mt-0.5 text-sm font-medium text-ink">
                          {durationLabel(series.defaultDurationMinutes)} · {formatMoneyCents(series.dropInPriceCents, series.currency)} drop-in
                        </dd>
                        <dd className="mt-0.5 text-xs text-ink-3">{series.timezone}</dd>
                      </div>
                    </div>

                    <div className="flex items-start gap-3">
                      <MapPin className="mt-0.5 size-4 shrink-0 text-[var(--host)]" aria-hidden="true" />
                      <div>
                        <dt className="text-xs font-semibold tracking-wide text-ink-3 uppercase">Studio / location</dt>
                        <dd className="mt-0.5 text-sm font-medium text-ink">{place || 'Location TBA'}</dd>
                      </div>
                    </div>

                    {series.defaultLeader && (
                      <div className="flex items-start gap-3">
                        <UserRound className="mt-0.5 size-4 shrink-0 text-[var(--host)]" aria-hidden="true" />
                        <div>
                          <dt className="text-xs font-semibold tracking-wide text-ink-3 uppercase">Instructor</dt>
                          <dd className="mt-0.5 text-sm font-medium text-ink">{series.defaultLeader}</dd>
                        </div>
                      </div>
                    )}

                    <div className="flex items-start gap-3">
                      <CalendarDays className="mt-0.5 size-4 shrink-0 text-[var(--host)]" aria-hidden="true" />
                      <div>
                        <dt className="text-xs font-semibold tracking-wide text-ink-3 uppercase">Class size</dt>
                        <dd className="mt-0.5 text-sm font-medium text-ink">
                          {series.defaultCapacity === null ? 'Unlimited capacity' : `Up to ${series.defaultCapacity} per session`}
                        </dd>
                      </div>
                    </div>
                  </dl>

                  {series.slots.length > 0 && (
                    <section className="mt-6" aria-labelledby="weekly-slots">
                      <h2 id="weekly-slots" className="text-lg">
                        Regular schedule
                      </h2>
                      <ul className="mt-3 flex flex-wrap gap-2">
                        {series.slots.map((slot) => (
                          <li key={slot.id}>
                            <Badge tone="neutral">
                              {WEEKDAY_SHORT_LABELS[slot.dayOfWeek]} {formatLocalTimeLabel(slot.localStartTime)}
                              {slot.locationOverride ? ` · ${slot.locationOverride}` : ''}
                            </Badge>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}

                  {series.description && (
                    <section className="mt-6" aria-labelledby="class-about">
                      <h2 id="class-about" className="text-xl">
                        About this class
                      </h2>
                      <p className="mt-2 whitespace-pre-line text-[15px] leading-relaxed text-ink-2">{series.description}</p>
                    </section>
                  )}

                  {(series.cancellationPolicySummary || series.lateCancelCutoffMinutes !== null) && (
                    <section className="mt-6 rounded-2xl bg-paper px-4 py-3.5 text-sm text-ink-2">
                      <strong className="font-semibold text-ink">Cancellation policy:</strong>{' '}
                      {series.cancellationPolicySummary ||
                        `Cancellations within ${cutoffLabel(series.lateCancelCutoffMinutes!)} of class start${
                          series.lateCancelForfeitsCredit ? ' forfeit class credits.' : ' are subject to host review.'
                        }`}
                    </section>
                  )}
                </div>
              </div>

              <Card>
                <CardHeader
                  title="Upcoming sessions"
                  description={`Select an available date below (${series.timezone}).`}
                />
                <div className="p-5 sm:p-6">
                  {series.upcomingSessions.length === 0 ? (
                    <p className="rounded-2xl border border-dashed border-line-strong px-4 py-8 text-center text-sm text-ink-3">
                      No upcoming sessions are scheduled yet. Check back soon or follow {series.host.name}.
                    </p>
                  ) : (
                    <ul className="flex flex-col gap-2.5" role="radiogroup" aria-label="Choose a class session">
                      {series.upcomingSessions.map((cs) => {
                        const selected = activeSession?.id === cs.id;
                        const tzShort = getZoneShortName(cs.startsAt, cs.timezone);
                        const cancelled = cs.status === 'cancelled';
                        return (
                          <li key={cs.id}>
                            <button
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              onClick={() => selectSession(cs.id)}
                              className={cx(
                                'flex w-full flex-wrap items-center justify-between gap-3 rounded-2xl border p-4 text-left transition-colors',
                                selected
                                  ? 'border-[var(--host)] bg-[var(--host-soft)]/55'
                                  : 'border-line bg-paper/40 hover:border-ink/40',
                                cancelled && 'opacity-70',
                              )}
                            >
                              <div className="min-w-0 flex-1">
                                <p className={cx('font-semibold text-ink', cancelled && 'line-through')}>
                                  {formatDayInZone(cs.startsAt, cs.timezone)} · {formatTimeInZone(cs.startsAt, cs.timezone)} ({tzShort})
                                </p>
                                <p className="mt-0.5 text-xs text-ink-2">
                                  {durationLabel(cs.durationMinutes)}
                                  {cs.location ? ` · ${cs.location}` : ''}
                                  {cs.leader ? ` · ${cs.leader}` : ''}
                                </p>
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <Badge tone="outline">{formatMoneyCents(cs.priceCents, cs.currency)}</Badge>
                                {cs.viewerHasActiveBooking ? (
                                  <Badge tone="success">
                                    <CheckCircle2 className="size-3" aria-hidden="true" />
                                    Booked
                                  </Badge>
                                ) : cancelled ? (
                                  <Badge tone="danger">Cancelled</Badge>
                                ) : cs.isPast ? (
                                  <Badge tone="neutral">Started</Badge>
                                ) : cs.isFull ? (
                                  <Badge tone="danger">Full</Badge>
                                ) : cs.spotsRemaining !== null ? (
                                  <Badge tone={cs.spotsRemaining <= 2 ? 'warn' : 'success'}>
                                    {cs.spotsRemaining} {cs.spotsRemaining === 1 ? 'spot' : 'spots'} left
                                  </Badge>
                                ) : (
                                  <Badge tone="success">Open</Badge>
                                )}
                              </div>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </Card>
            </div>

            {/* Right: Session booking panel */}
            <aside className="self-start lg:sticky lg:top-24" aria-label="Book selected session">
              <Card>
                <CardHeader
                  title="Reserve a spot"
                  description={
                    activeSession
                      ? `${formatDayInZone(activeSession.startsAt, activeSession.timezone)} at ${formatTimeInZone(activeSession.startsAt, activeSession.timezone)}`
                      : 'Select an upcoming session to book.'
                  }
                />
                <div className="flex flex-col gap-4 p-5 sm:p-6">
                  {bookingError && <FormError message={bookingError} />}

                  {activeSession ? (
                    <>
                      <dl className="flex flex-col gap-2 rounded-2xl bg-paper p-4 text-sm">
                        <div className="flex justify-between gap-2">
                          <dt className="text-ink-2">Session price</dt>
                          <dd className="font-semibold text-ink">{formatMoneyCents(activeSession.priceCents, activeSession.currency)}</dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-ink-2">Duration</dt>
                          <dd className="font-medium text-ink">{durationLabel(activeSession.durationMinutes)}</dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-ink-2">Availability</dt>
                          <dd className="font-medium text-ink">
                            {activeSession.status === 'cancelled'
                              ? 'Cancelled'
                              : activeSession.spotsRemaining === null
                                ? 'Open capacity'
                                : activeSession.spotsRemaining === 0
                                  ? 'Full'
                                  : `${activeSession.spotsRemaining} spots left`}
                          </dd>
                        </div>
                      </dl>

                      {activeSession.viewerHasActiveBooking && activeSession.viewerBookingId ? (
                        <ButtonLink to={`/bookings/${activeSession.viewerBookingId}`} block size="lg" variant="secondary">
                          View your booking
                        </ButtonLink>
                      ) : (
                        <>
                          {user && series.acceptsClassPass && series.creditsRequired && canBookSelected && (
                            <fieldset className="flex flex-col gap-2">
                              <legend className="text-xs font-semibold tracking-wide text-ink-3 uppercase">Booking option</legend>
                              <label
                                className={cx(
                                  'flex cursor-pointer items-center justify-between gap-3 rounded-xl border p-3 text-sm transition-colors',
                                  !usingClassPass ? 'border-[var(--host)] bg-[var(--host-soft)]/45' : 'border-line hover:border-ink/30',
                                )}
                              >
                                <span className="flex items-center gap-2.5">
                                  <input
                                    type="radio"
                                    name="class-settlement"
                                    checked={!usingClassPass}
                                    onChange={() => {
                                      setSelectedPassId('');
                                      setBookingError(null);
                                    }}
                                  />
                                  <span className="font-medium text-ink">
                                    {activeSession.priceCents === 0 ? 'Free spot' : 'Single session drop-in'}
                                  </span>
                                </span>
                                <span className="font-semibold text-ink">
                                  {formatMoneyCents(activeSession.priceCents, activeSession.currency)}
                                </span>
                              </label>

                              {eligiblePasses.map((pass) => (
                                <label
                                  key={pass.id}
                                  className={cx(
                                    'flex cursor-pointer items-center justify-between gap-3 rounded-xl border p-3 text-sm transition-colors',
                                    selectedPassId === pass.id ? 'border-[var(--host)] bg-[var(--host-soft)]/45' : 'border-line hover:border-ink/30',
                                  )}
                                >
                                  <span className="flex min-w-0 items-start gap-2.5">
                                    <input
                                      type="radio"
                                      name="class-settlement"
                                      className="mt-0.5"
                                      checked={selectedPassId === pass.id}
                                      onChange={() => {
                                        setSelectedPassId(pass.id);
                                        setBookingError(null);
                                      }}
                                    />
                                    <span className="min-w-0">
                                      <span className="block truncate font-medium text-ink">{pass.passTitle}</span>
                                      <span className="block text-xs text-ink-3">
                                        {pass.creditsRemaining} of {pass.creditsGranted} credits left
                                        {pass.expiresAt ? ` · exp. ${formatDayInZone(pass.expiresAt, activeSession.timezone)}` : ''}
                                      </span>
                                    </span>
                                  </span>
                                  <span className="shrink-0 font-semibold text-success">
                                    {pass.creditsRequired} {pass.creditsRequired === 1 ? 'credit' : 'credits'}
                                  </span>
                                </label>
                              ))}

                              {!passesQuery.isPending && eligiblePasses.length === 0 && (
                                <p className="text-xs text-ink-3">
                                  No eligible existing class passes found for this class.
                                </p>
                              )}
                            </fieldset>
                          )}

                          {!usingClassPass && activeSession.priceCents > 0 && canBookSelected && (
                            <div className="flex flex-col gap-3 border-t border-line pt-4">
                              <PaymentMethodSelector
                                availableMethods={availableMethods}
                                value={effectiveMethod}
                                onChange={setSelectedMethod}
                                emptyMessage="Online and manual payment methods are not enabled for this class yet. Confirming holds 1 spot with status Pending payment."
                              />
                              {availableMethods.length > 0 && (
                                <p className="rounded-xl bg-paper px-3 py-2 text-[11px] leading-relaxed text-ink-3">
                                  {effectiveMethod === 'stripe_card'
                                    ? 'Simulated DEMO Stripe checkout opens after reservation. No real card details are collected or charged, and no Joinio Event ticket fee applies to class bookings.'
                                    : 'Instructions appear after booking and your spot stays awaiting manual confirmation until the host marks payment received.'}
                                </p>
                              )}
                            </div>
                          )}
                          {usingClassPass && activePass && canBookSelected && (
                            <p className="rounded-xl bg-success-soft px-3 py-2 text-xs text-success">
                              Uses <strong>{activePass.creditsRequired}</strong>{' '}
                              {activePass.creditsRequired === 1 ? 'credit' : 'credits'} from <strong>{activePass.passTitle}</strong> (
                              {activePass.creditsRemaining - activePass.creditsRequired} remaining after booking).
                            </p>
                          )}
                          <Button
                            block
                            size="lg"
                            variant="accent"
                            loading={book.isPending}
                            disabled={!canBookSelected}
                            onClick={handleBookClick}
                          >
                            {!user
                              ? 'Sign in to book'
                              : activeSession.status === 'cancelled'
                                ? 'Session cancelled'
                                : activeSession.isPast
                                  ? 'Session started'
                                  : activeSession.isFull
                                    ? 'Session full'
                                    : usingClassPass && activePass
                                      ? `Book with pass (${activePass.creditsRequired} ${activePass.creditsRequired === 1 ? 'credit' : 'credits'})`
                                      : activeSession.priceCents === 0
                                        ? 'Book free spot'
                                        : effectiveMethod === 'stripe_card'
                                          ? 'Book & pay with Card (DEMO)'
                                          : effectiveMethod === 'cash'
                                            ? 'Book & pay by Cash'
                                            : effectiveMethod === 'payid'
                                              ? 'Book & pay by PayID'
                                              : 'Reserve spot · pending payment'}
                          </Button>
                        </>
                      )}
                    </>
                  ) : (
                    <p className="text-sm text-ink-3">There are no upcoming sessions available to book right now.</p>
                  )}
                </div>
              </Card>
            </aside>
          </div>
        ) : null}
      </main>
    </div>
  );
}

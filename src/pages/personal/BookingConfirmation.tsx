import { useMutation } from '@tanstack/react-query';
import { ArrowLeft, Banknote, CalendarDays, CheckCircle2, Clock, CreditCard, MapPin, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ErrorState } from '../../components/StateViews';
import { BookingTicketPass } from '../../components/booking/BookingTicketPass';
import {
  Badge,
  BookingStatusBadge,
  DemoBadge,
  PaymentStatusBadge,
  RefundStatusBadge,
} from '../../components/ui/Badge';
import { Button, ButtonLink } from '../../components/ui/Button';
import { Card, CardHeader, Page } from '../../components/ui/Card';
import { Dialog } from '../../components/ui/Dialog';
import { FormError, TextField } from '../../components/ui/Field';
import { Skeleton } from '../../components/ui/Spinner';
import { useToast } from '../../components/ui/Toast';
import { api, errorMessage } from '../../lib/backend';
import { durationLabel } from '../../lib/format';
import { hostVars } from '../../lib/hostColors';
import { PAYMENT_METHOD_LABELS, REFUND_REASON_LABELS } from '../../lib/labels';
import { useBookingManualInstructions, useMyBooking, useRefreshAll } from '../../lib/queries';
import { formatDayInZone, formatMoneyCents, formatTimeInZone, getZoneShortName } from '../../lib/timezone';

export default function BookingConfirmation() {
  const { bookingId = '' } = useParams();
  const toast = useToast();
  const refreshAll = useRefreshAll();
  const query = useMyBooking(bookingId);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [cancelError, setCancelError] = useState<string | null>(null);

  useEffect(() => {
    if (query.data) document.title = `Booking ${query.data.bookingReference} · Joinio`;
    return () => {
      document.title = 'Joinio';
    };
  }, [query.data]);

  const cancel = useMutation({
    mutationFn: () => api.cancelMyBooking(bookingId, reason),
    onSuccess: (updated) => {
      setCancelOpen(false);
      setReason('');
      setCancelError(null);
      refreshAll();
      toast.info(
        updated.creditOutcome === 'forfeited_late_cancel'
          ? 'Booking cancelled. Credit forfeited per host late-cancel policy.'
          : updated.creditOutcome === 'held_no_auto_restore'
            ? 'Booking cancelled. No credit was automatically restored.'
            : 'Booking cancelled and spots released.',
      );
    },
    onError: (err) => setCancelError(errorMessage(err)),
  });

  const booking = query.data;
  const needsManualInstructions =
    !!booking &&
    booking.status === 'awaiting_manual_confirmation' &&
    (booking.paymentMethod === 'cash' || booking.paymentMethod === 'payid');
  const manualInstructionsQuery = useBookingManualInstructions(booking?.id, needsManualInstructions);

  const simulateCheckout = useMutation({
    mutationFn: async (outcome: 'succeeded' | 'failed') => {
      if (!booking?.stripeCheckoutSessionId && !booking?.stripePaymentIntentId) {
        throw new Error('Missing Stripe test checkout references.');
      }
      if (outcome === 'succeeded') {
        return api.simulateTestStripeWebhook({
          id: `evt_test_cs_${crypto.randomUUID().slice(0, 12)}`,
          type: 'checkout.session.completed',
          livemode: false,
          data: {
            object: {
              id: booking.stripeCheckoutSessionId ?? booking.stripePaymentIntentId,
              payment_intent: booking.stripePaymentIntentId,
              amount_total: booking.totalCents,
              latest_charge: `ch_test_${crypto.randomUUID().slice(0, 10)}`,
            },
          },
        });
      }
      return api.simulateTestStripeWebhook({
        id: `evt_test_pi_${crypto.randomUUID().slice(0, 12)}`,
        type: 'payment_intent.payment_failed',
        livemode: false,
        data: {
          object: {
            id: booking.stripePaymentIntentId,
            failure_message: 'Simulated test card declined.',
          },
        },
      });
    },
    onSuccess: (_res, outcome) => {
      refreshAll();
      if (outcome === 'succeeded') {
        toast.success('Simulated Stripe payment confirmed (DEMO).');
      } else {
        toast.info('Simulated card decline recorded (DEMO).');
      }
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const retryCheckout = useMutation({
    mutationFn: () => api.retryStripeDemoCheckout(bookingId),
    onSuccess: () => {
      refreshAll();
      toast.info('New simulated DEMO checkout session ready.');
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const durationMinutes = booking
    ? Math.max(1, Math.round((Date.parse(booking.endsAt) - Date.parse(booking.startsAt)) / 60_000))
    : 0;
  const tzShort = booking ? getZoneShortName(booking.startsAt, booking.timezone) : '';
  const detailHref = booking
    ? booking.targetKind === 'event' && booking.eventId
      ? `/events/${booking.eventId}`
      : booking.parentSeriesId
        ? `/classes/${booking.parentSeriesId}${booking.classSessionId ? `?session=${encodeURIComponent(booking.classSessionId)}` : ''}`
        : `/h/${booking.host.handle}`
    : '/explore';

  return (
    <Page className="max-w-5xl !py-4 sm:!py-6 print:max-w-[580px] print:!p-0">
      <Link to="/home#bookings" className="hidden items-center gap-1.5 text-sm font-medium text-ink-2 hover:text-ink lg:inline-flex print:hidden">
        <ArrowLeft className="size-4" aria-hidden="true" />
        Back to your account
      </Link>

      {query.isPending ? (
        <div className="mt-4 grid gap-6 lg:mt-4 lg:grid-cols-[400px_minmax(0,1fr)]">
          <Skeleton className="mx-auto h-[540px] w-full max-w-[400px] !rounded-[32px]" />
          <Skeleton className="h-[440px] !rounded-card" />
        </div>
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => query.refetch()} />
      ) : booking ? (
        <div style={hostVars(booking.host.color)} className="grid items-start gap-6 lg:mt-3.5 lg:grid-cols-[400px_minmax(0,1fr)] lg:gap-8 print:block">
          {/* Left sticky column on desktop / hero pass on mobile / top clean pass on print */}
          <div className="w-full lg:sticky lg:top-20 print:static">
            <BookingTicketPass booking={booking} />
          </div>

          {/* Right details, actions, separated payment controls & receipt */}
          <div className="flex min-w-0 flex-col gap-6 print:mt-4 print:gap-4">
            <Card className="overflow-hidden print:hidden">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line bg-[var(--host-soft)] px-5 py-5 sm:px-6">
                <div>
                  <p className="eyebrow">Booking reference</p>
                  <h2 className="mt-1 font-display text-2xl tracking-tight sm:text-3xl">{booking.bookingReference}</h2>
                  <p className="mt-2 flex items-center gap-2 text-sm text-ink-2">
                    {booking.status === 'confirmed' ? (
                      <>
                        <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden="true" />
                        Your spot is confirmed.
                      </>
                    ) : booking.status === 'pending_payment' ? (
                      <>
                        <Clock className={booking.paymentStatus === 'failed' ? 'size-4 shrink-0 text-danger' : 'size-4 shrink-0 text-warn'} aria-hidden="true" />
                        {booking.paymentMethod === 'stripe_card'
                          ? booking.paymentStatus === 'failed'
                            ? 'Card payment declined in DEMO checkout — retry or cancel below.'
                            : 'Complete your simulated DEMO Stripe checkout below to confirm this booking.'
                          : 'Your reservation is held and awaiting payment.'}
                      </>
                    ) : booking.status === 'awaiting_manual_confirmation' ? (
                      <>
                        <Banknote className="size-4 shrink-0 text-warn" aria-hidden="true" />
                        Follow the payment instructions below. The host will confirm once received.
                      </>
                    ) : booking.status === 'cancelled' ? (
                      <>
                        <XCircle className="size-4 shrink-0 text-danger" aria-hidden="true" />
                        This booking has been cancelled.
                      </>
                    ) : (
                      <span>Status updated.</span>
                    )}
                  </p>
                </div>
                <ButtonLink to={detailHref} variant="secondary" size="sm">
                  View {booking.targetKind === 'event' ? 'event' : 'class'} page
                </ButtonLink>
              </div>

              {/* Distinct status grid: booking status kept strictly separate from payment status */}
              <dl className="grid gap-4 border-b border-line bg-paper/50 px-5 py-4 sm:grid-cols-3 sm:px-6">
                <div>
                  <dt className="text-xs font-semibold tracking-wide text-ink-3 uppercase">Booking status</dt>
                  <dd className="mt-1.5">
                    <BookingStatusBadge status={booking.status} />
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold tracking-wide text-ink-3 uppercase">Payment status</dt>
                  <dd className="mt-1.5">
                    <PaymentStatusBadge status={booking.paymentStatus} />
                  </dd>
                </div>
                {booking.paymentMethod && (
                  <div>
                    <dt className="text-xs font-semibold tracking-wide text-ink-3 uppercase">Method</dt>
                    <dd className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <Badge tone="outline">{PAYMENT_METHOD_LABELS[booking.paymentMethod]}</Badge>
                      {booking.paymentMethod === 'stripe_card' && <DemoBadge />}
                    </dd>
                  </div>
                )}
              </dl>

              {booking.status === 'pending_payment' && booking.paymentMethod === 'stripe_card' && booking.stripePaymentIntentId && (
                booking.paymentStatus === 'failed' ? (
                  <div role="status" className="flex flex-col gap-3 border-b border-danger/25 bg-danger-soft px-5 py-4 text-sm text-danger sm:px-6">
                    <div className="flex flex-wrap items-center gap-2">
                      <DemoBadge />
                      <strong>Simulated card payment declined</strong>
                    </div>
                    <p className="text-xs text-ink-2">
                      Reason: <strong>{booking.paymentFailureReason || 'Simulated test card declined.'}</strong> Booking status remains{' '}
                      <strong>Pending payment</strong> while your spot is held. No real card details are stored or charged.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" loading={retryCheckout.isPending} onClick={() => retryCheckout.mutate()}>
                        <CreditCard className="size-3.5" aria-hidden="true" />
                        Retry DEMO card checkout
                      </Button>
                      {booking.canCancel && (
                        <Button size="sm" variant="ghost" className="text-danger hover:bg-danger-soft" onClick={() => setCancelOpen(true)}>
                          Cancel booking
                        </Button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div role="status" className="flex flex-col gap-3 border-b border-info/25 bg-info-soft px-5 py-4 text-sm text-info sm:px-6">
                    <div className="flex flex-wrap items-center gap-2">
                      <DemoBadge />
                      <strong>Simulated Stripe test-mode checkout</strong>
                    </div>
                    <p className="text-xs leading-relaxed text-ink-2">
                      Simulated gateway only: no real card numbers are collected, stored, or charged. Trigger a signed test webhook event below to test payment confirmation or card decline handling.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" loading={simulateCheckout.isPending} onClick={() => simulateCheckout.mutate('succeeded')}>
                        <CreditCard className="size-3.5" aria-hidden="true" />
                        Simulate payment succeeded (DEMO)
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-danger hover:bg-danger-soft"
                        loading={simulateCheckout.isPending}
                        onClick={() => simulateCheckout.mutate('failed')}
                      >
                        Simulate card declined (DEMO)
                      </Button>
                    </div>
                  </div>
                )
              )}

              {booking.status === 'pending_payment' && booking.paymentMethod !== 'stripe_card' && (
                <div role="status" className="border-b border-warn/25 bg-warn-soft px-5 py-3.5 text-sm text-warn sm:px-6">
                  <strong>No payment method selected.</strong> This reservation is holding your spot without a linked Card, Cash, or PayID checkout. Cancel and rebook to choose a payment method.
                </div>
              )}

              {needsManualInstructions && manualInstructionsQuery.data && (
                <div role="status" className="flex flex-col gap-2 border-b border-warn/25 bg-warn-soft px-5 py-4 text-sm text-ink sm:px-6">
                  <p className="font-semibold text-warn">
                    {manualInstructionsQuery.data.method === 'payid' ? 'PayID payment instructions' : 'Cash payment instructions'}
                  </p>
                  {manualInstructionsQuery.data.method === 'payid' ? (
                    <div className="flex flex-col gap-1 text-xs text-ink-2">
                      <p>
                        <strong>Account name:</strong> {manualInstructionsQuery.data.payidAccountName}
                      </p>
                      <p>
                        <strong>PayID ({manualInstructionsQuery.data.payidIdentifierType}):</strong>{' '}
                        <span className="font-mono">{manualInstructionsQuery.data.payidIdentifier}</span>
                      </p>
                      <p>
                        <strong>Reference:</strong> <span className="font-mono">{manualInstructionsQuery.data.bookingReference}</span>
                      </p>
                      {manualInstructionsQuery.data.payidInstructions && <p>{manualInstructionsQuery.data.payidInstructions}</p>}
                    </div>
                  ) : (
                    <div className="flex flex-col gap-1 text-xs text-ink-2">
                      <p>
                        <strong>Reference:</strong> <span className="font-mono">{manualInstructionsQuery.data.bookingReference}</span>
                      </p>
                      <p>{manualInstructionsQuery.data.cashInstructions}</p>
                    </div>
                  )}
                  <p className="text-[11px] text-ink-3">{manualInstructionsQuery.data.note}</p>
                </div>
              )}

              {booking.status === 'cancelled' && (
                <div role="status" className="flex flex-col gap-1 border-b border-danger/20 bg-danger-soft px-5 py-3.5 text-sm text-danger sm:px-6">
                  {booking.cancellationReason && (
                    <p>
                      <strong>Cancellation reason:</strong> {booking.cancellationReason}
                    </p>
                  )}
                  {booking.creditOutcome === 'forfeited_late_cancel' ? (
                    <p>
                      <strong>Class credit outcome:</strong> Forfeited under the host&apos;s late-cancellation policy. No refund or credit return was issued automatically.
                    </p>
                  ) : booking.creditOutcome === 'held_no_auto_restore' ? (
                    <p>
                      <strong>Class credit outcome:</strong>{' '}
                      {booking.lateCancelCutoffMinutes !== null
                        ? "Cancelled outside the host's late-cancel cutoff. Credits are "
                        : 'Credits are '}
                      <strong>not</strong> automatically restored and no refund was issued automatically.
                    </p>
                  ) : (
                    <p>No refund was issued automatically. Contact the host if you have a payment or policy question.</p>
                  )}
                </div>
              )}

              <dl className="grid gap-4 px-5 py-5 sm:grid-cols-2 sm:px-6">
                <div className="flex items-start gap-2.5 text-sm">
                  <CalendarDays className="mt-0.5 size-4 shrink-0 text-[var(--host)]" aria-hidden="true" />
                  <div>
                    <dt className="sr-only">Date and time</dt>
                    <dd className="font-medium text-ink">
                      {formatDayInZone(booking.startsAt, booking.timezone)} · {formatTimeInZone(booking.startsAt, booking.timezone)} ({tzShort})
                    </dd>
                    <dd className="text-xs text-ink-3">
                      {durationLabel(durationMinutes)} · {booking.timezone}
                    </dd>
                  </div>
                </div>
                <div className="flex items-start gap-2.5 text-sm">
                  <MapPin className="mt-0.5 size-4 shrink-0 text-[var(--host)]" aria-hidden="true" />
                  <div>
                    <dt className="sr-only">Location</dt>
                    <dd className="font-medium text-ink">{booking.location || [booking.suburb, booking.city].filter(Boolean).join(', ') || 'Location TBA'}</dd>
                  </div>
                </div>
              </dl>
            </Card>

            <Card className="print:break-inside-avoid print:border-line-strong print:shadow-none">
              <CardHeader title="Summary" description="Snapshot of what you selected at booking time." />
              <div className="p-5 sm:p-6">
                <ul className="divide-y divide-line">
                  {booking.items.map((item) => (
                    <li key={item.id} className="flex items-center justify-between gap-4 py-3 text-sm first:pt-0">
                      <div className="min-w-0">
                        <p className="font-medium text-ink">{item.label}</p>
                        <p className="text-xs text-ink-3">
                          {item.settlementMethod === 'class_credit'
                            ? 'Existing class pass redemption'
                            : `${item.quantity} × ${formatMoneyCents(item.unitPriceCents, item.currency)}`}
                        </p>
                      </div>
                      <p className="font-semibold text-ink tabular-nums">
                        {item.settlementMethod === 'class_credit'
                          ? `${item.creditCostSnapshot ?? 1} ${(item.creditCostSnapshot ?? 1) === 1 ? 'credit' : 'credits'}`
                          : formatMoneyCents(item.lineTotalCents, item.currency)}
                      </p>
                    </li>
                  ))}
                </ul>
                <div className="mt-2 flex flex-col gap-1.5 border-t border-line pt-4">
                  {booking.targetKind === 'event' && (booking.hostDiscountCents || booking.platformDiscountCents) ? (
                    <>
                      <div className="flex justify-between text-xs text-ink-2">
                        <span>Subtotal</span>
                        <span className="tabular-nums">{formatMoneyCents(booking.subtotalCents ?? booking.totalCents, booking.currency)}</span>
                      </div>
                      <div className="flex justify-between text-xs text-success">
                        <span>
                          Discount {booking.discountCode ? `(${booking.discountCode})` : ''}
                        </span>
                        <span className="tabular-nums">
                          -{formatMoneyCents((booking.hostDiscountCents ?? 0) + (booking.platformDiscountCents ?? 0), booking.currency)}
                        </span>
                      </div>
                    </>
                  ) : null}
                  {booking.targetKind === 'event' && (booking.platformFeeCents ?? 0) > 0 && (
                    <div className="flex justify-between text-xs text-ink-3">
                      <span>Joinio Event fee (host-side{booking.paymentMethod === 'cash' || booking.paymentMethod === 'payid' ? ', accrued separately' : ''})</span>
                      <span className="tabular-nums">{formatMoneyCents(booking.platformFeeCents ?? 0, booking.currency)}</span>
                    </div>
                  )}
                  <div className="flex items-baseline justify-between pt-1">
                    <span className="text-sm font-medium text-ink-2">Total</span>
                    <span className="font-display text-2xl font-semibold text-ink tabular-nums">
                      {booking.usesClassPass
                        ? `${booking.creditsUsed} ${booking.creditsUsed === 1 ? 'credit' : 'credits'}`
                        : formatMoneyCents(booking.totalCents, booking.currency)}
                    </span>
                  </div>
                  {booking.feeDisclosure && !booking.usesClassPass && (
                    <p className="mt-2 text-[11px] leading-relaxed text-ink-3">{booking.feeDisclosure}</p>
                  )}
                </div>
              </div>
            </Card>

            {(booking.paymentId || (booking.refunds && booking.refunds.length > 0)) && (
              <Card className="print:hidden">
                <CardHeader
                  title="Payment & refund activity"
                  description="Live snapshot of payment and refund records linked to this booking."
                />
                <div className="flex flex-col gap-3 p-5 text-sm sm:p-6">
                  {booking.paymentId && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-paper px-4 py-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-ink">
                            {booking.paymentMethod ? PAYMENT_METHOD_LABELS[booking.paymentMethod] : 'Payment'}
                          </span>
                          {booking.paymentMethod === 'stripe_card' && <DemoBadge className="h-5 px-2 text-[10px]" />}
                          <PaymentStatusBadge status={booking.paymentStatus} />
                        </div>
                        <p className="mt-1 text-xs text-ink-3">
                          {booking.stripePaymentIntentId ? `${booking.stripePaymentIntentId} · ` : ''}
                          {booking.paymentConfirmedAt
                            ? `Confirmed ${formatDayInZone(booking.paymentConfirmedAt, booking.timezone)} at ${formatTimeInZone(booking.paymentConfirmedAt, booking.timezone)}`
                            : booking.paymentFailureReason
                              ? booking.paymentFailureReason
                              : 'Awaiting completion'}
                        </p>
                      </div>
                      <span className="font-semibold text-ink tabular-nums">
                        {formatMoneyCents(booking.totalCents, booking.currency)}
                      </span>
                    </div>
                  )}

                  {booking.refunds && booking.refunds.length > 0 && (
                    <ul className="flex flex-col gap-2">
                      {booking.refunds.map((rf) => (
                        <li key={rf.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line px-4 py-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <RefundStatusBadge status={rf.status} />
                              {rf.isSimulatedDemo && <DemoBadge className="h-5 px-2 text-[10px]" />}
                              <span className="text-xs font-medium text-ink-2">{REFUND_REASON_LABELS[rf.reason]}</span>
                            </div>
                            {(rf.stripeRefundId || rf.failureReason) && (
                              <p className="mt-1 text-xs text-ink-3">
                                {rf.stripeRefundId ? `${rf.stripeRefundId} ` : ''}
                                {rf.failureReason ? `· ${rf.failureReason}` : ''}
                              </p>
                            )}
                          </div>
                          <span className="font-semibold text-ink tabular-nums">
                            {formatMoneyCents(rf.amountCents, rf.currency)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </Card>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
              <ButtonLink to="/explore" variant="secondary">
                Explore more activities
              </ButtonLink>
              {booking.canCancel && (
                <Button variant="ghost" className="text-danger hover:bg-danger-soft" onClick={() => setCancelOpen(true)}>
                  Cancel booking
                </Button>
              )}
            </div>
          </div>

          <Dialog
            open={cancelOpen}
            onClose={() => {
              if (cancel.isPending) return;
              setCancelOpen(false);
              setCancelError(null);
            }}
            title="Cancel this booking?"
            description="Your reserved spots or tickets will be released back to availability immediately."
            footer={
              <>
                <Button variant="ghost" disabled={cancel.isPending} onClick={() => setCancelOpen(false)}>
                  Keep booking
                </Button>
                <Button variant="danger" loading={cancel.isPending} onClick={() => cancel.mutate()}>
                  Confirm cancellation
                </Button>
              </>
            }
          >
            <div className="flex flex-col gap-4">
              {(booking.cancellationPolicySummary || booking.usesClassPass) && (
                <div className="rounded-xl border border-warn/25 bg-warn-soft px-3.5 py-3 text-xs leading-relaxed text-warn">
                  {booking.cancellationPolicySummary && (
                    <p>
                      <strong>Host policy:</strong> {booking.cancellationPolicySummary}
                    </p>
                  )}
                  {booking.usesClassPass && booking.lateCancelCutoffMinutes !== null && booking.lateCancelForfeitsCredit && (
                    <p className="mt-1">
                      {booking.isPastCancellationCutoff
                        ? 'You are inside the late-cancellation window — cancelling forfeits the redeemed class credit.'
                        : 'You are outside the late-cancellation window. Credits are not restored automatically.'}
                    </p>
                  )}
                  <p className="mt-1">
                    Cancelling does <strong>not</strong> automatically issue refunds or restore class credits.
                  </p>
                </div>
              )}
              {!booking.cancellationPolicySummary && !booking.usesClassPass && (
                <p className="rounded-xl bg-paper px-3.5 py-2.5 text-xs text-ink-2">
                  Cancelling releases your reservation immediately. No refunds are issued automatically.
                </p>
              )}
              <FormError message={cancelError} />
              <TextField
                label="Reason"
                optional
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Change of plans"
              />
            </div>
          </Dialog>
        </div>
      ) : null}
    </Page>
  );
}

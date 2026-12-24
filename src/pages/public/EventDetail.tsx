import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowLeft, Banknote, CalendarDays, Clock, CreditCard, MapPin, Minus, Plus, Tag, Ticket, UserRound } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useAuth } from '../../auth/AuthProvider';
import { PublicHeader } from '../../components/layout/PublicHeader';
import { ErrorState } from '../../components/StateViews';
import { HostMark } from '../../components/ui/Avatar';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardHeader } from '../../components/ui/Card';
import { FormError, TextField } from '../../components/ui/Field';
import { Skeleton } from '../../components/ui/Spinner';
import { useToast } from '../../components/ui/Toast';
import { api, errorMessage, type PaymentMethod, type PublicTicketTypeView } from '../../lib/backend';
import { cx } from '../../lib/cx';
import { durationLabel, initials } from '../../lib/format';
import { hostVars } from '../../lib/hostColors';
import { STRIPE_FEE_DISCLOSURE } from '../../lib/pricing';
import { usePublicEvent, useRefreshAll } from '../../lib/queries';
import { formatDayInZone, formatMoneyCents, formatTimeInZone, getZoneShortName } from '../../lib/timezone';

function ticketStateLabel(tier: PublicTicketTypeView): { label: string; tone: 'success' | 'warn' | 'danger' | 'neutral' } {
  if (tier.saleState === 'upcoming') return { label: 'Sales not open yet', tone: 'warn' };
  if (tier.saleState === 'ended') return { label: 'Sales ended', tone: 'neutral' };
  if (tier.saleState === 'sold_out') return { label: 'Sold out', tone: 'danger' };
  if (tier.spotsRemaining !== null) {
    return {
      label: `${tier.spotsRemaining} ${tier.spotsRemaining === 1 ? 'ticket' : 'tickets'} left`,
      tone: tier.spotsRemaining <= 5 ? 'warn' : 'success',
    };
  }
  return { label: 'Available', tone: 'success' };
}

export default function EventDetail() {
  const { eventId = '' } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const refreshAll = useRefreshAll();
  const query = usePublicEvent(eventId);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [discountInput, setDiscountInput] = useState('');
  const [appliedCode, setAppliedCode] = useState<string>('');
  const [discountError, setDiscountError] = useState<string | null>(null);
  const [selectedMethod, setSelectedMethod] = useState<PaymentMethod | null>(null);
  const [bookingError, setBookingError] = useState<string | null>(null);
  const idempotencyRef = useRef<{ signature: string; key: string } | null>(null);

  useEffect(() => {
    if (query.data) document.title = `${query.data.title} · Joinio`;
    return () => {
      document.title = 'Joinio';
    };
  }, [query.data]);

  const ev = query.data;
  const availableMethods = useMemo<PaymentMethod[]>(() => {
    if (!ev) return [];
    const list: PaymentMethod[] = [];
    if (ev.acceptsStripe && ev.stripeReady) list.push('stripe_card');
    if (ev.acceptsManualPayment && ev.cashEnabled) list.push('cash');
    if (ev.acceptsManualPayment && ev.payidEnabled) list.push('payid');
    return list;
  }, [ev]);

  const effectiveMethod: PaymentMethod | undefined =
    selectedMethod && availableMethods.includes(selectedMethod)
      ? selectedMethod
      : availableMethods[0];

  const selectedLines = useMemo(() => {
    if (!ev) return [];
    return ev.ticketTypes
      .map((tier) => ({ tier, quantity: quantities[tier.id] ?? 0 }))
      .filter((entry) => entry.quantity > 0);
  }, [ev, quantities]);

  const totalQty = selectedLines.reduce((sum, l) => sum + l.quantity, 0);
  const rawTotalCents = selectedLines.reduce((sum, l) => sum + l.tier.effectiveUnitPriceCents * l.quantity, 0);
  const currency = selectedLines[0]?.tier.currency ?? ev?.ticketTypes[0]?.currency ?? 'AUD';
  const exceedsOverall = ev?.spotsRemaining !== null && ev?.spotsRemaining !== undefined && totalQty > ev.spotsRemaining;

  const ticketLineInputs = useMemo(
    () => selectedLines.map((l) => ({ ticketTypeId: l.tier.id, quantity: l.quantity })),
    [selectedLines],
  );

  const previewQuery = useQuery({
    queryKey: ['event-pricing-preview', ev?.id, ticketLineInputs, appliedCode, effectiveMethod ?? 'none', user?.id ?? 'anon'],
    queryFn: () =>
      api.previewEventBookingPricing({
        eventId: ev!.id,
        ticketLines: ticketLineInputs,
        paymentMethod: effectiveMethod,
        discountCode: appliedCode || undefined,
      }),
    enabled: !!ev && ticketLineInputs.length > 0,
    retry: false,
  });

  const preview = previewQuery.data;
  const displayTotalCents = preview ? preview.amountDueCents : rawTotalCents;

  const applyCode = async () => {
    if (!ev || ticketLineInputs.length === 0) {
      setDiscountError('Select at least one ticket before applying a code.');
      return;
    }
    const candidate = discountInput.trim().toUpperCase();
    if (!candidate) {
      setAppliedCode('');
      setDiscountError(null);
      return;
    }
    try {
      await api.previewEventBookingPricing({
        eventId: ev.id,
        ticketLines: ticketLineInputs,
        paymentMethod: effectiveMethod,
        discountCode: candidate,
      });
      setAppliedCode(candidate);
      setDiscountError(null);
    } catch (err) {
      setAppliedCode('');
      setDiscountError(errorMessage(err));
    }
  };

  const setQty = (tier: PublicTicketTypeView, next: number) => {
    setBookingError(null);
    const maxCap = Math.min(
      tier.maxPerOrder ?? 999,
      tier.spotsRemaining ?? 999,
    );
    const clamped = Math.max(0, Math.min(next, maxCap));
    setQuantities((prev) => ({ ...prev, [tier.id]: clamped }));
  };

  const book = useMutation({
    mutationFn: async () => {
      if (!ev) throw new Error('Event unavailable.');
      const methodToUse = displayTotalCents > 0 ? effectiveMethod : undefined;
      const signature = JSON.stringify({
        eventId: ev.id,
        ticketLines: ticketLineInputs,
        discountCode: appliedCode || null,
        paymentMethod: methodToUse ?? null,
      });
      if (!idempotencyRef.current || idempotencyRef.current.signature !== signature) {
        idempotencyRef.current = { signature, key: `evt_${crypto.randomUUID()}` };
      }
      return api.createEventBooking({
        eventId: ev.id,
        ticketLines: ticketLineInputs,
        discountCode: appliedCode || undefined,
        paymentMethod: methodToUse,
        idempotencyKey: idempotencyRef.current.key,
      });
    },
    onSuccess: (booking) => {
      idempotencyRef.current = null;
      refreshAll();
      toast.success(
        booking.status === 'confirmed'
          ? `Booking confirmed (${booking.bookingReference}).`
          : booking.status === 'awaiting_manual_confirmation'
            ? `Booking reserved (${booking.bookingReference}). Follow the payment instructions.`
            : `Reservation created (${booking.bookingReference}). Complete payment to confirm.`,
      );
      navigate(`/bookings/${booking.id}`, { replace: false });
    },
    onError: (err) => {
      setBookingError(errorMessage(err));
    },
  });

  const handleBookClick = () => {
    if (!ev) return;
    if (!user) {
      navigate(`/signin?next=${encodeURIComponent(`/events/${ev.id}?book=1`)}`);
      return;
    }
    if (selectedLines.length === 0) {
      setBookingError('Select at least one ticket to continue.');
      return;
    }
    if (exceedsOverall) {
      setBookingError(`Only ${ev.spotsRemaining} spots remain across all ticket types.`);
      return;
    }
    setBookingError(null);
    book.mutate();
  };

  const place = ev ? [ev.venueName, ev.streetAddress, ev.suburb, ev.city].filter(Boolean).join(', ') : '';
  const durationMinutes = ev ? Math.max(1, Math.round((Date.parse(ev.endsAt) - Date.parse(ev.startsAt)) / 60_000)) : 0;
  const tzShort = ev ? getZoneShortName(ev.startsAt, ev.timezone) : '';

  return (
    <div className="min-h-dvh">
      <PublicHeader next={`/events/${eventId}?book=1`} />
      <main id="main" className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-10">
        <Link to="/explore" className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-2 hover:text-ink">
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back to Explore
        </Link>

        {query.isPending ? (
          <div className="mt-6 grid gap-8 lg:grid-cols-[minmax(0,1fr)_380px]">
            <Skeleton className="h-[460px] !rounded-card" />
            <Skeleton className="h-96 !rounded-card" />
          </div>
        ) : query.isError ? (
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        ) : ev ? (
          <div style={hostVars(ev.host.color)} className="mt-6 grid gap-8 lg:grid-cols-[minmax(0,1fr)_380px]">
            {/* Left column: Hero + details */}
            <div className="flex min-w-0 flex-col gap-6">
              <div className="overflow-hidden rounded-card border border-line bg-surface shadow-card">
                <div className="relative h-60 overflow-hidden bg-[var(--host-soft)] sm:h-80">
                  {ev.coverUrl ? (
                    <img src={ev.coverUrl} alt="" className="size-full object-cover" />
                  ) : (
                    <span
                      aria-hidden="true"
                      className="grid size-full place-items-center font-display text-7xl font-bold text-[var(--host)]/25"
                    >
                      {initials(ev.title)}
                    </span>
                  )}
                  <div className="absolute top-4 left-4 flex flex-wrap gap-2">
                    <Badge tone="ink">Event</Badge>
                    <Badge tone="neutral">{ev.category.name}</Badge>
                    {ev.isSoldOut && <Badge tone="danger">Sold out</Badge>}
                  </div>
                </div>

                <div className="p-5 sm:p-7">
                  <Link
                    to={`/h/${ev.host.handle}`}
                    viewTransition
                    className="inline-flex items-center gap-2.5 rounded-full border border-line bg-paper/60 py-1 pr-3.5 pl-1 text-sm font-medium text-ink transition-colors hover:border-[var(--host)]/50"
                  >
                    <HostMark name={ev.host.name} logoUrl={ev.host.logoUrl} color={ev.host.color} size="xs" />
                    <span>{ev.host.name}</span>
                  </Link>

                  <h1 className="mt-4 text-3xl sm:text-5xl">{ev.title}</h1>

                  <dl className="mt-6 grid gap-4 border-y border-line py-5 sm:grid-cols-2">
                    <div className="flex items-start gap-3">
                      <CalendarDays className="mt-0.5 size-4 shrink-0 text-[var(--host)]" aria-hidden="true" />
                      <div>
                        <dt className="text-xs font-semibold tracking-wide text-ink-3 uppercase">Date & time</dt>
                        <dd className="mt-0.5 text-sm font-medium text-ink">
                          {formatDayInZone(ev.startsAt, ev.timezone)} · {formatTimeInZone(ev.startsAt, ev.timezone)} – {formatTimeInZone(ev.endsAt, ev.timezone)} ({tzShort})
                        </dd>
                        <dd className="mt-0.5 flex items-center gap-1 text-xs text-ink-3">
                          <Clock className="size-3" aria-hidden="true" />
                          {durationLabel(durationMinutes)} · {ev.timezone}
                        </dd>
                      </div>
                    </div>

                    <div className="flex items-start gap-3">
                      <MapPin className="mt-0.5 size-4 shrink-0 text-[var(--host)]" aria-hidden="true" />
                      <div>
                        <dt className="text-xs font-semibold tracking-wide text-ink-3 uppercase">Location</dt>
                        <dd className="mt-0.5 text-sm font-medium text-ink">{place || 'Location TBA'}</dd>
                      </div>
                    </div>

                    <div className="flex items-start gap-3">
                      <UserRound className="mt-0.5 size-4 shrink-0 text-[var(--host)]" aria-hidden="true" />
                      <div>
                        <dt className="text-xs font-semibold tracking-wide text-ink-3 uppercase">Organiser</dt>
                        <dd className="mt-0.5 text-sm font-medium text-ink">{ev.organizerName}</dd>
                      </div>
                    </div>

                    <div className="flex items-start gap-3">
                      <Ticket className="mt-0.5 size-4 shrink-0 text-[var(--host)]" aria-hidden="true" />
                      <div>
                        <dt className="text-xs font-semibold tracking-wide text-ink-3 uppercase">Overall availability</dt>
                        <dd className="mt-0.5 text-sm font-medium text-ink">
                          {ev.spotsRemaining === null
                            ? 'Unlimited capacity'
                            : ev.spotsRemaining === 0
                              ? 'Sold out'
                              : `${ev.spotsRemaining} of ${ev.overallCapacity} spots remaining`}
                        </dd>
                      </div>
                    </div>
                  </dl>

                  {ev.description && (
                    <section className="mt-6" aria-labelledby="event-about">
                      <h2 id="event-about" className="text-xl">
                        About this event
                      </h2>
                      <p className="mt-2 whitespace-pre-line text-[15px] leading-relaxed text-ink-2">{ev.description}</p>
                    </section>
                  )}
                </div>
              </div>
            </div>

            {/* Right column: Ticket selection & booking */}
            <aside className="self-start lg:sticky lg:top-24" aria-label="Ticket selection">
              <Card>
                <CardHeader
                  title="Select tickets"
                  description={
                    ev.hasEnded
                      ? 'This event has ended.'
                      : ev.hasStarted
                        ? 'This event has already started.'
                        : 'Choose your ticket quantities below.'
                  }
                />
                <div className="flex flex-col gap-4 p-5 sm:p-6">
                  {bookingError && <FormError message={bookingError} />}

                  {ev.ticketTypes.length === 0 ? (
                    <p className="rounded-2xl border border-dashed border-line-strong px-4 py-6 text-center text-sm text-ink-3">
                      No active ticket types are available right now.
                    </p>
                  ) : (
                    <ul className="flex flex-col gap-3">
                      {ev.ticketTypes.map((tier) => {
                        const qty = quantities[tier.id] ?? 0;
                        const state = ticketStateLabel(tier);
                        const disabled = ev.hasStarted || ev.hasEnded || !tier.onSale;
                        const canIncrement =
                          !disabled &&
                          (tier.maxPerOrder === null || qty < tier.maxPerOrder) &&
                          (tier.spotsRemaining === null || qty < tier.spotsRemaining) &&
                          (ev.spotsRemaining === null || totalQty < ev.spotsRemaining);

                        return (
                          <li key={tier.id} className={cx('rounded-2xl border p-4 transition-colors', qty > 0 ? 'border-[var(--host)] bg-[var(--host-soft)]/50' : 'border-line bg-paper/40')}>
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <p className="font-semibold text-ink">{tier.name}</p>
                                {tier.earlyBirdActive && tier.earlyBirdPriceCents !== null ? (
                                  <div className="mt-0.5 flex flex-wrap items-center gap-2">
                                    <span className="text-sm font-semibold text-ink">
                                      {formatMoneyCents(tier.earlyBirdPriceCents, tier.currency)}
                                    </span>
                                    <span className="text-xs text-ink-3 line-through">
                                      {formatMoneyCents(tier.priceCents, tier.currency)}
                                    </span>
                                    <Badge tone="info">Early Bird</Badge>
                                  </div>
                                ) : (
                                  <p className="mt-0.5 text-sm font-medium text-ink">
                                    {formatMoneyCents(tier.priceCents, tier.currency)}
                                  </p>
                                )}
                                {tier.earlyBirdActive && (tier.earlyBirdEndsAt || tier.earlyBirdRemaining !== null) && (
                                  <p className="mt-1 text-[11px] text-info">
                                    {tier.earlyBirdRemaining !== null ? `${tier.earlyBirdRemaining} left at Early Bird price` : 'Early Bird active'}
                                    {tier.earlyBirdEndsAt ? ` · ends ${formatDayInZone(tier.earlyBirdEndsAt, ev.timezone)}` : ''}
                                  </p>
                                )}
                              </div>
                              <Badge tone={state.tone}>{state.label}</Badge>
                            </div>
                            {tier.description && <p className="mt-2 text-xs text-ink-2">{tier.description}</p>}
                            <div className="mt-3 flex items-center justify-between gap-3">
                              <span className="text-xs text-ink-3">
                                Min {tier.minPerOrder}
                                {tier.maxPerOrder !== null ? ` · Max ${tier.maxPerOrder}` : ''}
                              </span>
                              <div className="inline-flex items-center gap-2 rounded-full border border-line-strong bg-surface p-0.5">
                                <button
                                  type="button"
                                  aria-label={`Decrease ${tier.name} quantity`}
                                  disabled={disabled || qty === 0}
                                  onClick={() => setQty(tier, qty > tier.minPerOrder ? qty - 1 : 0)}
                                  className="grid size-7 place-items-center rounded-full text-ink transition-colors hover:bg-paper disabled:opacity-40"
                                >
                                  <Minus className="size-3.5" aria-hidden="true" />
                                </button>
                                <span className="min-w-5 text-center text-sm font-semibold tabular-nums" aria-live="polite">
                                  {qty}
                                </span>
                                <button
                                  type="button"
                                  aria-label={`Increase ${tier.name} quantity`}
                                  disabled={!canIncrement}
                                  onClick={() => setQty(tier, qty === 0 ? tier.minPerOrder : qty + 1)}
                                  className="grid size-7 place-items-center rounded-full text-ink transition-colors hover:bg-paper disabled:opacity-40"
                                >
                                  <Plus className="size-3.5" aria-hidden="true" />
                                </button>
                              </div>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}

                  {totalQty > 0 && rawTotalCents > 0 && (
                    <div className="flex flex-col gap-3 border-t border-line pt-4">
                      <div className="flex flex-col gap-1.5">
                        <div className="flex items-end gap-2">
                          <div className="flex-1">
                            <TextField
                              label="Discount code"
                              optional
                              value={discountInput}
                              onChange={(e) => setDiscountInput(e.target.value.toUpperCase())}
                              placeholder="CLAY10 or JOINIO5"
                              error={discountError}
                            />
                          </div>
                          <Button type="button" variant="secondary" size="md" onClick={applyCode}>
                            <Tag className="size-3.5" aria-hidden="true" />
                            Apply
                          </Button>
                        </div>
                        {appliedCode && preview?.discountCode === appliedCode && (
                          <p className="flex items-center justify-between text-xs text-success">
                            <span>
                              Applied <strong>{appliedCode}</strong> ({preview.discountFundingSource === 'platform' ? 'Platform-funded' : 'Host-funded'})
                            </span>
                            <button
                              type="button"
                              className="underline hover:text-ink"
                              onClick={() => {
                                setAppliedCode('');
                                setDiscountInput('');
                                setDiscountError(null);
                              }}
                            >
                              Remove
                            </button>
                          </p>
                        )}
                      </div>

                      {displayTotalCents > 0 && (
                        <fieldset className="flex flex-col gap-2">
                          <legend className="text-sm font-medium text-ink">Payment method</legend>
                          {availableMethods.length === 0 ? (
                            <p className="rounded-xl bg-warn-soft px-3 py-2 text-xs text-warn">
                              Online and manual payment methods are not yet enabled for this event. Confirming reserves your tickets as <strong>Pending payment</strong>.
                            </p>
                          ) : (
                            <div className="flex flex-col gap-2">
                              {availableMethods.includes('stripe_card') && (
                                <label className={cx('flex cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2.5 text-sm', effectiveMethod === 'stripe_card' ? 'border-[var(--host)] bg-[var(--host-soft)]/50' : 'border-line')}>
                                  <input
                                    type="radio"
                                    name="paymentMethod"
                                    checked={effectiveMethod === 'stripe_card'}
                                    onChange={() => setSelectedMethod('stripe_card')}
                                    className="accent-ink"
                                  />
                                  <CreditCard className="size-4 text-ink-2" aria-hidden="true" />
                                  <span className="font-medium text-ink">Card (Stripe test mode)</span>
                                </label>
                              )}
                              {availableMethods.includes('cash') && (
                                <label className={cx('flex cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2.5 text-sm', effectiveMethod === 'cash' ? 'border-[var(--host)] bg-[var(--host-soft)]/50' : 'border-line')}>
                                  <input
                                    type="radio"
                                    name="paymentMethod"
                                    checked={effectiveMethod === 'cash'}
                                    onChange={() => setSelectedMethod('cash')}
                                    className="accent-ink"
                                  />
                                  <Banknote className="size-4 text-ink-2" aria-hidden="true" />
                                  <span className="font-medium text-ink">Cash (manual confirmation)</span>
                                </label>
                              )}
                              {availableMethods.includes('payid') && (
                                <label className={cx('flex cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2.5 text-sm', effectiveMethod === 'payid' ? 'border-[var(--host)] bg-[var(--host-soft)]/50' : 'border-line')}>
                                  <input
                                    type="radio"
                                    name="paymentMethod"
                                    checked={effectiveMethod === 'payid'}
                                    onChange={() => setSelectedMethod('payid')}
                                    className="accent-ink"
                                  />
                                  <Banknote className="size-4 text-ink-2" aria-hidden="true" />
                                  <span className="font-medium text-ink">PayID (manual confirmation)</span>
                                </label>
                              )}
                            </div>
                          )}
                        </fieldset>
                      )}
                    </div>
                  )}

                  <div className="border-t border-line pt-4">
                    {preview && totalQty > 0 && (
                      <div className="mb-3 flex flex-col gap-1 text-xs text-ink-2">
                        <div className="flex justify-between">
                          <span>Subtotal</span>
                          <span className="tabular-nums">{formatMoneyCents(preview.grossSubtotalCents, preview.currency)}</span>
                        </div>
                        {preview.totalDiscountCents > 0 && (
                          <div className="flex justify-between text-success">
                            <span>Discount ({preview.discountCode})</span>
                            <span className="tabular-nums">-{formatMoneyCents(preview.totalDiscountCents, preview.currency)}</span>
                          </div>
                        )}
                        <div className="flex justify-between text-ink-3">
                          <span>Joinio Event fee (host-side)</span>
                          <span className="tabular-nums">
                            {preview.platformFeeCents === 0 ? '$0.00' : formatMoneyCents(preview.platformFeeCents, preview.currency)}
                          </span>
                        </div>
                      </div>
                    )}
                    <div className="flex items-baseline justify-between text-sm">
                      <span className="text-ink-2">
                        {totalQty} {totalQty === 1 ? 'ticket' : 'tickets'} selected
                      </span>
                      <span className="font-display text-2xl font-semibold text-ink tabular-nums">
                        {totalQty === 0 ? '—' : formatMoneyCents(displayTotalCents, currency)}
                      </span>
                    </div>
                    {preview?.hasZeroNetDecisionBlock && (
                      <p className="mt-2 rounded-xl bg-danger-soft px-3 py-2 text-xs text-danger">
                        100% discounts on paid Event tickets are paused pending a Product Owner fee decision. Remove the discount code to proceed.
                      </p>
                    )}
                    {totalQty > 0 && rawTotalCents > 0 && (
                      <p className="mt-2 rounded-xl bg-paper px-3 py-2 text-[11px] leading-relaxed text-ink-3">
                        {effectiveMethod === 'cash' || effectiveMethod === 'payid'
                          ? 'Joinio does not deduct platform fees from Cash or PayID payments. Instructions appear after booking and your spot stays awaiting confirmation until the host marks it paid.'
                          : `${STRIPE_FEE_DISCLOSURE} AUD Event fee schedule: $0.00 free, $0.15 up to $5.00, $0.50 above $5.00 per ticket.`}
                      </p>
                    )}
                    {exceedsOverall && (
                      <p className="mt-2 text-xs font-medium text-danger">
                        Selection exceeds the remaining overall capacity ({ev.spotsRemaining}).
                      </p>
                    )}
                  </div>

                  <Button
                    block
                    size="lg"
                    variant="accent"
                    loading={book.isPending}
                    disabled={
                      ev.hasStarted ||
                      ev.hasEnded ||
                      ev.isSoldOut ||
                      ev.ticketTypes.length === 0 ||
                      (!!user && (totalQty === 0 || exceedsOverall || !!preview?.hasZeroNetDecisionBlock))
                    }
                    onClick={handleBookClick}
                  >
                    {!user
                      ? 'Sign in to book'
                      : totalQty === 0
                        ? 'Select tickets'
                        : displayTotalCents === 0
                          ? `Confirm free booking (${totalQty})`
                          : effectiveMethod === 'stripe_card'
                            ? 'Book & pay with Stripe (test mode)'
                            : effectiveMethod === 'cash'
                              ? 'Book & pay by Cash'
                              : effectiveMethod === 'payid'
                                ? 'Book & pay by PayID'
                                : 'Reserve tickets · pending payment'}
                  </Button>
                </div>
              </Card>
            </aside>
          </div>
        ) : null}
      </main>
    </div>
  );
}

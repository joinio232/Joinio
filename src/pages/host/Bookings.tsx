import { useMutation } from '@tanstack/react-query';
import {
  CalendarCheck,
  CheckCircle2,
  ClipboardCheck,
  Clock3,
  Eye,
  MinusCircle,
  Search,
  ShieldAlert,
  Ticket,
  UserX,
} from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ErrorState, NoPermissionPanel } from '../../components/StateViews';
import {
  AttendanceStatusBadge,
  Badge,
  BookingStatusBadge,
  PaymentStatusBadge,
} from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardHeader } from '../../components/ui/Card';
import { Dialog } from '../../components/ui/Dialog';
import { FormError, TextField } from '../../components/ui/Field';
import { Select } from '../../components/ui/Select';
import { Skeleton } from '../../components/ui/Spinner';
import { useToast } from '../../components/ui/Toast';
import {
  api,
  errorMessage,
  type AttendanceStatus,
  type BookingPaymentStatus,
  type BookingStatus,
  type HostBookingView,
  type HostClassPassView,
} from '../../lib/backend';
import { cx } from '../../lib/cx';
import { CREDIT_LEDGER_ENTRY_LABELS, PAYMENT_METHOD_LABELS } from '../../lib/labels';
import {
  useHostBookings,
  useHostClassPasses,
  useHostClassSeries,
  useHostEvents,
  useRefreshAll,
  useWorkspace,
} from '../../lib/queries';
import { formatCurrencyCents, formatDayInZone, formatTimeInZone } from '../../lib/timezone';

type BookingsTab = 'roster' | 'passes';

function AttendanceControls({
  booking,
  canRecordAttendance,
  onMark,
  pendingId,
}: {
  booking: HostBookingView;
  canRecordAttendance: boolean;
  onMark: (booking: HostBookingView, status: Exclude<AttendanceStatus, 'not_applicable'>, checkedInCount?: number) => void;
  pendingId: string | null;
}) {
  const [countStr, setCountStr] = useState(String(booking.checkedInCount > 0 ? booking.checkedInCount : booking.totalQuantity));

  if (booking.attendanceTrackingMode === 'disabled') {
    return <span className="text-xs text-ink-3">Tracking disabled for activity</span>;
  }
  if (booking.status !== 'confirmed') {
    return <span className="text-xs text-ink-3">Confirmed bookings only</span>;
  }
  if (!canRecordAttendance) {
    return <span className="text-xs text-ink-3">Read-only</span>;
  }

  const busy = pendingId === booking.id;
  const maxQty = Math.max(1, booking.totalQuantity);
  const parsedCount = Number(countStr);
  const validCount = Number.isInteger(parsedCount) && parsedCount >= 1 && parsedCount <= maxQty ? parsedCount : maxQty;

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {maxQty > 1 && (
        <label className="inline-flex items-center gap-1 text-xs text-ink-2">
          <span>Count:</span>
          <input
            type="number"
            min={1}
            max={maxQty}
            value={countStr}
            disabled={busy}
            onChange={(e) => setCountStr(e.target.value)}
            aria-label={`Attended count for ${booking.bookingReference}`}
            className="h-7 w-14 rounded-lg border border-line bg-paper px-1.5 text-xs text-ink"
          />
        </label>
      )}
      <Button
        size="sm"
        variant={booking.attendanceStatus === 'checked_in' ? 'primary' : 'secondary'}
        disabled={busy}
        onClick={() => onMark(booking, 'checked_in', validCount)}
      >
        <CheckCircle2 className="size-3.5" aria-hidden="true" />
        Attended
      </Button>
      <Button
        size="sm"
        variant={booking.attendanceStatus === 'no_show' ? 'danger' : 'ghost'}
        disabled={busy}
        onClick={() => onMark(booking, 'no_show')}
      >
        <UserX className="size-3.5" aria-hidden="true" />
        No-show
      </Button>
      <Button
        size="sm"
        variant={booking.attendanceStatus === 'excused' ? 'secondary' : 'ghost'}
        disabled={busy}
        onClick={() => onMark(booking, 'excused')}
      >
        <Clock3 className="size-3.5" aria-hidden="true" />
        Excused
      </Button>
      {booking.attendanceStatus !== 'unrecorded' && (
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => onMark(booking, 'unrecorded')}
        >
          <MinusCircle className="size-3.5" aria-hidden="true" />
          Reset
        </Button>
      )}
    </div>
  );
}

function AdjustPassDialog({
  hostId,
  pass,
  onClose,
}: {
  hostId: string;
  pass: HostClassPassView | null;
  onClose: () => void;
}) {
  const toast = useToast();
  const refreshAll = useRefreshAll();
  const [deltaStr, setDeltaStr] = useState('1');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDeltaStr('1');
    setReason('');
    setError(null);
  }, [pass?.id]);

  const adjust = useMutation({
    mutationFn: () => {
      const delta = Number(deltaStr);
      if (!Number.isInteger(delta) || delta === 0) {
        throw new Error('Enter a whole number adjustment (e.g. +1 or -1).');
      }
      return api.adjustHostClassPassCredits(hostId, pass!.id, {
        creditsDelta: delta,
        reason,
      });
    },
    onSuccess: (updated) => {
      toast.success(`Updated ${updated.participantName}'s credits to ${updated.creditsRemaining}/${updated.creditsGranted}.`);
      refreshAll();
      onClose();
    },
    onError: (err) => setError(errorMessage(err)),
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    adjust.mutate();
  };

  return (
    <Dialog
      open={!!pass}
      onClose={onClose}
      title={pass ? `Adjust Class Pass · ${pass.participantName}` : 'Adjust Class Pass'}
      description="Manual credit adjustments are logged to the immutable credit ledger within [0, granted]."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={adjust.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="adjust-pass-form" loading={adjust.isPending}>
            Save adjustment
          </Button>
        </>
      }
    >
      {pass && (
        <form id="adjust-pass-form" onSubmit={handleSubmit} className="flex flex-col gap-4">
          <FormError message={error} />
          <div className="rounded-xl bg-paper px-3.5 py-3 text-sm">
            <p className="font-medium text-ink">{pass.passTitle}</p>
            <p className="text-xs text-ink-3">
              Current balance: {pass.creditsRemaining} of {pass.creditsGranted} credits remaining
            </p>
          </div>
          <TextField
            label="Credit delta (+ or -)"
            type="number"
            value={deltaStr}
            onChange={(e) => setDeltaStr(e.target.value)}
            hint="Use positive numbers to add credits (up to granted cap) or negative numbers to deduct."
          />
          <TextField
            label="Adjustment reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Manual goodwill session credit correction"
            maxLength={300}
          />
        </form>
      )}
    </Dialog>
  );
}

export default function Bookings() {
  const { host, permissions } = useWorkspace();
  const [searchParams, setSearchParams] = useSearchParams();
  const toast = useToast();
  const refreshAll = useRefreshAll();

  const canViewBookings = permissions.includes('bookings.view');
  const canRecordAttendance = permissions.includes('attendance.record');
  const canManagePasses = permissions.includes('passes.manage');
  const canSeeTab = canViewBookings || canManagePasses;

  const initialTab: BookingsTab =
    searchParams.get('tab') === 'passes' || (!canViewBookings && canManagePasses) ? 'passes' : 'roster';
  const [tab, setTab] = useState<BookingsTab>(initialTab);

  const [targetKind, setTargetKind] = useState<'all' | 'event' | 'class'>('all');
  const [eventId, setEventId] = useState<string>(searchParams.get('eventId') ?? '');
  const [seriesId, setSeriesId] = useState<string>(searchParams.get('seriesId') ?? '');
  const [classSessionId, setClassSessionId] = useState<string>(searchParams.get('sessionId') ?? '');
  const [statusFilter, setStatusFilter] = useState<BookingStatus | 'all'>('all');
  const [paymentStatusFilter, setPaymentStatusFilter] = useState<BookingPaymentStatus | 'all'>('all');
  const [attendanceFilter, setAttendanceFilter] = useState<AttendanceStatus | 'all'>('all');
  const [queryText, setQueryText] = useState('');

  const [selectedBooking, setSelectedBooking] = useState<HostBookingView | null>(null);
  const [adjustingPass, setAdjustingPass] = useState<HostClassPassView | null>(null);
  const [pendingBookingId, setPendingBookingId] = useState<string | null>(null);

  const eventsQuery = useHostEvents(host.id);
  const seriesQuery = useHostClassSeries(host.id);

  const filters = useMemo(
    () => ({
      targetKind,
      eventId: eventId || undefined,
      seriesId: seriesId || undefined,
      classSessionId: classSessionId || undefined,
      status: statusFilter,
      paymentStatus: paymentStatusFilter,
      attendanceStatus: attendanceFilter,
      query: queryText.trim() || undefined,
    }),
    [targetKind, eventId, seriesId, classSessionId, statusFilter, paymentStatusFilter, attendanceFilter, queryText],
  );

  const bookingsQuery = useHostBookings(host.id, filters, canViewBookings);
  const passesQuery = useHostClassPasses(host.id, canViewBookings || canManagePasses);

  const selectedSeries = useMemo(
    () => (seriesQuery.data ?? []).find((s) => s.id === seriesId) ?? null,
    [seriesQuery.data, seriesId],
  );

  const recordAttendance = useMutation({
    mutationFn: ({
      bookingId,
      attendanceStatus,
      checkedInCount,
    }: {
      bookingId: string;
      attendanceStatus: Exclude<AttendanceStatus, 'not_applicable'>;
      checkedInCount?: number;
    }) => {
      setPendingBookingId(bookingId);
      return api.recordBookingAttendance(host.id, bookingId, { attendanceStatus, checkedInCount });
    },
    onSuccess: (updated) => {
      setPendingBookingId(null);
      if (selectedBooking?.id === updated.id) setSelectedBooking(updated);
      toast.success(`Attendance updated for ${updated.bookingReference}.`);
      refreshAll();
    },
    onError: (err) => {
      setPendingBookingId(null);
      toast.error(errorMessage(err));
    },
  });

  if (!canSeeTab) {
    return <NoPermissionPanel what="view booking rosters or Class Passes" />;
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-ink">Bookings & rosters</h2>
          <p className="mt-1 text-sm text-ink-2">
            Inspect participant bookings with booking and payment statuses kept strictly separate, record optional
            attendance, and review Class Passes.
          </p>
        </div>

        {(canViewBookings || canManagePasses) && (
          <div className="flex rounded-full border border-line bg-paper p-1">
            {canViewBookings && (
              <button
                type="button"
                onClick={() => {
                  setTab('roster');
                  setSearchParams((p) => {
                    p.delete('tab');
                    return p;
                  });
                }}
                className={cx(
                  'rounded-full px-4 py-1.5 text-xs font-semibold transition-colors',
                  tab === 'roster' ? 'bg-surface text-ink shadow-xs' : 'text-ink-3 hover:text-ink',
                )}
              >
                Booking rosters ({bookingsQuery.data?.length ?? 0})
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setTab('passes');
                setSearchParams((p) => {
                  p.set('tab', 'passes');
                  return p;
                });
              }}
              className={cx(
                'rounded-full px-4 py-1.5 text-xs font-semibold transition-colors',
                tab === 'passes' ? 'bg-surface text-ink shadow-xs' : 'text-ink-3 hover:text-ink',
              )}
            >
              Class Passes ({passesQuery.data?.length ?? 0})
            </button>
          </div>
        )}
      </div>

      {tab === 'roster' && canViewBookings && (
        <>
          <Card className="p-4 sm:p-5">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" />
                <input
                  type="search"
                  value={queryText}
                  onChange={(e) => setQueryText(e.target.value)}
                  placeholder="Reference, participant, activity…"
                  aria-label="Search bookings"
                  className="h-10 w-full rounded-xl border border-line bg-paper pr-3 pl-9 text-sm text-ink placeholder:text-ink-3"
                />
              </div>

              <Select
                value={targetKind}
                onChange={(v) => {
                  const next = v as 'all' | 'event' | 'class';
                  setTargetKind(next);
                  if (next === 'event') {
                    setSeriesId('');
                    setClassSessionId('');
                  } else if (next === 'class') {
                    setEventId('');
                  }
                }}
                options={[
                  { value: 'all', label: 'All activities (Events & Classes)' },
                  { value: 'event', label: 'Events only' },
                  { value: 'class', label: 'Classes only' },
                ]}
              />

              <Select
                value={statusFilter}
                onChange={(v) => setStatusFilter(v as BookingStatus | 'all')}
                options={[
                  { value: 'all', label: 'All booking statuses' },
                  { value: 'confirmed', label: 'Confirmed' },
                  { value: 'pending_payment', label: 'Pending payment' },
                  { value: 'awaiting_manual_confirmation', label: 'Awaiting manual receipt' },
                  { value: 'cancelled', label: 'Cancelled' },
                  { value: 'expired', label: 'Expired' },
                ]}
              />

              <Select
                value={attendanceFilter}
                onChange={(v) => setAttendanceFilter(v as AttendanceStatus | 'all')}
                options={[
                  { value: 'all', label: 'All attendance states' },
                  { value: 'unrecorded', label: 'Unrecorded' },
                  { value: 'checked_in', label: 'Attended' },
                  { value: 'no_show', label: 'No-show' },
                  { value: 'excused', label: 'Excused' },
                  { value: 'not_applicable', label: 'Not applicable' },
                ]}
              />
            </div>

            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <Select
                value={eventId}
                onChange={(v) => {
                  setEventId(v);
                  if (v) {
                    setTargetKind('event');
                    setSeriesId('');
                    setClassSessionId('');
                  }
                }}
                options={[
                  { value: '', label: 'All events' },
                  ...(eventsQuery.data ?? []).map((e) => ({ value: e.id, label: `Event: ${e.title}` })),
                ]}
              />

              <Select
                value={seriesId}
                onChange={(v) => {
                  setSeriesId(v);
                  setClassSessionId('');
                  if (v) {
                    setTargetKind('class');
                    setEventId('');
                  }
                }}
                options={[
                  { value: '', label: 'All class offerings' },
                  ...(seriesQuery.data ?? []).map((s) => ({ value: s.id, label: `Class: ${s.title}` })),
                ]}
              />

              <Select
                value={classSessionId}
                disabled={!selectedSeries}
                onChange={(v) => setClassSessionId(v)}
                options={[
                  { value: '', label: selectedSeries ? 'All sessions in class' : 'Select a class first' },
                  ...(selectedSeries
                    ? selectedSeries.sessions.map((cs) => ({
                        value: cs.id,
                        label: `${formatDayInZone(cs.startsAt, selectedSeries.timezone)} · ${formatTimeInZone(cs.startsAt, selectedSeries.timezone)} (${cs.spotsAllocated}${cs.effectiveCapacity ? `/${cs.effectiveCapacity}` : ''})`,
                      }))
                    : []),
                ]}
              />
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-3">
              <span>
                Note: Missing attendance stays <strong>Unrecorded</strong> and never implies No-show or alters bookings, payments, credits, or restrictions.
              </span>
              <Select
                size="sm"
                value={paymentStatusFilter}
                onChange={(v) => setPaymentStatusFilter(v as BookingPaymentStatus | 'all')}
                options={[
                  { value: 'all', label: 'All payment states' },
                  { value: 'succeeded', label: 'Paid' },
                  { value: 'not_required', label: 'Not required (free / pass)' },
                  { value: 'awaiting_manual_confirmation', label: 'Awaiting manual receipt' },
                  { value: 'pending', label: 'Unpaid' },
                  { value: 'failed', label: 'Declined' },
                  { value: 'expired', label: 'Expired' },
                  { value: 'cancelled', label: 'Cancelled' },
                ]}
              />
            </div>
          </Card>

          <Card>
            <CardHeader
              title="Participant roster"
              description="Booking status and payment status are tracked separately. Host-initiated cancellations remain disabled pending Product Owner rules."
            />

            {bookingsQuery.isPending ? (
              <div className="flex flex-col gap-3 p-6">
                <Skeleton className="h-14" />
                <Skeleton className="h-14" />
              </div>
            ) : bookingsQuery.isError ? (
              <div className="p-6">
                <ErrorState error={bookingsQuery.error} onRetry={() => bookingsQuery.refetch()} />
              </div>
            ) : (bookingsQuery.data ?? []).length === 0 ? (
              <div className="px-6 py-12 text-center">
                <CalendarCheck className="mx-auto size-8 text-ink-3" aria-hidden="true" />
                <p className="mt-3 text-base font-semibold text-ink">No matching bookings</p>
                <p className="mt-1 text-sm text-ink-3">
                  Adjust your filters or check back once participants book published Events or Class sessions.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-line">
                {(bookingsQuery.data ?? []).map((row) => (
                  <li key={row.id} className="flex flex-col gap-3 px-5 py-4 sm:px-6">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-ink-2">{row.bookingReference}</span>
                          <Badge tone="neutral">{row.targetKind === 'event' ? 'Event' : 'Class'}</Badge>
                          <p className="text-sm font-semibold text-ink">{row.activityTitle}</p>
                          {row.hasActiveRestriction && (
                            <Badge tone="warn">
                              <ShieldAlert className="mr-1 size-3" aria-hidden="true" />
                              Restricted account
                            </Badge>
                          )}
                        </div>
                        <p className="mt-1 text-sm text-ink">
                          {row.participantName}
                          {row.participantEmail ? (
                            <span className="ml-2 text-xs text-ink-3">{row.participantEmail}</span>
                          ) : (
                            <span className="ml-2 text-xs text-ink-3">Email hidden (Owner/finance only)</span>
                          )}
                        </p>
                        <p className="mt-0.5 text-xs text-ink-3">
                          {formatDayInZone(row.startsAt, row.timezone)} · {formatTimeInZone(row.startsAt, row.timezone)} · {row.itemsSummary}
                          {row.usesClassPass
                            ? ` · ${row.creditsUsed} ${row.creditsUsed === 1 ? 'credit' : 'credits'}`
                            : row.totalCents !== null && ` · ${formatCurrencyCents(row.totalCents, row.currency)}`}
                          {row.paymentMethod ? ` (${PAYMENT_METHOD_LABELS[row.paymentMethod]})` : ''}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <div className="flex items-center gap-1.5 text-xs text-ink-3">
                          <span>Booking:</span>
                          <BookingStatusBadge status={row.status} />
                        </div>
                        <div className="flex items-center gap-1.5 text-xs text-ink-3">
                          <span>Payment:</span>
                          <PaymentStatusBadge status={row.paymentStatus} />
                        </div>
                        <Button size="sm" variant="ghost" onClick={() => setSelectedBooking(row)}>
                          <Eye className="size-3.5" aria-hidden="true" />
                          Details
                        </Button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-paper px-3.5 py-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <ClipboardCheck className="size-4 text-ink-3" aria-hidden="true" />
                        <span className="text-xs font-medium text-ink-2">Attendance:</span>
                        <AttendanceStatusBadge status={row.attendanceStatus} />
                        {row.attendanceStatus === 'checked_in' && row.checkedInCount > 0 && (
                          <span className="text-xs text-ink-3">
                            ({row.checkedInCount}/{row.totalQuantity} checked in)
                          </span>
                        )}
                        {row.attendanceRecordedAt && (
                          <span className="text-xs text-ink-3">
                            · Recorded by {row.attendanceRecordedByName ?? 'Host'}
                          </span>
                        )}
                      </div>

                      <AttendanceControls
                        booking={row}
                        canRecordAttendance={canRecordAttendance}
                        pendingId={pendingBookingId}
                        onMark={(b, nextStatus, count) =>
                          recordAttendance.mutate({
                            bookingId: b.id,
                            attendanceStatus: nextStatus,
                            checkedInCount: count,
                          })
                        }
                      />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}

      {tab === 'passes' && (
        <Card>
          <CardHeader
            title="Participant Class Passes"
            description="View active or exhausted Class Passes issued under this host and record authorised manual credit adjustments."
          />

          {passesQuery.isPending ? (
            <div className="p-6">
              <Skeleton className="h-24" />
            </div>
          ) : passesQuery.isError ? (
            <div className="p-6">
              <ErrorState error={passesQuery.error} onRetry={() => passesQuery.refetch()} />
            </div>
          ) : (passesQuery.data ?? []).length === 0 ? (
            <div className="px-6 py-12 text-center">
              <Ticket className="mx-auto size-8 text-ink-3" aria-hidden="true" />
              <p className="mt-3 text-base font-semibold text-ink">No participant Class Passes found</p>
              <p className="mt-1 text-sm text-ink-3">
                Existing Class Passes held by participants for this host appear here.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-line">
              {(passesQuery.data ?? []).map((pass) => (
                <li key={pass.id} className="flex flex-col gap-3 px-5 py-4 sm:px-6">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold text-ink">{pass.participantName}</p>
                        <Badge tone={pass.status === 'active' ? 'success' : 'neutral'}>{pass.status}</Badge>
                      </div>
                      <p className="mt-0.5 text-sm text-ink-2">
                        {pass.passTitle} · <strong>{pass.creditsRemaining}</strong> / {pass.creditsGranted} credits remaining
                      </p>
                      <p className="text-xs text-ink-3">
                        {pass.participantEmail ?? 'Email hidden (Owner/finance only)'}
                        {pass.expiresAt && ` · Expires ${formatDayInZone(pass.expiresAt, host.timezone)}`}
                      </p>
                    </div>
                    {canManagePasses && (
                      <Button size="sm" variant="secondary" onClick={() => setAdjustingPass(pass)}>
                        Adjust credits
                      </Button>
                    )}
                  </div>

                  {pass.recentLedger.length > 0 && (
                    <div className="rounded-xl bg-paper px-3.5 py-2.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-3">Recent credit ledger</p>
                      <ul className="mt-1.5 flex flex-col gap-1 text-xs text-ink-2">
                        {pass.recentLedger.map((entry) => (
                          <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2">
                            <span>
                              {CREDIT_LEDGER_ENTRY_LABELS[entry.entryType]} · {entry.creditsDelta > 0 ? `+${entry.creditsDelta}` : entry.creditsDelta} (balance: {entry.balanceAfter})
                              {entry.reason ? ` — ${entry.reason}` : ''}
                            </span>
                            <span className="text-ink-3">{formatDayInZone(entry.createdAt, host.timezone)}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      <Dialog
        open={!!selectedBooking}
        onClose={() => setSelectedBooking(null)}
        title={selectedBooking ? `Booking ${selectedBooking.bookingReference}` : 'Booking details'}
        description={selectedBooking?.activityTitle}
        footer={
          <Button variant="secondary" onClick={() => setSelectedBooking(null)}>
            Close
          </Button>
        }
      >
        {selectedBooking && (
          <div className="flex flex-col gap-4 text-sm">
            <div className="flex flex-wrap gap-3 rounded-xl bg-paper p-3.5">
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-ink-3">Booking:</span>
                <BookingStatusBadge status={selectedBooking.status} />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-ink-3">Payment:</span>
                <PaymentStatusBadge status={selectedBooking.paymentStatus} />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-ink-3">Attendance:</span>
                <AttendanceStatusBadge status={selectedBooking.attendanceStatus} />
              </div>
            </div>

            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-xs sm:text-sm">
              <dt className="text-ink-3">Participant</dt>
              <dd className="font-medium text-ink">
                {selectedBooking.participantName}
                {selectedBooking.participantEmail ? ` (${selectedBooking.participantEmail})` : ''}
              </dd>
              <dt className="text-ink-3">When</dt>
              <dd className="text-ink">
                {formatDayInZone(selectedBooking.startsAt, selectedBooking.timezone)} at{' '}
                {formatTimeInZone(selectedBooking.startsAt, selectedBooking.timezone)}
              </dd>
              {selectedBooking.location && (
                <>
                  <dt className="text-ink-3">Where</dt>
                  <dd className="text-ink">{selectedBooking.location}</dd>
                </>
              )}
              <dt className="text-ink-3">Total</dt>
              <dd className="text-ink">
                {selectedBooking.usesClassPass
                  ? `${selectedBooking.creditsUsed} ${selectedBooking.creditsUsed === 1 ? 'credit' : 'credits'}`
                  : selectedBooking.totalCents !== null
                    ? formatCurrencyCents(selectedBooking.totalCents, selectedBooking.currency)
                    : 'Masked (finance.view required)'}
              </dd>
            </dl>

            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-3">Booked items</p>
              <ul className="mt-2 divide-y divide-line rounded-xl border border-line">
                {selectedBooking.items.map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs sm:text-sm">
                    <span>
                      {item.quantity} × {item.label}
                      {item.creditCostSnapshot ? ` (${item.creditCostSnapshot} credit)` : ''}
                    </span>
                    <span className="font-medium text-ink">
                      {item.settlementMethod === 'class_credit'
                        ? `${item.creditCostSnapshot ?? 1} credit`
                        : item.lineNetDueCents !== null
                          ? formatCurrencyCents(item.lineNetDueCents, selectedBooking.currency)
                          : '—'}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {selectedBooking.cancelledAt && (
              <div className="rounded-xl border border-line bg-paper px-3.5 py-2.5 text-xs text-ink-2">
                Cancelled on {formatDayInZone(selectedBooking.cancelledAt, selectedBooking.timezone)}
                {selectedBooking.cancellationReason ? ` — Reason: ${selectedBooking.cancellationReason}` : ''}
              </div>
            )}

            <div className="rounded-xl border border-line bg-paper px-3.5 py-3 text-xs text-ink-2">
              <strong>Policy boundary:</strong> Host-initiated booking cancellation, automatic refunds, and automatic
              Class Pass credit restoration remain awaiting Product Owner approval. Authorised finance members can
              record refunds under <Link to={`/manage/${host.handle}/payments`} className="underline">Payments</Link>.
            </div>
          </div>
        )}
      </Dialog>

      <AdjustPassDialog hostId={host.id} pass={adjustingPass} onClose={() => setAdjustingPass(null)} />
    </div>
  );
}

import { BarChart3, Lock, ShieldAlert, Users } from 'lucide-react';
import { ErrorState, NoPermissionPanel } from '../../components/StateViews';
import { Badge } from '../../components/ui/Badge';
import { Card, CardHeader } from '../../components/ui/Card';
import { Skeleton } from '../../components/ui/Spinner';
import { type AttendanceStatus, type BookingPaymentStatus, type BookingStatus } from '../../lib/backend';
import {
  ATTENDANCE_STATUS_LABELS,
  BOOKING_PAYMENT_STATUS_LABELS,
  BOOKING_STATUS_LABELS,
} from '../../lib/labels';
import { useHostOperationalReport, useWorkspace } from '../../lib/queries';
import { formatDayInZone, formatTimeInZone } from '../../lib/timezone';

const BOOKING_STATUS_ORDER: BookingStatus[] = [
  'confirmed',
  'pending_payment',
  'awaiting_manual_confirmation',
  'cancelled',
  'expired',
];

const PAYMENT_STATUS_ORDER: BookingPaymentStatus[] = [
  'succeeded',
  'not_required',
  'awaiting_manual_confirmation',
  'pending',
  'failed',
  'expired',
  'cancelled',
];

const ATTENDANCE_STATUS_ORDER: AttendanceStatus[] = [
  'checked_in',
  'unrecorded',
  'no_show',
  'excused',
  'not_applicable',
];

function MetricCard({ label, value, detail }: { label: string; value: string | number; detail: string }) {
  return (
    <Card className="p-5">
      <p className="text-xs font-medium uppercase tracking-wide text-ink-3">{label}</p>
      <p className="mt-2 font-display text-3xl font-bold tracking-tight text-ink">{value}</p>
      <p className="mt-1 text-xs text-ink-3">{detail}</p>
    </Card>
  );
}

export default function Reports() {
  const { host, permissions } = useWorkspace();
  const canViewReports = permissions.includes('reports.view');

  const reportQuery = useHostOperationalReport(host.id, canViewReports);

  if (!canViewReports) {
    return <NoPermissionPanel what="view operational reports" />;
  }

  if (reportQuery.isPending) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-28" />
        <Skeleton className="h-64" />
      </div>
    );
  }

  if (reportQuery.isError) {
    return <ErrorState error={reportQuery.error} onRetry={() => reportQuery.refetch()} />;
  }

  const report = reportQuery.data!;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-ink">Operational reports</h2>
          <p className="mt-1 text-sm text-ink-2">
            Real persisted booking counts, distinct participants, capacity utilisation across finite-capacity activities,
            and optional attendance breakdowns.
          </p>
        </div>
        <div className="flex items-center gap-2 rounded-full border border-line bg-paper px-3.5 py-1.5 text-xs text-ink-2">
          <Lock className="size-3.5 text-ink-3" aria-hidden="true" />
          <span>Non-financial view · Revenue & participant emails remain isolated under finance.view</span>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard
          label="Total bookings"
          value={report.totalBookings}
          detail={`${report.eventBookingsCount} Event · ${report.classBookingsCount} Class bookings`}
        />
        <MetricCard
          label="Distinct participants"
          value={report.distinctParticipantsCount}
          detail="Scoped to bookings with this host"
        />
        <MetricCard
          label="Capacity utilisation"
          value={report.capacityUtilisationPct !== null ? `${report.capacityUtilisationPct}%` : '—'}
          detail={
            report.finiteCapacityActivityCount > 0
              ? `${report.finiteSpotsBooked}/${report.finiteCapacityTotal} spots across ${report.finiteCapacityActivityCount} capped activities`
              : `${report.unlimitedCapacityActivityCount} open-capacity activities (no percentage cap)`
          }
        />
        <MetricCard
          label="Trackable attendance"
          value={report.attendanceCounts.checked_in}
          detail={`${report.checkedInHeadcountTotal} checked-in headcount · ${report.attendanceCounts.unrecorded} unrecorded`}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader title="Booking statuses" description="Separate from payment states." />
          <ul className="divide-y divide-line px-5 pb-4 sm:px-6">
            {BOOKING_STATUS_ORDER.map((key) => (
              <li key={key} className="flex items-center justify-between py-2.5 text-sm">
                <span className="text-ink-2">{BOOKING_STATUS_LABELS[key]}</span>
                <span className="font-semibold text-ink">{report.bookingStatusCounts[key]}</span>
              </li>
            ))}
          </ul>
        </Card>

        <Card>
          <CardHeader title="Payment statuses" description="Tracked independently of bookings." />
          <ul className="divide-y divide-line px-5 pb-4 sm:px-6">
            {PAYMENT_STATUS_ORDER.map((key) => (
              <li key={key} className="flex items-center justify-between py-2.5 text-sm">
                <span className="text-ink-2">{BOOKING_PAYMENT_STATUS_LABELS[key]}</span>
                <span className="font-semibold text-ink">{report.paymentStatusCounts[key]}</span>
              </li>
            ))}
          </ul>
        </Card>

        <Card>
          <CardHeader
            title="Optional attendance summary"
            description="Unrecorded never counts as No-show."
          />
          <ul className="divide-y divide-line px-5 pb-4 sm:px-6">
            {ATTENDANCE_STATUS_ORDER.map((key) => (
              <li key={key} className="flex items-center justify-between py-2.5 text-sm">
                <span className="text-ink-2">{ATTENDANCE_STATUS_LABELS[key]}</span>
                <span className="font-semibold text-ink">{report.attendanceCounts[key]}</span>
              </li>
            ))}
          </ul>
          <div className="border-t border-line px-5 py-3 text-xs text-ink-3 sm:px-6">
            <span className="inline-flex items-center gap-1.5">
              <ShieldAlert className="size-3.5" aria-hidden="true" />
              Active manual participant restrictions: <strong className="text-ink">{report.activeRestrictionsCount}</strong>
            </span>
          </div>
        </Card>
      </div>

      <Card>
        <CardHeader
          title="Activity & session breakdown"
          description="Published/draft events and scheduled class sessions with live capacity and optional attendance counts."
        />
        {report.activities.length === 0 ? (
          <div className="px-6 py-10 text-center">
            <BarChart3 className="mx-auto size-8 text-ink-3" aria-hidden="true" />
            <p className="mt-2 text-sm text-ink-3">No events or sessions created yet for this host.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-y border-line bg-paper text-xs font-semibold uppercase tracking-wide text-ink-3">
                <tr>
                  <th className="px-5 py-3">Activity</th>
                  <th className="px-4 py-3">When</th>
                  <th className="px-4 py-3">Utilisation</th>
                  <th className="px-4 py-3">Bookings (Conf / Pend / Canc)</th>
                  <th className="px-5 py-3">Attendance (Optional)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {report.activities.map((act) => (
                  <tr key={`${act.sourceKind}_${act.sourceId}`} className="hover:bg-paper/60">
                    <td className="px-5 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="neutral">{act.sourceKind === 'event' ? 'Event' : 'Class session'}</Badge>
                        <span className="font-medium text-ink">{act.title}</span>
                        {act.status === 'cancelled' && <Badge tone="danger">Cancelled</Badge>}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-ink-2">
                      {formatDayInZone(act.startsAt, act.timezone)} · {formatTimeInZone(act.startsAt, act.timezone)}
                    </td>
                    <td className="px-4 py-3 text-xs text-ink-2">
                      {act.capacity !== null ? (
                        <span>
                          <strong>{act.spotsBooked}</strong>/{act.capacity}
                          {act.utilisationPct !== null ? ` (${act.utilisationPct}%)` : ''}
                        </span>
                      ) : (
                        <span>{act.spotsBooked} booked · Unlimited</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-ink-2">
                      <span className="inline-flex items-center gap-1">
                        <Users className="size-3.5 text-ink-3" aria-hidden="true" />
                        {act.confirmedBookings} / {act.pendingBookings} / {act.cancelledOrExpiredBookings}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-xs text-ink-2">
                      {act.attendanceTrackingMode === 'disabled' ? (
                        <span className="text-ink-3">Tracking disabled</span>
                      ) : (
                        <span>
                          {act.checkedInBookings} attended · {act.noShowBookings} no-show · {act.excusedBookings} excused ·{' '}
                          <strong className="text-ink">{act.unrecordedBookings} unrecorded</strong>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

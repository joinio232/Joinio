import {
  ArrowLeft,
  Ban,
  ChevronsRight,
  Clock,
  Download,
  Lock,
  Maximize2,
  QrCode,
  ScanBarcode,
  Share2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import type { BookingDetailView } from '../../lib/backend/types';
import { cx } from '../../lib/cx';
import { initials } from '../../lib/format';
import { hostVars } from '../../lib/hostColors';
import { buildCode128SvgModel } from '../../lib/barcode';
import { buildBookingQrPayload, buildQrSvgModel } from '../../lib/qr';
import { formatDayInZone, formatTimeInZone, getZoneShortName } from '../../lib/timezone';
import { HostMark } from '../ui/Avatar';
import { BookingStatusBadge, DemoBadge, PaymentStatusBadge } from '../ui/Badge';
import { Dialog } from '../ui/Dialog';
import { useToast } from '../ui/Toast';

/** Tear-line separator with transparent semicircular cutouts on screen and clean dashed line on print. */
function TicketPerforation() {
  return (
    <>
      <div className="relative flex h-6 items-center print:hidden" aria-hidden="true">
        <svg viewBox="0 0 14 24" className="block h-6 w-3.5 shrink-0" preserveAspectRatio="none">
          <path d="M 0 0 L 14 0 L 14 24 L 0 24 L 0 22 A 10 10 0 0 0 0 2 Z" fill="var(--color-surface)" />
        </svg>
        <div className="flex h-6 flex-1 items-center bg-surface px-1.5">
          <div
            className="w-full border-t-[1.5px] border-dashed"
            style={{ borderColor: 'color-mix(in srgb, var(--host) 32%, var(--color-line-strong))' }}
          />
        </div>
        <svg viewBox="0 0 14 24" className="block h-6 w-3.5 shrink-0" preserveAspectRatio="none">
          <path d="M 14 0 L 0 0 L 0 24 L 14 24 L 14 22 A 10 10 0 0 1 14 2 Z" fill="var(--color-surface)" />
        </svg>
      </div>
      <div className="hidden bg-surface px-5 py-1.5 print:block" aria-hidden="true">
        <div className="border-t border-dashed border-line-strong" />
      </div>
    </>
  );
}

function summarizeAdmission(booking: BookingDetailView): string {
  if (booking.usesClassPass) {
    return `${booking.creditsUsed} ${booking.creditsUsed === 1 ? 'Class credit' : 'Class credits'}`;
  }
  const totalQty = booking.items.reduce((sum, item) => sum + item.quantity, 0);
  if (booking.items.length === 1) {
    const only = booking.items[0];
    return `${only.quantity} × ${only.label}`;
  }
  return `${totalQty} ${totalQty === 1 ? 'ticket' : 'tickets'}`;
}

export function BookingTicketPass({ booking }: { booking: BookingDetailView }) {
  const toast = useToast();
  const [passMode, setPassMode] = useState<'barcode' | 'qr'>('barcode');
  const [zoomKind, setZoomKind] = useState<'barcode' | 'qr' | null>(null);

  const isConfirmed = booking.status === 'confirmed';
  const isHold = booking.status === 'pending_payment' || booking.status === 'awaiting_manual_confirmation';
  const isVoid = booking.status === 'cancelled' || booking.status === 'expired';

  const tzShort = getZoneShortName(booking.startsAt, booking.timezone);
  const place = booking.location || [booking.suburb, booking.city].filter(Boolean).join(', ') || 'Location TBA';
  const admissionSummary = summarizeAdmission(booking);

  const barcodeModel = useMemo(() => buildCode128SvgModel(booking.bookingReference), [booking.bookingReference]);
  const qrPayload = useMemo(() => buildBookingQrPayload(booking.id), [booking.id]);
  const qrModel = useMemo(() => buildQrSvgModel(qrPayload), [qrPayload]);

  const handleShare = async () => {
    const url = window.location.href;
    const text = `${booking.title} (${booking.bookingReference}) with ${booking.host.name}`;
    try {
      if (typeof navigator !== 'undefined' && navigator.share) {
        await navigator.share({ title: booking.title, text, url });
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(`${text}\n${url}`);
        toast.success('Pass link copied to clipboard.');
        return;
      }
      toast.info(`Booking reference: ${booking.bookingReference}`);
    } catch {
      // User dismissed share sheet or clipboard unavailable; ignore cleanly.
    }
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div
      style={hostVars(booking.host.color)}
      className="ticket-shell mx-auto w-full max-w-[410px] rounded-[32px] p-3 text-paper shadow-pop sm:p-3.5 print:max-w-full print:break-inside-avoid print:rounded-2xl print:border print:border-line-strong print:p-0 print:text-ink"
    >
      {/* Top pass navigation bar (hidden in print) */}
      <div className="mb-2.5 flex items-center justify-between gap-2 px-0.5 print:hidden">
        <Link
          to="/home#bookings"
          aria-label="Back to your bookings"
          className="press grid size-9 place-items-center rounded-full bg-white/15 text-white backdrop-blur-xs transition-colors hover:bg-white/25 lg:hidden"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
        </Link>
        <span className="hidden size-9 lg:block" aria-hidden="true" />
        <span className="text-[14px] font-semibold tracking-tight text-white">
          {booking.targetKind === 'event' ? 'Ticket' : 'Class pass'}
        </span>
        <button
          type="button"
          onClick={handleShare}
          aria-label="Share or copy pass link"
          className="press grid size-9 place-items-center rounded-full bg-white/15 text-white backdrop-blur-xs transition-colors hover:bg-white/25"
        >
          <Share2 className="size-4" aria-hidden="true" />
        </button>
      </div>

      {/* Print-only header strip inside white card */}
      <div className="hidden items-center justify-between border-b border-line px-5 py-3 print:flex">
        <div className="flex items-center gap-2">
          <span className="size-2.5 rounded-full bg-[var(--host)]" aria-hidden="true" />
          <span className="font-display text-sm font-semibold tracking-tight text-ink">
            Joinio · {booking.targetKind === 'event' ? 'Event ticket' : 'Class pass'}
          </span>
        </div>
        <span className="font-mono text-xs font-semibold tracking-wider text-ink-2">
          {booking.bookingReference}
        </span>
      </div>

      {/* Inner white perforated ticket card */}
      <article
        aria-label={`${booking.title} digital ticket pass`}
        className="text-ink drop-shadow-[0_12px_28px_rgb(15_14_11/0.22)] print:drop-shadow-none"
      >
        {/* Band 1: Artwork, host chip, event/class title & separate status pills */}
        <div className="rounded-t-[24px] bg-surface px-4 pt-3 pb-2 sm:px-4 sm:pt-3.5 print:rounded-none print:px-5 print:pt-4">
          <div className="relative aspect-[16/9] w-full overflow-hidden rounded-[16px] bg-[var(--host-soft)] lg:aspect-[16/8.2] print:hidden">
            {booking.coverUrl ? (
              <img src={booking.coverUrl} alt="" className="size-full object-cover object-center" />
            ) : (
              <div
                aria-hidden="true"
                className="relative size-full overflow-hidden"
                style={{
                  background:
                    'radial-gradient(circle at 20% 20%, color-mix(in srgb, var(--host) 42%, transparent), transparent 58%), radial-gradient(circle at 82% 78%, color-mix(in srgb, var(--host) 30%, #f97316), transparent 62%), var(--host-soft)',
                }}
              >
                <span className="absolute right-3 -bottom-8 font-display text-[130px] leading-none font-bold tracking-tighter text-[var(--host)] opacity-15 select-none">
                  {initials(booking.title)}
                </span>
              </div>
            )}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-ink/35 to-transparent"
            />
            <Link
              to={`/h/${booking.host.handle}`}
              viewTransition
              className="absolute top-3 left-3 inline-flex max-w-[calc(100%-24px)] items-center gap-2 rounded-full bg-surface/92 py-1 pr-3 pl-1 text-xs font-semibold text-ink shadow-sm backdrop-blur-xs transition-colors hover:bg-surface"
            >
              <HostMark name={booking.host.name} logoUrl={booking.host.logoUrl} color={booking.host.color} size="xs" />
              <span className="truncate">{booking.host.name}</span>
            </Link>
          </div>

          <div className="hidden items-center gap-2 print:flex">
            <HostMark name={booking.host.name} logoUrl={booking.host.logoUrl} color={booking.host.color} size="xs" />
            <span className="text-xs font-semibold text-ink-2">{booking.host.name}</span>
          </div>

          <h1 className="mt-3 font-display text-[21px] leading-[1.12] font-semibold tracking-[-0.03em] text-balance text-ink sm:text-[23px] print:mt-2 print:text-2xl">
            {booking.title}
          </h1>

          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <BookingStatusBadge status={booking.status} />
            <PaymentStatusBadge status={booking.paymentStatus} />
            {booking.paymentMethod === 'stripe_card' && <DemoBadge className="h-5 px-2 text-[10px]" />}
          </div>
        </div>

        <TicketPerforation />

        {/* Band 2: Clean 2x2 Date / Time / Location / Admission grid */}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 bg-surface px-4 py-1.5 print:px-5 print:py-2">
          <div className="min-w-0">
            <dt className="text-[11px] font-medium text-ink-3">Date</dt>
            <dd className="mt-0.5 text-[13px] leading-snug font-semibold text-ink sm:text-[13.5px]">
              {formatDayInZone(booking.startsAt, booking.timezone)}
            </dd>
          </div>
          <div className="min-w-0 text-right print:text-left">
            <dt className="text-[11px] font-medium text-ink-3">Time</dt>
            <dd className="mt-0.5 text-[13px] leading-snug font-semibold text-ink sm:text-[13.5px]">
              {formatTimeInZone(booking.startsAt, booking.timezone)} {tzShort}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[11px] font-medium text-ink-3">Location</dt>
            <dd className="mt-0.5 line-clamp-2 text-[13px] leading-snug font-semibold text-ink sm:text-[13.5px] print:line-clamp-none">
              {place}
            </dd>
          </div>
          <div className="min-w-0 text-right print:text-left">
            <dt className="text-[11px] font-medium text-ink-3">Pass</dt>
            <dd className="mt-0.5 line-clamp-2 text-[13px] leading-snug font-semibold text-ink sm:text-[13.5px] print:line-clamp-none">
              {admissionSummary}
            </dd>
          </div>
        </dl>

        <TicketPerforation />

        {/* Band 3: Barcode / ISO QR check-in code or honest Hold/Void state */}
        <div className="rounded-b-[24px] bg-surface px-4 pt-1 pb-3.5 sm:pb-4 print:rounded-b-2xl print:px-5 print:pb-5">
          <p className="text-center font-mono text-[11px] font-medium tracking-[0.16em] text-ink-3 uppercase print:text-left">
            {booking.bookingReference}
          </p>

          {isConfirmed ? (
            <>
              {/* Screen mode: toggles cleanly between real Code 128 Barcode and real Scannable QR Code */}
              <div className="print:hidden">
                {passMode === 'barcode' ? (
                  <div className="mt-2 flex flex-col items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setZoomKind('barcode')}
                      aria-label="Enlarge check-in barcode"
                      className="w-full max-w-[310px] cursor-zoom-in rounded-2xl border border-line bg-white px-2.5 py-2.5 transition-transform hover:scale-[1.01] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                    >
                      <svg
                        role="img"
                        aria-label={`Admission Code 128 barcode for booking ${booking.bookingReference}`}
                        data-barcode-value={barcodeModel.text}
                        viewBox={`0 0 ${barcodeModel.viewBoxWidth} ${barcodeModel.viewBoxHeight}`}
                        preserveAspectRatio="xMidYMid meet"
                        className="block h-16 w-full sm:h-[74px]"
                        shapeRendering="crispEdges"
                      >
                        <rect width={barcodeModel.viewBoxWidth} height={barcodeModel.viewBoxHeight} fill="#ffffff" />
                        <path d={barcodeModel.pathData} fill="#000000" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoomKind('barcode')}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-3 underline-offset-2 hover:text-ink hover:underline"
                    >
                      <Maximize2 className="size-3" aria-hidden="true" />
                      Code 128 · Tap barcode to enlarge
                    </button>
                  </div>
                ) : (
                  <div className="mt-2 flex flex-col items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setZoomKind('qr')}
                      aria-label="Enlarge check-in QR code"
                      className="cursor-zoom-in rounded-2xl border border-line bg-white p-2.5 transition-transform hover:scale-[1.02] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                    >
                      <svg
                        role="img"
                        aria-label={`Check-in QR code for booking ${booking.bookingReference}`}
                        data-qr-payload={qrPayload}
                        viewBox={`0 0 ${qrModel.viewBoxSize} ${qrModel.viewBoxSize}`}
                        className="size-40 sm:size-44"
                        shapeRendering="crispEdges"
                      >
                        <rect width={qrModel.viewBoxSize} height={qrModel.viewBoxSize} fill="#ffffff" />
                        <path d={qrModel.pathData} fill="#000000" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoomKind('qr')}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-3 underline-offset-2 hover:text-ink hover:underline"
                    >
                      <Maximize2 className="size-3" aria-hidden="true" />
                      Scan with camera · Tap QR to enlarge
                    </button>
                  </div>
                )}
              </div>

              {/* Print mode: shows BOTH crisp Code 128 barcode + scannable QR side-by-side cleanly */}
              <div className="mt-3 hidden items-center justify-between gap-6 print:flex">
                <div className="min-w-0 flex-1">
                  <div className="inline-block w-full max-w-[272px] rounded-xl border border-line bg-white px-2 py-2">
                    <svg
                      role="img"
                      aria-label={`Printable Code 128 barcode for ${booking.bookingReference}`}
                      data-barcode-value={barcodeModel.text}
                      viewBox={`0 0 ${barcodeModel.viewBoxWidth} ${barcodeModel.viewBoxHeight}`}
                      preserveAspectRatio="xMidYMid meet"
                      className="block h-14 w-full"
                      shapeRendering="crispEdges"
                    >
                      <rect width={barcodeModel.viewBoxWidth} height={barcodeModel.viewBoxHeight} fill="#ffffff" />
                      <path d={barcodeModel.pathData} fill="#000000" />
                    </svg>
                  </div>
                  <p className="mt-1.5 font-mono text-[10px] text-ink-3">{qrPayload}</p>
                </div>
                <div className="shrink-0 rounded-xl border border-line bg-white p-1.5">
                  <svg
                    role="img"
                    aria-label={`Printable QR code for ${booking.bookingReference}`}
                    viewBox={`0 0 ${qrModel.viewBoxSize} ${qrModel.viewBoxSize}`}
                    className="size-28"
                    shapeRendering="crispEdges"
                  >
                    <rect width={qrModel.viewBoxSize} height={qrModel.viewBoxSize} fill="#ffffff" />
                    <path d={qrModel.pathData} fill="#000000" />
                  </svg>
                </div>
              </div>
            </>
          ) : isHold ? (
            <div className="mt-2.5 rounded-2xl border border-dashed border-warn/40 bg-warn-soft/55 px-3 py-4 text-center print:text-left">
              <div className="mx-auto inline-flex items-center gap-1.5 text-xs font-semibold text-warn">
                <Lock className="size-3.5" aria-hidden="true" />
                {booking.status === 'awaiting_manual_confirmation'
                  ? 'Awaiting host payment confirmation'
                  : 'Reservation held · payment pending'}
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-ink-2">
                Your entry barcode and QR pass unlock automatically once confirmed.
              </p>
            </div>
          ) : isVoid ? (
            <div className="mt-2.5 rounded-2xl border border-danger/25 bg-danger-soft/55 px-3 py-4 text-center print:text-left">
              <div className="mx-auto inline-flex items-center gap-1.5 text-xs font-semibold text-danger">
                <Ban className="size-3.5" aria-hidden="true" />
                {booking.status === 'cancelled' ? 'Booking cancelled · pass void' : 'Booking expired · pass void'}
              </div>
              <p className="mt-1 text-[11px] text-ink-2">This pass is no longer valid for entry.</p>
            </div>
          ) : null}
        </div>
      </article>

      {/* Bottom tactile dock inside colored ticket shell (hidden in print) */}
      <div className="mt-2.5 flex items-center gap-2.5 px-0.5 print:hidden">
        <button
          type="button"
          onClick={handlePrint}
          aria-label="Save or print ticket"
          title="Save or print pass"
          className="press grid size-11 shrink-0 place-items-center rounded-full bg-ink text-paper shadow-sm transition-colors hover:bg-ink-2"
        >
          <Download className="size-[17px]" aria-hidden="true" />
        </button>

        {isConfirmed ? (
          <button
            type="button"
            onClick={() => setPassMode((m) => (m === 'barcode' ? 'qr' : 'barcode'))}
            aria-pressed={passMode === 'qr'}
            className={cx(
              'press flex h-11 flex-1 items-center justify-between gap-3 rounded-full bg-white/18 pr-4 pl-1.5 text-white backdrop-blur-xs transition-colors hover:bg-white/26',
            )}
          >
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#e3f649] text-ink shadow-xs">
              {passMode === 'qr' ? <ScanBarcode className="size-[17px]" aria-hidden="true" /> : <QrCode className="size-[17px]" aria-hidden="true" />}
            </span>
            <span className="text-[13px] font-semibold tracking-tight text-white">
              {passMode === 'qr' ? 'Show Barcode' : 'Show QR Code'}
            </span>
            <ChevronsRight className="size-4 text-white/75" aria-hidden="true" />
          </button>
        ) : (
          <div className="flex h-11 flex-1 items-center gap-3 rounded-full bg-white/12 pr-4 pl-1.5 text-white/80">
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-white/18 text-white">
              {isHold ? <Clock className="size-[17px]" aria-hidden="true" /> : <Ban className="size-[17px]" aria-hidden="true" />}
            </span>
            <span className="truncate text-[12.5px] font-medium text-white/85">
              {isHold ? 'QR unlocks on confirmation' : 'Pass inactive'}
            </span>
          </div>
        )}
      </div>

      <Dialog
        open={zoomKind !== null && isConfirmed}
        onClose={() => setZoomKind(null)}
        title={booking.title}
        description={`Check-in pass · ${booking.bookingReference}`}
        className="print:hidden"
      >
        {zoomKind === 'barcode' ? (
          <div className="flex flex-col items-center gap-3 py-1 text-center">
            <div className="w-full rounded-2xl border border-line bg-white px-4 py-5">
              <svg
                role="img"
                aria-label={`Enlarged check-in Code 128 barcode for booking ${booking.bookingReference}`}
                data-barcode-value={barcodeModel.text}
                viewBox={`0 0 ${barcodeModel.viewBoxWidth} ${barcodeModel.viewBoxHeight}`}
                preserveAspectRatio="xMidYMid meet"
                className="block h-28 w-full"
                shapeRendering="crispEdges"
              >
                <rect width={barcodeModel.viewBoxWidth} height={barcodeModel.viewBoxHeight} fill="#ffffff" />
                <path d={barcodeModel.pathData} fill="#000000" />
              </svg>
            </div>
            <div className="space-y-1">
              <p className="text-xs font-medium text-ink-2">Present this Code 128 barcode at check-in</p>
              <p className="font-mono text-xs font-semibold tracking-[0.18em] text-ink uppercase">
                {barcodeModel.text}
              </p>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3 py-1 text-center">
            <div className="rounded-2xl border border-line bg-white p-3.5">
              <svg
                role="img"
                aria-label={`Enlarged check-in QR code for booking ${booking.bookingReference}`}
                data-qr-payload={qrPayload}
                viewBox={`0 0 ${qrModel.viewBoxSize} ${qrModel.viewBoxSize}`}
                className="size-[min(16rem,44dvh)] max-w-full"
                shapeRendering="crispEdges"
              >
                <rect width={qrModel.viewBoxSize} height={qrModel.viewBoxSize} fill="#ffffff" />
                <path d={qrModel.pathData} fill="#000000" />
              </svg>
            </div>
            <div className="space-y-1">
              <p className="text-xs font-medium text-ink-2">Point your phone camera at the code above</p>
              <p className="break-all font-mono text-[11px] text-ink-3">{qrPayload}</p>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}

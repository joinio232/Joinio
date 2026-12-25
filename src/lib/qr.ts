import QRCode from 'qrcode';

const QUIET_ZONE_MODULES = 4;

export interface QrSvgModel {
  moduleCount: number;
  viewBoxSize: number;
  pathData: string;
}

/**
 * Builds a standard HTTP(S) booking URL so native iOS/Android cameras immediately
 * show a scannable action banner instead of ignoring plain-text QR payloads.
 */
export function buildBookingQrPayload(bookingId: string, origin?: string): string {
  const base =
    origin ??
    (typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://joinio.app');
  return `${base.replace(/\/+$/, '')}/bookings/${encodeURIComponent(bookingId)}`;
}

/**
 * Generates an ISO/IEC 18004 compliant QR code merged into a single crisp SVG path
 * with a 4-module white quiet zone so phone cameras scan without subpixel grid gaps.
 */
export function buildQrSvgModel(payload: string): QrSvgModel {
  const qr = QRCode.create(payload, { errorCorrectionLevel: 'M' });
  const moduleCount = qr.modules.size;
  const data = qr.modules.data;
  const segments: string[] = [];

  for (let r = 0; r < moduleCount; r += 1) {
    for (let c = 0; c < moduleCount; c += 1) {
      if (data[r * moduleCount + c]) {
        segments.push(`M${c + QUIET_ZONE_MODULES} ${r + QUIET_ZONE_MODULES}h1v1h-1z`);
      }
    }
  }

  return {
    moduleCount,
    viewBoxSize: moduleCount + QUIET_ZONE_MODULES * 2,
    pathData: segments.join(''),
  };
}

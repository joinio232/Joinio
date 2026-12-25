import jsQR from 'jsqr';
import QRCode from 'qrcode';
import { describe, expect, it } from 'vitest';
import { buildBookingQrPayload, buildQrSvgModel } from './qr';

function decodeQrFromModel(payload: string, scale = 8) {
  const qr = QRCode.create(payload, { errorCorrectionLevel: 'M' });
  const model = buildQrSvgModel(payload);
  expect(model.moduleCount).toBe(qr.modules.size);
  expect(model.viewBoxSize).toBe(qr.modules.size + 8);

  const imgSize = model.viewBoxSize * scale;
  const rgba = new Uint8ClampedArray(imgSize * imgSize * 4);
  rgba.fill(255);

  for (let r = 0; r < qr.modules.size; r += 1) {
    for (let c = 0; c < qr.modules.size; c += 1) {
      if (!qr.modules.data[r * qr.modules.size + c]) continue;
      for (let dy = 0; dy < scale; dy += 1) {
        for (let dx = 0; dx < scale; dx += 1) {
          const px = (c + 4) * scale + dx;
          const py = (r + 4) * scale + dy;
          const idx = (py * imgSize + px) * 4;
          rgba[idx] = 0;
          rgba[idx + 1] = 0;
          rgba[idx + 2] = 0;
          rgba[idx + 3] = 255;
        }
      }
    }
  }

  return jsQR(rgba, imgSize, imgSize);
}

describe('Booking ticket real ISO/IEC 18004 QR generator', () => {
  it('encodes a standard HTTP(S) booking URL decoded cleanly by jsQR', () => {
    const payload = buildBookingQrPayload('bkg_clay_001', 'http://localhost:3000');
    expect(payload).toBe('http://localhost:3000/bookings/bkg_clay_001');
    const decoded = decodeQrFromModel(payload);
    expect(decoded).not.toBeNull();
    expect(decoded?.data).toBe(payload);
  });

  it('produces crisp single-path SVG data with 4-module quiet zone for deployed URLs', () => {
    const payloads = [
      buildBookingQrPayload('bkg_class_99', 'https://joinio-demo.vercel.app'),
      buildBookingQrPayload('bkg_evt_12', 'https://joinio.app'),
    ];
    for (const p of payloads) {
      const model = buildQrSvgModel(p);
      expect(model.pathData.startsWith('M')).toBe(true);
      expect(model.viewBoxSize).toBe(model.moduleCount + 8);
      const decoded = decodeQrFromModel(p);
      expect(decoded?.data).toBe(p);
    }
  });
});

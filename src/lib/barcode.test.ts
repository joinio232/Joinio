import { BinaryBitmap, Code128Reader, HybridBinarizer, RGBLuminanceSource } from '@zxing/library';
import { describe, expect, it } from 'vitest';
import { buildCode128SvgModel } from './barcode';

/** Rasterizes our SVG barcode path (`M<x> 0h<w>v<h>h-<w>z`) into grayscale luminance bytes for ZXing decoding. */
function decodeBarcodeFromSvgModel(text: string, scale = 3): string {
  const model = buildCode128SvgModel(text);
  const imgW = model.viewBoxWidth * scale;
  const imgH = model.viewBoxHeight * scale;
  const luminances = new Uint8ClampedArray(imgW * imgH);
  luminances.fill(255);

  const rectRegex = /M(\d+)\s+0h(\d+)v\d+h-\d+z/g;
  let match: RegExpExecArray | null;
  while ((match = rectRegex.exec(model.pathData)) !== null) {
    const startX = Number(match[1]) * scale;
    const widthPx = Number(match[2]) * scale;
    for (let y = 0; y < imgH; y += 1) {
      const rowOffset = y * imgW;
      for (let x = startX; x < startX + widthPx; x += 1) {
        luminances[rowOffset + x] = 0;
      }
    }
  }

  const source = new RGBLuminanceSource(luminances, imgW, imgH);
  const bitmap = new BinaryBitmap(new HybridBinarizer(source));
  const result = new Code128Reader().decode(bitmap);
  return result.getText();
}

describe('Booking ticket real ISO/IEC 15417 Code 128 barcode generator', () => {
  it('encodes Joinio booking references so ZXing Code128Reader decodes exact values', () => {
    const samples = ['JN-8AED4B', 'JN-150F15', 'JN-000000', 'JN-ZZZZ99', 'BKG-2026-PASS'];
    for (const ref of samples) {
      const model = buildCode128SvgModel(ref);
      expect(model.text).toBe(ref);
      expect(model.pathData.startsWith('M10 ')).toBe(true);
      expect(decodeBarcodeFromSvgModel(ref)).toBe(ref);
    }
  });

  it('encodes every printable ASCII character (32..126) faithfully via Code 128B', () => {
    expect(decodeBarcodeFromSvgModel('A B C')).toBe('A B C');
    let ascii = '';
    for (let code = 33; code <= 126; code += 1) {
      ascii += String.fromCharCode(code);
    }
    // Verify in clean segments across the entire ASCII printable range
    for (let i = 0; i < ascii.length; i += 10) {
      const chunk = ascii.slice(i, i + 10);
      expect(decodeBarcodeFromSvgModel(chunk)).toBe(chunk);
    }
  });

  it('normalizes blank or unsupported inputs cleanly without failing render', () => {
    expect(buildCode128SvgModel('   ').text).toBe('JOINIO');
    expect(decodeBarcodeFromSvgModel('   ')).toBe('JOINIO');
    expect(decodeBarcodeFromSvgModel('JN-01\u2014TEST')).toBe('JN-01?TEST');
  });
});

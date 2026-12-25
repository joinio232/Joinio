const QUIET_ZONE_MODULES = 10;
const BAR_HEIGHT_UNITS = 34;
const START_CODE_B = 104;
const STOP_CODE = 106;

/**
 * ISO/IEC 15417 Code 128 bar/space width patterns (indices 0..106).
 * Patterns 0..105 have 6 alternating bar/space widths totaling 11 modules;
 * index 106 (Stop) has 7 widths totaling 13 modules.
 */
const CODE128_PATTERNS: readonly string[] = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];

export interface BarcodeSvgModel {
  text: string;
  viewBoxWidth: number;
  viewBoxHeight: number;
  pathData: string;
}

function normalizeCode128Text(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'JOINIO';
  let safe = '';
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    safe += code >= 32 && code <= 126 ? trimmed[i] : '?';
  }
  return safe;
}

/**
 * Generates an ISO/IEC 15417 compliant Code 128B barcode merged into a single crisp SVG path
 * with 10-module quiet zones on both ends so camera/laser scanners read exact bar-space ratios.
 */
export function buildCode128SvgModel(rawText: string): BarcodeSvgModel {
  const text = normalizeCode128Text(rawText);
  const symbolCodes: number[] = [START_CODE_B];
  let checksum = START_CODE_B;

  for (let i = 0; i < text.length; i += 1) {
    const value = text.charCodeAt(i) - 32;
    symbolCodes.push(value);
    checksum += value * (i + 1);
  }

  symbolCodes.push(checksum % 103);
  symbolCodes.push(STOP_CODE);

  const segments: string[] = [];
  let cursor = QUIET_ZONE_MODULES;

  for (const symbol of symbolCodes) {
    const pattern = CODE128_PATTERNS[symbol];
    for (let i = 0; i < pattern.length; i += 1) {
      const width = Number(pattern[i]);
      const isBar = i % 2 === 0;
      if (isBar) {
        segments.push(`M${cursor} 0h${width}v${BAR_HEIGHT_UNITS}h-${width}z`);
      }
      cursor += width;
    }
  }

  return {
    text,
    viewBoxWidth: cursor + QUIET_ZONE_MODULES,
    viewBoxHeight: BAR_HEIGHT_UNITS,
    pathData: segments.join(''),
  };
}

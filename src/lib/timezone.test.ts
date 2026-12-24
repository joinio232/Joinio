import { describe, expect, it } from 'vitest';
import {
  formatCurrencyCents,
  formatDayInZone,
  formatLocalTimeLabel,
  formatMoneyCents,
  formatTimeInZone,
  getZoneParts,
  isValidTimeZone,
  localDateTimeToUtcIso,
} from './timezone';

describe('timezone DST and formatting utilities', () => {
  it('validates IANA time zones cleanly', () => {
    expect(isValidTimeZone('Australia/Melbourne')).toBe(true);
    expect(isValidTimeZone('America/New_York')).toBe(true);
    expect(isValidTimeZone('UTC')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus_Mons')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
  });

  it('converts local wall times across Australia/Melbourne spring-forward DST (Oct 2026)', () => {
    // Before DST: Oct 3, 2026 is AEST (UTC+10) -> 07:00 = 2026-10-02T21:00:00Z
    const pre = localDateTimeToUtcIso('2026-10-03', '07:00', 'Australia/Melbourne');
    expect(pre).toBe('2026-10-02T21:00:00.000Z');
    expect(getZoneParts(pre, 'Australia/Melbourne')).toMatchObject({ dateStr: '2026-10-03', timeStr: '07:00', weekday: 6 });

    // After DST (2am->3am on Oct 4): Oct 4, 2026 is AEDT (UTC+11) -> 07:00 = 2026-10-03T20:00:00Z
    const post = localDateTimeToUtcIso('2026-10-04', '07:00', 'Australia/Melbourne');
    expect(post).toBe('2026-10-03T20:00:00.000Z');
    expect(getZoneParts(post, 'Australia/Melbourne')).toMatchObject({ dateStr: '2026-10-04', timeStr: '07:00', weekday: 0 });
  });

  it('converts local wall times across Australia/Melbourne fall-back DST (Apr 2026)', () => {
    // Before fall-back: Apr 4, 2026 is AEDT (UTC+11) -> 07:00 = 2026-04-03T20:00:00Z
    expect(localDateTimeToUtcIso('2026-04-04', '07:00', 'Australia/Melbourne')).toBe('2026-04-03T20:00:00.000Z');
    // After fall-back: Apr 5, 2026 is AEST (UTC+10) -> 07:00 = 2026-04-04T21:00:00Z
    expect(localDateTimeToUtcIso('2026-04-05', '07:00', 'Australia/Melbourne')).toBe('2026-04-04T21:00:00.000Z');
  });

  it('formats times and days strictly in the target IANA time zone', () => {
    const iso = '2026-10-02T21:00:00.000Z'; // 2026-10-03 07:00 Melbourne
    expect(formatTimeInZone(iso, 'Australia/Melbourne').toLowerCase()).toContain('7:00');
    expect(formatDayInZone(iso, 'Australia/Melbourne', new Date('2026-10-02T20:00:00.000Z'))).toBe('Today');
    expect(formatDayInZone(iso, 'Australia/Melbourne', new Date('2026-10-01T20:00:00.000Z'))).toBe('Tomorrow');
    expect(formatLocalTimeLabel('06:30')).toBe('6:30 am');
    expect(formatLocalTimeLabel('18:05')).toBe('6:05 pm');
  });

  it('formats integer minor-unit money safely without float drift', () => {
    expect(formatMoneyCents(0)).toBe('Free');
    expect(formatMoneyCents(1500)).toBe('$15');
    expect(formatMoneyCents(2550)).toBe('$25.50');
    expect(formatMoneyCents(50, 'USD')).toBe('USD $0.50');
    expect(formatCurrencyCents(0)).toBe('$0');
    expect(formatCurrencyCents(0, 'USD')).toBe('USD $0');
    expect(formatCurrencyCents(50)).toBe('$0.50');
    expect(formatCurrencyCents(6500)).toBe('$65');
  });
});

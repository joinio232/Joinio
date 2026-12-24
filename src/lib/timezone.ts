export interface TimeZoneOption {
  value: string;
  label: string;
}

export const COMMON_TIMEZONES: readonly TimeZoneOption[] = [
  { value: 'Australia/Melbourne', label: 'Melbourne (Australia/Melbourne)' },
  { value: 'Australia/Sydney', label: 'Sydney (Australia/Sydney)' },
  { value: 'Australia/Brisbane', label: 'Brisbane (Australia/Brisbane)' },
  { value: 'Australia/Adelaide', label: 'Adelaide (Australia/Adelaide)' },
  { value: 'Australia/Perth', label: 'Perth (Australia/Perth)' },
  { value: 'Australia/Hobart', label: 'Hobart (Australia/Hobart)' },
  { value: 'Australia/Darwin', label: 'Darwin (Australia/Darwin)' },
  { value: 'Pacific/Auckland', label: 'Auckland (Pacific/Auckland)' },
  { value: 'Asia/Singapore', label: 'Singapore (Asia/Singapore)' },
  { value: 'Asia/Tokyo', label: 'Tokyo (Asia/Tokyo)' },
  { value: 'Europe/London', label: 'London (Europe/London)' },
  { value: 'America/New_York', label: 'New York (America/New_York)' },
  { value: 'America/Los_Angeles', label: 'Los Angeles (America/Los_Angeles)' },
  { value: 'UTC', label: 'UTC' },
];

export function isValidTimeZone(tz: string): boolean {
  const trimmed = tz.trim();
  if (!trimmed || (trimmed !== 'UTC' && !trimmed.includes('/'))) return false;
  try {
    new Intl.DateTimeFormat('en-AU', { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

export function normalizeTimeZoneInput(tz: string | undefined, fallback = 'Australia/Melbourne'): string {
  const trimmed = tz?.trim();
  if (!trimmed) return fallback;
  return trimmed;
}

export interface ZoneWallParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  dateStr: string;
  timeStr: string;
  /** 0 = Sunday .. 6 = Saturday, matching JS Date.getDay() and Postgres extract(dow). */
  weekday: number;
}

export function getZoneParts(isoOrMs: string | number | Date, timeZone: string): ZoneWallParts {
  const date = isoOrMs instanceof Date ? isoOrMs : new Date(isoOrMs);
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts: Record<string, number> = {};
  for (const part of fmt.formatToParts(date)) {
    if (part.type !== 'literal') {
      parts[part.type] = Number(part.value);
    }
  }
  const year = parts.year;
  const month = parts.month;
  const day = parts.day;
  const hour = parts.hour === 24 ? 0 : parts.hour;
  const minute = parts.minute;
  const second = parts.second;

  const pad = (n: number) => String(n).padStart(2, '0');
  const dateStr = `${year}-${pad(month)}-${pad(day)}`;
  const timeStr = `${pad(hour)}:${pad(minute)}`;
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();

  return { year, month, day, hour, minute, second, dateStr, timeStr, weekday };
}

/**
 * Converts a local wall-clock date (`YYYY-MM-DD`) and time (`HH:MM` or `HH:MM:SS`)
 * in an explicit IANA timezone into a UTC ISO timestamp. Never depends on browser local TZ.
 */
export function localDateTimeToUtcIso(dateStr: string, timeStr: string, timeZone: string): string {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  const timeMatch = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(timeStr.trim());
  if (!dateMatch || !timeMatch) {
    throw new Error('Invalid local date or time format.');
  }

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  const second = Number(timeMatch[3] ?? '0');

  const checkDate = new Date(Date.UTC(year, month - 1, day));
  if (
    checkDate.getUTCFullYear() !== year ||
    checkDate.getUTCMonth() + 1 !== month ||
    checkDate.getUTCDate() !== day ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    throw new Error('Invalid calendar date or time value.');
  }

  const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute, second);

  const p1 = getZoneParts(targetAsUtc, timeZone);
  const obs1 = Date.UTC(p1.year, p1.month - 1, p1.day, p1.hour, p1.minute, p1.second);
  const t1 = targetAsUtc - (obs1 - targetAsUtc);

  const p2 = getZoneParts(t1, timeZone);
  const obs2 = Date.UTC(p2.year, p2.month - 1, p2.day, p2.hour, p2.minute, p2.second);
  const t2 = targetAsUtc - (obs2 - t1);

  return new Date(t2).toISOString();
}

export function isValidDateStr(dateStr: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const check = new Date(Date.UTC(y, mo - 1, d));
  return check.getUTCFullYear() === y && check.getUTCMonth() + 1 === mo && check.getUTCDate() === d;
}

export function isValidTimeStr(timeStr: string): boolean {
  const m = /^(\d{2}):(\d{2})$/.exec(timeStr.trim());
  if (!m) return false;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h >= 0 && h <= 23 && min >= 0 && min <= 59;
}

export function addDaysDateStr(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function diffDaysDateStr(fromDate: string, toDate: string): number {
  const [y1, m1, d1] = fromDate.split('-').map(Number);
  const [y2, m2, d2] = toDate.split('-').map(Number);
  const a = Date.UTC(y1, m1 - 1, d1);
  const b = Date.UTC(y2, m2 - 1, d2);
  return Math.round((b - a) / 86_400_000);
}

export function weekdayOfDateStr(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function todayDateStrInZone(timeZone: string, now = new Date()): string {
  return getZoneParts(now, timeZone).dateStr;
}

export function getZoneShortName(isoOrDate: string | Date, timeZone: string): string {
  try {
    const date = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
    const parts = new Intl.DateTimeFormat('en-AU', { timeZone, timeZoneName: 'short' }).formatToParts(date);
    return parts.find((p) => p.type === 'timeZoneName')?.value ?? timeZone;
  } catch {
    return timeZone;
  }
}

export function formatDayInZone(isoOrDateStr: string, timeZone: string, now = new Date()): string {
  const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(isoOrDateStr);
  const dateStr = isDateOnly ? isoOrDateStr : getZoneParts(isoOrDateStr, timeZone).dateStr;
  const today = todayDateStrInZone(timeZone, now);
  const tomorrow = addDaysDateStr(today, 1);
  if (dateStr === today) return 'Today';
  if (dateStr === tomorrow) return 'Tomorrow';

  const iso = isDateOnly ? localDateTimeToUtcIso(dateStr, '12:00', timeZone) : isoOrDateStr;
  return new Intl.DateTimeFormat('en-AU', {
    timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date(iso));
}

export function formatTimeInZone(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-AU', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(iso));
}

export function formatLocalTimeLabel(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(m)) return hhmm;
  const suffix = h >= 12 ? 'pm' : 'am';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

/** Formats an integer minor-unit currency value without turning 0 into "Free" (for financial ledgers). */
export function formatCurrencyCents(cents: number, currency = 'AUD'): string {
  const dollars = (cents / 100).toFixed(2);
  const clean = dollars.endsWith('.00') ? dollars.slice(0, -3) : dollars;
  return currency === 'AUD' ? `$${clean}` : `${currency} $${clean}`;
}

export function formatMoneyCents(cents: number, currency = 'AUD'): string {
  if (cents === 0) return 'Free';
  return formatCurrencyCents(cents, currency);
}

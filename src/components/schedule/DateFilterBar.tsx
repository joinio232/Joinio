import { CalendarDays, X } from 'lucide-react';
import { useMemo } from 'react';
import { cx } from '../../lib/cx';
import { addDaysDateStr, getZoneParts, todayDateStrInZone } from '../../lib/timezone';

export type DatePreset = 'all' | 'today' | 'tomorrow' | 'week' | 'custom';

export interface DateFilterValue {
  preset: DatePreset;
  date: string;
}

export const INITIAL_DATE_FILTER: DateFilterValue = { preset: 'all', date: '' };

const DATE_PRESETS: Array<{ value: Exclude<DatePreset, 'custom'>; label: string }> = [
  { value: 'all', label: 'All dates' },
  { value: 'today', label: 'Today' },
  { value: 'tomorrow', label: 'Tomorrow' },
  { value: 'week', label: 'Next 7 days' },
];

export function getDateBounds(timeZone = 'Australia/Melbourne', now = new Date()) {
  const todayKey = todayDateStrInZone(timeZone, now);
  return {
    timeZone,
    todayKey,
    tomorrowKey: addDaysDateStr(todayKey, 1),
    weekEndKey: addDaysDateStr(todayKey, 6),
  };
}

export function matchesDateFilter(
  iso: string,
  filter: DateFilterValue,
  bounds: ReturnType<typeof getDateBounds>,
  itemTimeZone?: string,
): boolean {
  if (filter.preset === 'all') return true;
  const tz = itemTimeZone || bounds.timeZone;
  const activityDay = getZoneParts(iso, tz).dateStr;
  if (filter.preset === 'today') return activityDay === bounds.todayKey;
  if (filter.preset === 'tomorrow') return activityDay === bounds.tomorrowKey;
  if (filter.preset === 'week') return activityDay >= bounds.todayKey && activityDay <= bounds.weekEndKey;
  return !filter.date || activityDay === filter.date;
}

export function DateFilterBar({
  value,
  onChange,
  timeZone = 'Australia/Melbourne',
}: {
  value: DateFilterValue;
  onChange: (next: DateFilterValue) => void;
  timeZone?: string;
}) {
  const { todayKey, tomorrowKey } = useMemo(() => getDateBounds(timeZone), [timeZone]);

  const onDateInput = (picked: string) => {
    if (!picked) {
      onChange(INITIAL_DATE_FILTER);
    } else if (picked === todayKey) {
      onChange({ preset: 'today', date: picked });
    } else if (picked === tomorrowKey) {
      onChange({ preset: 'tomorrow', date: picked });
    } else {
      onChange({ preset: 'custom', date: picked });
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="mr-1 inline-flex items-center gap-1.5 text-xs font-semibold tracking-wide text-ink-3 uppercase">
        <CalendarDays className="size-3.5" aria-hidden="true" />
        Date:
      </span>
      {DATE_PRESETS.map((preset) => {
        const active = value.preset === preset.value;
        return (
          <button
            key={preset.value}
            type="button"
            onClick={() => onChange({ preset: preset.value, date: '' })}
            aria-pressed={active}
            className={cx(
              'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
              active ? 'border-ink bg-ink text-paper' : 'border-line bg-paper text-ink-2 hover:border-ink/40 hover:text-ink',
            )}
          >
            {preset.label}
          </button>
        );
      })}
      <div className="relative flex items-center">
        <input
          type="date"
          value={value.date}
          onChange={(e) => onDateInput(e.target.value)}
          aria-label="Pick a specific date"
          className={cx(
            'h-7 rounded-full border bg-surface px-3 text-xs font-medium text-ink transition-colors focus:border-ink focus:outline-none',
            value.preset === 'custom' ? 'border-ink bg-ink/5 pr-7' : 'border-line text-ink-2 hover:border-ink/40',
          )}
        />
        {value.date && (
          <button
            type="button"
            onClick={() => onChange(INITIAL_DATE_FILTER)}
            aria-label="Clear selected date"
            className="absolute right-1.5 grid size-5 place-items-center rounded-full text-ink-3 hover:bg-paper-2 hover:text-ink"
          >
            <X className="size-3" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}

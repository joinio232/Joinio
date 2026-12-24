import { Clock, MapPin, UserRound } from 'lucide-react';
import { useId, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { PublicScheduleItemView, ScheduleItemView } from '../../lib/backend/types';
import { cx } from '../../lib/cx';
import { durationLabel, initials } from '../../lib/format';
import {
  addDaysDateStr,
  formatDayInZone,
  formatTimeInZone,
  getZoneParts,
  getZoneShortName,
  todayDateStrInZone,
} from '../../lib/timezone';
import { Badge } from '../ui/Badge';

export type BoardScheduleItem = ScheduleItemView | PublicScheduleItemView;

function StatusBadge({ item }: { item: BoardScheduleItem }) {
  if (item.status === 'cancelled') return <Badge tone="danger">Cancelled</Badge>;
  if (item.status === 'draft') return <Badge tone="warn">Draft</Badge>;
  if (item.status === 'completed') return <Badge tone="neutral">Completed</Badge>;
  if (item.status === 'published') return <Badge tone="success">Published</Badge>;
  return <Badge tone="neutral">Scheduled</Badge>;
}

function splitTimeForDisplay(iso: string, timeZone: string) {
  const parts = getZoneParts(iso, timeZone);
  const h12 = parts.hour % 12 || 12;
  const period = parts.hour < 12 ? 'am' : 'pm';
  return {
    time: `${h12}:${String(parts.minute).padStart(2, '0')}`,
    period,
    tzShort: getZoneShortName(iso, timeZone),
  };
}

export function ScheduleRow({
  item,
  action,
  fallbackImageUrl,
  showDate = false,
  index = 0,
}: {
  item: BoardScheduleItem;
  action?: ReactNode;
  fallbackImageUrl?: string | null;
  showDate?: boolean;
  index?: number;
}) {
  const { time, period, tzShort } = splitTimeForDisplay(item.startsAt, item.timezone);
  const cancelled = item.status === 'cancelled';
  const imageSrc = item.coverUrl ?? fallbackImageUrl ?? null;
  const place = item.location || [item.suburb, item.city].filter(Boolean).join(', ');

  return (
    <li
      className={cx(
        'group relative grid animate-[rise_0.45s_cubic-bezier(0.2,0.8,0.2,1)_both] grid-cols-[5.5rem_1fr] gap-x-4 gap-y-3 rounded-card border border-line bg-surface p-4 transition-[border-color,box-shadow] hover:border-[var(--host)]/35 hover:shadow-lift sm:grid-cols-[6.5rem_10rem_1fr_auto] sm:items-center sm:p-5',
        cancelled && 'bg-surface/60',
      )}
      style={{ animationDelay: `${Math.min(index, 8) * 55}ms` }}
    >
      <span className="absolute inset-y-4 left-0 w-[3px] rounded-r-full bg-[var(--host)] sm:inset-y-5" aria-hidden="true" />
      <div className={cx('order-2 leading-none sm:order-1', cancelled && 'opacity-55')}>
        {showDate && <p className="mb-1 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">{formatDayInZone(item.startsAt, item.timezone)}</p>}
        <p className="font-display text-[24px] font-semibold tracking-[-0.03em] tabular-nums sm:text-[28px]">
          {time}
          <span className="ml-0.5 text-sm font-medium tracking-normal text-ink-3">{period}</span>
        </p>
        <p className="mt-1.5 flex items-center gap-1 text-[12px] text-ink-3">
          <Clock className="size-3" aria-hidden="true" />
          {durationLabel(item.durationMinutes)}
        </p>
        <p className="mt-0.5 text-[11px] text-ink-3">{tzShort}</p>
      </div>

      <div
        className={cx(
          'relative order-1 col-span-2 aspect-[16/10] w-full overflow-hidden rounded-2xl bg-[var(--host-soft)] sm:order-2 sm:col-span-1 sm:w-40',
          cancelled && 'opacity-60 grayscale',
        )}
      >
        {imageSrc ? (
          <img
            src={imageSrc}
            alt=""
            loading="lazy"
            className="size-full object-cover transition-transform duration-500 ease-out group-hover:scale-105"
          />
        ) : (
          <span
            aria-hidden="true"
            className="grid size-full place-items-center font-display text-2xl font-bold tracking-tight text-[var(--host)]/45"
          >
            {initials(item.title)}
          </span>
        )}
      </div>

      <div className="order-3 min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <p className="text-[11px] font-semibold tracking-[0.08em] text-[var(--host)] uppercase">
            {item.sourceKind === 'event' ? 'Event' : 'Class'}
          </p>
          <span aria-hidden="true" className="text-ink-3/60">·</span>
          <span className="text-xs font-medium text-ink-3">{item.categoryName}</span>
        </div>
        <h3 className={cx('mt-0.5 text-lg leading-tight sm:text-xl', cancelled && 'text-ink-3 line-through decoration-1')}>
          {item.title}
        </h3>
        <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-2">
          {item.leader && (
            <span className="flex items-center gap-1">
              <UserRound className="size-3.5 text-ink-3" aria-hidden="true" />
              {item.leader}
            </span>
          )}
          {place && (
            <span className="flex items-center gap-1">
              <MapPin className="size-3.5 text-ink-3" aria-hidden="true" />
              {place}
            </span>
          )}
        </p>
        {cancelled && item.cancellationReason && (
          <p className="mt-1 text-xs text-danger">Reason: {item.cancellationReason}</p>
        )}
      </div>

      <div className="order-4 col-span-2 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3 sm:col-span-1 sm:flex-col sm:items-end sm:justify-center sm:gap-2 sm:border-0 sm:pt-0">
        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
          <StatusBadge item={item} />
          <Badge tone="outline">{item.priceSummary}</Badge>
        </div>
        <p className="text-xs font-medium text-ink-3">
          {item.capacity === null ? 'Unlimited capacity' : `Capacity: ${item.capacity}`}
        </p>
        {action}
      </div>

      <span className="sr-only">
        {formatTimeInZone(item.startsAt, item.timezone)}, {durationLabel(item.durationMinutes)}
      </span>
    </li>
  );
}

/**
 * Timezone-aware day strip (`days` days in `timeZone`) plus the selected day's persisted items.
 */
export function ScheduleBoard({
  items,
  days = 14,
  timeZone = 'Australia/Melbourne',
  hostCoverUrl,
  renderAction,
  label,
}: {
  items: BoardScheduleItem[];
  days?: number;
  timeZone?: string;
  hostCoverUrl?: string | null;
  renderAction?: (item: BoardScheduleItem) => ReactNode;
  label: string;
}) {
  const byDay = useMemo(() => {
    const map = new Map<string, BoardScheduleItem[]>();
    for (const item of items) {
      const key = getZoneParts(item.startsAt, item.timezone || timeZone).dateStr;
      map.set(key, [...(map.get(key) ?? []), item]);
    }
    return map;
  }, [items, timeZone]);

  const strip = useMemo(() => {
    const todayStr = todayDateStrInZone(timeZone);
    return Array.from({ length: days }, (_, i) => addDaysDateStr(todayStr, i));
  }, [days, timeZone]);

  const firstWithItems = strip.find((d) => byDay.has(d));
  const [selected, setSelected] = useState<string | null>(null);
  const activeKey = selected && strip.includes(selected) ? selected : (firstWithItems ?? strip[0]);
  const list = byDay.get(activeKey) ?? [];
  const lastStripDay = strip[strip.length - 1];
  const laterItems = useMemo(
    () =>
      items
        .filter((item) => getZoneParts(item.startsAt, item.timezone || timeZone).dateStr > lastStripDay)
        .sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
    [items, timeZone, lastStripDay],
  );
  const tabsId = useId();

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: strip.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const targetDay = strip[Math.max(0, Math.min(strip.length - 1, next))];
    setSelected(targetDay);
    document.getElementById(`${tabsId}-tab-${targetDay}`)?.focus();
  };

  return (
    <div>
      <div
        role="tablist"
        aria-label={label}
        className="-mx-4 flex snap-x gap-2 overflow-x-auto px-4 pb-2 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden"
      >
        {strip.map((dateStr, index) => {
          const count =
            byDay.get(dateStr)?.filter((a) => a.status === 'scheduled' || a.status === 'published').length ?? 0;
          const active = dateStr === activeKey;
          const [year, month, dayNum] = dateStr.split('-').map(Number);
          const middayUtc = new Date(Date.UTC(year, month - 1, dayNum, 12, 0, 0));
          const weekdayLabel = new Intl.DateTimeFormat('en-AU', { timeZone: 'UTC', weekday: 'short' }).format(middayUtc);

          return (
            <button
              key={dateStr}
              type="button"
              role="tab"
              id={`${tabsId}-tab-${dateStr}`}
              aria-selected={active}
              aria-controls={`${tabsId}-panel`}
              tabIndex={active ? 0 : -1}
              onKeyDown={(e) => onTabKeyDown(e, index)}
              aria-label={`${formatDayInZone(dateStr, timeZone)}, ${count} ${count === 1 ? 'item' : 'items'}`}
              onClick={() => setSelected(dateStr)}
              className={cx(
                'flex w-[60px] shrink-0 snap-start flex-col items-center gap-0.5 rounded-2xl border py-2.5 transition-[background-color,border-color,color,scale] duration-200 active:scale-95',
                active
                  ? 'border-ink bg-ink text-paper'
                  : count
                    ? 'border-line-strong bg-surface text-ink hover:border-ink/50'
                    : 'border-transparent text-ink-3 hover:bg-surface/60',
              )}
            >
              <span className={cx('text-[11px] font-semibold tracking-wide uppercase', active ? 'text-paper/70' : 'text-ink-3')}>
                {weekdayLabel}
              </span>
              <span className="font-display text-xl leading-tight font-semibold tabular-nums">{dayNum}</span>
              <span className="flex h-1.5 items-center gap-0.5" aria-hidden="true">
                {Array.from({ length: Math.min(count, 3) }, (_, i) => (
                  <span key={i} className={cx('size-1 rounded-full', active ? 'bg-paper' : 'bg-[var(--host)]')} />
                ))}
              </span>
            </button>
          );
        })}
      </div>

      <div role="tabpanel" id={`${tabsId}-panel`} aria-labelledby={`${tabsId}-tab-${activeKey}`} className="mt-6">
        <p className="eyebrow">{formatDayInZone(activeKey, timeZone)}</p>
        {list.length ? (
          <ul key={activeKey} className="mt-3 flex flex-col gap-3">
            {list.map((item, i) => (
              <ScheduleRow key={item.id} item={item} fallbackImageUrl={hostCoverUrl} index={i} action={renderAction?.(item)} />
            ))}
          </ul>
        ) : (
          <p key={activeKey} className="mt-3 animate-fade rounded-card border border-dashed border-line-strong px-5 py-8 text-center text-ink-3">
            Nothing scheduled on this day.
          </p>
        )}
      </div>

      {laterItems.length > 0 && (
        <section className="mt-10 border-t border-line pt-8" aria-labelledby={`${tabsId}-later`}>
          <h3 id={`${tabsId}-later`} className="eyebrow">
            Later upcoming
          </h3>
          <ul className="mt-3 flex flex-col gap-3">
            {laterItems.map((item, i) => (
              <ScheduleRow key={item.id} item={item} showDate fallbackImageUrl={hostCoverUrl} index={i} action={renderAction?.(item)} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

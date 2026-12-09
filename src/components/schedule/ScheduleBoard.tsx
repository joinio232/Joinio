import { Clock, MapPin, UserRound } from 'lucide-react';
import { useId, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { ActivityView } from '../../lib/backend/types';
import { cx } from '../../lib/cx';
import { dayKey, dayLabel, durationLabel, formatTime, timeParts } from '../../lib/format';
import { Badge } from '../ui/Badge';

const KIND_LABEL = { class: 'Class', event: 'Event' } as const;

function Availability({ activity }: { activity: ActivityView }) {
  if (activity.status === 'cancelled') return <Badge tone="danger">Cancelled</Badge>;
  if (activity.capacity === null) return <span className="text-sm text-ink-2">{activity.spotsTaken} going</span>;
  const left = activity.capacity - activity.spotsTaken;
  if (left <= 0) return <Badge tone="ink">Full</Badge>;
  return (
    <span className={cx('text-sm font-medium', left <= 2 ? 'text-ember-strong' : 'text-ink-2')}>
      {left} {left === 1 ? 'spot' : 'spots'} left
    </span>
  );
}

export function ActivityRow({ activity, action, index = 0 }: { activity: ActivityView; action?: ReactNode; index?: number }) {
  const { time, period } = timeParts(activity.startsAt);
  const cancelled = activity.status === 'cancelled';
  const capacityPct = activity.capacity ? Math.min(100, (activity.spotsTaken / activity.capacity) * 100) : null;
  return (
    <li
      className={cx(
        'group relative grid animate-[rise_0.45s_cubic-bezier(0.2,0.8,0.2,1)_both] grid-cols-[4.5rem_1fr] gap-x-4 gap-y-3 rounded-card border border-line bg-surface p-4 transition-[border-color,box-shadow] hover:border-[var(--host)]/35 hover:shadow-lift sm:grid-cols-[5.5rem_1fr_auto] sm:items-center sm:p-5',
        cancelled && 'bg-surface/60',
      )}
      style={{ animationDelay: `${index * 55}ms` }}
    >
      <span className="absolute inset-y-4 left-0 w-[3px] rounded-r-full bg-[var(--host)] sm:inset-y-5" aria-hidden="true" />
      <div className={cx('leading-none', cancelled && 'opacity-50')}>
        <p className="font-display text-[26px] font-semibold tracking-[-0.03em] tabular-nums sm:text-3xl">
          {time}
          <span className="ml-0.5 text-sm font-medium tracking-normal text-ink-3">{period}</span>
        </p>
        <p className="mt-1.5 flex items-center gap-1 text-[12px] text-ink-3">
          <Clock className="size-3" aria-hidden="true" />
          {durationLabel(activity.durationMinutes)}
        </p>
      </div>
      <div className="min-w-0">
        <p className="text-[11px] font-semibold tracking-[0.08em] text-[var(--host)] uppercase">{KIND_LABEL[activity.kind]}</p>
        <h3 className={cx('mt-0.5 text-lg leading-tight sm:text-xl', cancelled && 'text-ink-3 line-through decoration-1')}>{activity.title}</h3>
        <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-2">
          {activity.leader && (
            <span className="flex items-center gap-1">
              <UserRound className="size-3.5 text-ink-3" aria-hidden="true" />
              {activity.leader}
            </span>
          )}
          {activity.location && (
            <span className="flex items-center gap-1">
              <MapPin className="size-3.5 text-ink-3" aria-hidden="true" />
              {activity.location}
            </span>
          )}
        </p>
      </div>
      <div className="col-span-2 flex items-center justify-between gap-4 border-t border-line pt-3 sm:col-span-1 sm:flex-col sm:items-end sm:justify-center sm:gap-2 sm:border-0 sm:pt-0">
        <div className="flex flex-col gap-1.5 sm:items-end">
          <Availability activity={activity} />
          {capacityPct !== null && !cancelled && (
            <span className="h-1 w-24 overflow-hidden rounded-full bg-paper-2" aria-hidden="true">
              <span className="block h-full rounded-full bg-[var(--host)]" style={{ width: `${capacityPct}%` }} />
            </span>
          )}
        </div>
        {action}
      </div>
      <span className="sr-only">
        {formatTime(activity.startsAt)}, {durationLabel(activity.durationMinutes)}
      </span>
    </li>
  );
}

/**
 * A day strip (next `days` days) plus the selected day's sessions.
 * Days without sessions stay visible but quiet, so gaps in the week read honestly.
 */
export function ScheduleBoard({
  activities,
  days = 14,
  renderAction,
  label,
}: {
  activities: ActivityView[];
  days?: number;
  renderAction?: (activity: ActivityView) => ReactNode;
  label: string;
}) {
  const byDay = useMemo(() => {
    const map = new Map<string, ActivityView[]>();
    for (const a of activities) {
      const key = dayKey(a.startsAt);
      map.set(key, [...(map.get(key) ?? []), a]);
    }
    return map;
  }, [activities]);

  const strip = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return Array.from({ length: days }, (_, i) => {
      const d = new Date(today);
      d.setDate(today.getDate() + i);
      return d;
    });
  }, [days]);

  const firstWithSessions = strip.find((d) => byDay.has(dayKey(d)));
  const [selected, setSelected] = useState<string | null>(null);
  const activeKey = selected ?? (firstWithSessions ? dayKey(firstWithSessions) : dayKey(strip[0]));
  const activeDate = strip.find((d) => dayKey(d) === activeKey) ?? strip[0];
  const list = byDay.get(activeKey) ?? [];
  const tabsId = useId();

  // Tabs pattern: one tab stop for the strip; arrow keys, Home and End move between days.
  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: strip.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const day = strip[Math.max(0, Math.min(strip.length - 1, next))];
    setSelected(dayKey(day));
    document.getElementById(`${tabsId}-tab-${dayKey(day)}`)?.focus();
  };

  return (
    <div>
      <div
        role="tablist"
        aria-label={label}
        className="-mx-4 flex snap-x gap-2 overflow-x-auto px-4 pb-2 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden"
      >
        {strip.map((d, index) => {
          const key = dayKey(d);
          const count = byDay.get(key)?.filter((a) => a.status === 'scheduled').length ?? 0;
          const active = key === activeKey;
          return (
            <button
              key={key}
              type="button"
              role="tab"
              id={`${tabsId}-tab-${key}`}
              aria-selected={active}
              aria-controls={`${tabsId}-panel`}
              tabIndex={active ? 0 : -1}
              onKeyDown={(e) => onTabKeyDown(e, index)}
              aria-label={`${dayLabel(d)}, ${count} ${count === 1 ? 'session' : 'sessions'}`}
              onClick={() => setSelected(key)}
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
                {d.toLocaleDateString('en-AU', { weekday: 'short' })}
              </span>
              <span className="font-display text-xl leading-tight font-semibold tabular-nums">{d.getDate()}</span>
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
        <p className="eyebrow">{dayLabel(activeDate)}</p>
        {list.length ? (
          <ul key={activeKey} className="mt-3 flex flex-col gap-3">
            {list.map((a, i) => (
              <ActivityRow key={a.id} activity={a} index={i} action={renderAction?.(a)} />
            ))}
          </ul>
        ) : (
          <p key={activeKey} className="mt-3 animate-fade rounded-card border border-dashed border-line-strong px-5 py-8 text-center text-ink-3">
            Nothing on this day.
          </p>
        )}
      </div>
    </div>
  );
}

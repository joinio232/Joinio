import { CalendarPlus, Repeat } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { ErrorState } from '../../components/StateViews';
import { Badge } from '../../components/ui/Badge';
import { ButtonLink } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Skeleton } from '../../components/ui/Spinner';
import { type ClassSeriesStatus } from '../../lib/backend';
import { cx } from '../../lib/cx';
import { durationLabel, initials } from '../../lib/format';
import { CLASS_SERIES_STATUS_LABELS, RECURRENCE_FREQUENCY_LABELS, WEEKDAY_SHORT_LABELS } from '../../lib/labels';
import { useHostClassSeries, useWorkspace } from '../../lib/queries';
import { formatLocalTimeLabel, formatMoneyCents } from '../../lib/timezone';

type FilterTab = 'all' | ClassSeriesStatus;

const TABS: Array<{ value: FilterTab; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'paused', label: 'Paused' },
  { value: 'archived', label: 'Archived' },
];

const STATUS_TONE: Record<ClassSeriesStatus, 'success' | 'warn' | 'neutral'> = {
  active: 'success',
  paused: 'warn',
  archived: 'neutral',
};

export default function Classes() {
  const ws = useWorkspace();
  const { host } = ws;
  const canManage = ws.permissions.includes('classes.manage');
  const seriesQuery = useHostClassSeries(host.id);
  const [filter, setFilter] = useState<FilterTab>('all');

  const list = useMemo(() => {
    const all = seriesQuery.data ?? [];
    return filter === 'all' ? all : all.filter((s) => s.status === filter);
  }, [seriesQuery.data, filter]);

  const counts = useMemo(() => {
    const all = seriesQuery.data ?? [];
    return {
      all: all.length,
      active: all.filter((s) => s.status === 'active').length,
      paused: all.filter((s) => s.status === 'paused').length,
      archived: all.filter((s) => s.status === 'archived').length,
    };
  }, [seriesQuery.data]);

  if (seriesQuery.isPending) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-36 w-full !rounded-card" />
        <Skeleton className="h-36 w-full !rounded-card" />
      </div>
    );
  }
  if (seriesQuery.isError) return <ErrorState error={seriesQuery.error} onRetry={() => seriesQuery.refetch()} />;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl">Classes</h2>
          <p className="mt-1 text-sm text-ink-2">
            Reusable class offerings with recurring weekday schedules and individual generated sessions.
          </p>
        </div>
        {canManage && (
          <ButtonLink to="new">
            <CalendarPlus className="size-4" aria-hidden="true" />
            New class
          </ButtonLink>
        )}
      </div>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter classes by status">
        {TABS.map((t) => {
          const active = filter === t.value;
          const cnt = counts[t.value as keyof typeof counts] ?? 0;
          return (
            <button
              key={t.value}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setFilter(t.value)}
              className={cx(
                'inline-flex items-center gap-2 rounded-full border px-4 py-1.5 text-sm font-medium transition-colors',
                active ? 'border-ink bg-ink text-paper' : 'border-line bg-surface text-ink-2 hover:border-ink/40 hover:text-ink',
              )}
            >
              {t.label}
              <span className={cx('text-xs tabular-nums', active ? 'text-paper/75' : 'text-ink-3')}>{cnt}</span>
            </button>
          );
        })}
      </div>

      {list.length === 0 ? (
        <Card className="px-6 py-12 text-center">
          <div className="mx-auto grid size-12 place-items-center rounded-2xl bg-[var(--host-soft)] text-[var(--host)]">
            <Repeat className="size-5" aria-hidden="true" />
          </div>
          <h3 className="mt-4 text-xl">
            {filter === 'all' ? 'No classes yet' : `No ${CLASS_SERIES_STATUS_LABELS[filter as ClassSeriesStatus].toLowerCase()} classes`}
          </h3>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-ink-2">
            Create a class offering once, add weekly time slots and generate sessions into your timetable.
          </p>
          {canManage && filter === 'all' && (
            <ButtonLink to="new" className="mt-5">
              Create your first class
            </ButtonLink>
          )}
        </Card>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {list.map((s) => {
            const img = s.coverUrl ?? host.coverUrl;
            const nowMs = Date.now();
            const upcomingSessions = s.sessions.filter((cs) => cs.status === 'scheduled' && Date.parse(cs.endsAt) > nowMs).length;
            return (
              <li key={s.id}>
                <Link
                  to={s.id}
                  className="group flex h-full flex-col overflow-hidden rounded-card border border-line bg-surface shadow-card transition-[border-color,box-shadow,translate] hover:-translate-y-0.5 hover:border-[var(--host)]/40 hover:shadow-lift"
                >
                  <div className="relative aspect-[16/10] w-full overflow-hidden bg-[var(--host-soft)]">
                    {img ? (
                      <img src={img} alt="" className="size-full object-cover object-center transition-transform duration-500 group-hover:scale-105" />
                    ) : (
                      <span
                        aria-hidden="true"
                        className="grid size-full place-items-center font-display text-4xl font-bold text-[var(--host)]/30"
                      >
                        {initials(s.title)}
                      </span>
                    )}
                    <div className="absolute top-3 left-3 flex flex-wrap gap-1.5">
                      <Badge tone={STATUS_TONE[s.status]}>{CLASS_SERIES_STATUS_LABELS[s.status]}</Badge>
                      <Badge tone="neutral">{s.category.name}</Badge>
                    </div>
                  </div>
                  <div className="flex flex-1 flex-col p-5">
                    <h3 className="text-xl leading-snug">{s.title}</h3>
                    <p className="mt-1 text-xs font-medium text-ink-3">
                      {durationLabel(s.defaultDurationMinutes)}
                      {' · '}
                      {s.defaultCapacity === null ? 'Unlimited capacity' : `${s.defaultCapacity} default capacity`}
                      {' · '}
                      {formatMoneyCents(s.dropInPriceCents, s.currency ?? 'AUD')} drop-in
                    </p>

                    {s.isRecurring ? (
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {s.recurrenceFrequency && (
                          <Badge tone="outline">{RECURRENCE_FREQUENCY_LABELS[s.recurrenceFrequency]}</Badge>
                        )}
                        {s.slots.slice(0, 4).map((slot) => (
                          <Badge key={slot.id} tone="neutral">
                            {WEEKDAY_SHORT_LABELS[slot.dayOfWeek]} {formatLocalTimeLabel(slot.localStartTime)}
                          </Badge>
                        ))}
                        {s.slots.length > 4 && <Badge tone="neutral">+{s.slots.length - 4} more</Badge>}
                      </div>
                    ) : (
                      <p className="mt-3 text-xs text-ink-3">Single / non-recurring offering</p>
                    )}

                    <div className="mt-auto flex items-center justify-between border-t border-line pt-3.5 text-xs font-medium text-ink-2">
                      <span>{upcomingSessions} upcoming {upcomingSessions === 1 ? 'session' : 'sessions'}</span>
                      <span className="text-[var(--host)] group-hover:underline">Manage class →</span>
                    </div>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

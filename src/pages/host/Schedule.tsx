import { CalendarDays, CalendarPlus, List, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { DateFilterBar, getDateBounds, INITIAL_DATE_FILTER, matchesDateFilter, type DateFilterValue } from '../../components/schedule/DateFilterBar';
import { ScheduleBoard, ScheduleRow } from '../../components/schedule/ScheduleBoard';
import { ErrorState } from '../../components/StateViews';
import { ButtonLink } from '../../components/ui/Button';
import { inputClasses } from '../../components/ui/Field';
import { Skeleton } from '../../components/ui/Spinner';
import { cx } from '../../lib/cx';
import { useHostSchedule, useWorkspace } from '../../lib/queries';
import { formatDayInZone, getZoneParts } from '../../lib/timezone';

type KindFilter = 'all' | 'class_session' | 'event';
type StatusFilter = 'upcoming' | 'all' | 'draft' | 'cancelled' | 'past';
type ViewMode = 'calendar' | 'list';

export default function Schedule() {
  const ws = useWorkspace();
  const { host } = ws;
  const hostTz = host.timezone || 'Australia/Melbourne';
  const scheduleQuery = useHostSchedule(host.id);

  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('upcoming');
  const [dateFilter, setDateFilter] = useState<DateFilterValue>(INITIAL_DATE_FILTER);
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<ViewMode>('list');

  const bounds = useMemo(() => getDateBounds(hostTz), [hostTz]);
  const canManageEvents = ws.permissions.includes('events.manage');
  const canManageClasses = ws.permissions.includes('classes.manage');

  const filtered = useMemo(() => {
    const nowMs = Date.now();
    const q = search.trim().toLowerCase();

    return (scheduleQuery.data ?? []).filter((item) => {
      if (kindFilter !== 'all' && item.sourceKind !== kindFilter) return false;

      if (statusFilter === 'upcoming') {
        if ((item.status !== 'published' && item.status !== 'scheduled') || Date.parse(item.endsAt) <= nowMs) return false;
      } else if (statusFilter === 'draft') {
        if (item.status !== 'draft') return false;
      } else if (statusFilter === 'cancelled') {
        if (item.status !== 'cancelled') return false;
      } else if (statusFilter === 'past') {
        if (Date.parse(item.endsAt) > nowMs || item.status === 'draft') return false;
      }

      if (!matchesDateFilter(item.startsAt, dateFilter, bounds, item.timezone)) return false;

      if (q) {
        const hay = `${item.title} ${item.categoryName} ${item.location} ${item.leader} ${item.city} ${item.suburb}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [scheduleQuery.data, kindFilter, statusFilter, dateFilter, bounds, search]);

  const groupedDays = useMemo(() => {
    const map = new Map<string, { label: string; items: typeof filtered }>();
    for (const item of filtered) {
      const tz = item.timezone || hostTz;
      const key = getZoneParts(item.startsAt, tz).dateStr;
      const bucket = map.get(key);
      if (bucket) bucket.items.push(item);
      else map.set(key, { label: formatDayInZone(key, tz), items: [item] });
    }
    return Array.from(map.entries());
  }, [filtered, hostTz]);

  if (scheduleQuery.isPending) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-[74px] w-full !rounded-2xl" />
        <Skeleton className="h-28 w-full !rounded-card" />
        <Skeleton className="h-28 w-full !rounded-card" />
      </div>
    );
  }
  if (scheduleQuery.isError) return <ErrorState error={scheduleQuery.error} onRetry={() => scheduleQuery.refetch()} />;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl">Schedule</h2>
          <p className="mt-1 text-sm text-ink-2">
            Persisted class sessions and event dates for {host.name} ({hostTz}).
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canManageEvents && (
            <ButtonLink to="../events/new" variant="secondary" size="sm">
              <CalendarPlus className="size-4" aria-hidden="true" />
              New event
            </ButtonLink>
          )}
          {canManageClasses && (
            <ButtonLink to="../classes/new" variant="secondary" size="sm">
              <CalendarPlus className="size-4" aria-hidden="true" />
              New class
            </ButtonLink>
          )}
        </div>
      </div>

      <section aria-label="Schedule filters" className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4 shadow-card sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative min-w-56 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-ink-3" aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search title, category, location or instructor…"
              aria-label="Search schedule"
              className={cx(inputClasses, 'h-10 pr-9 pl-9 text-sm')}
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear search"
                className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-full p-1 text-ink-3 hover:bg-paper-2 hover:text-ink"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="inline-flex rounded-full border border-line bg-paper p-0.5" role="group" aria-label="Schedule view">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              aria-pressed={viewMode === 'list'}
              className={cx(
                'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors',
                viewMode === 'list' ? 'bg-ink text-paper' : 'text-ink-2 hover:text-ink',
              )}
            >
              <List className="size-3.5" aria-hidden="true" />
              List
            </button>
            <button
              type="button"
              onClick={() => setViewMode('calendar')}
              aria-pressed={viewMode === 'calendar'}
              className={cx(
                'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors',
                viewMode === 'calendar' ? 'bg-ink text-paper' : 'text-ink-2 hover:text-ink',
              )}
            >
              <CalendarDays className="size-3.5" aria-hidden="true" />
              14-day strip
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'all', label: 'All types' },
              { id: 'class_session', label: 'Classes' },
              { id: 'event', label: 'Events' },
            ] as const
          ).map((k) => (
            <button
              key={k.id}
              type="button"
              aria-pressed={kindFilter === k.id}
              onClick={() => setKindFilter(k.id)}
              className={cx(
                'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                kindFilter === k.id ? 'border-ink bg-ink text-paper' : 'border-line bg-paper text-ink-2 hover:border-ink/40',
              )}
            >
              {k.label}
            </button>
          ))}

          <span className="mx-1 hidden h-4 w-px bg-line sm:block" aria-hidden="true" />

          {(
            [
              { id: 'upcoming', label: 'Upcoming active' },
              { id: 'all', label: 'All statuses' },
              { id: 'draft', label: 'Event drafts' },
              { id: 'cancelled', label: 'Cancelled' },
              { id: 'past', label: 'Past' },
            ] as const
          ).map((s) => (
            <button
              key={s.id}
              type="button"
              aria-pressed={statusFilter === s.id}
              onClick={() => setStatusFilter(s.id)}
              className={cx(
                'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                statusFilter === s.id ? 'border-ink bg-ink text-paper' : 'border-line bg-paper text-ink-2 hover:border-ink/40',
              )}
            >
              {s.label}
            </button>
          ))}
        </div>

        <DateFilterBar value={dateFilter} onChange={setDateFilter} timeZone={hostTz} />
      </section>

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center rounded-card border border-dashed border-line-strong px-6 py-12 text-center">
          <div className="grid size-12 place-items-center rounded-2xl bg-[var(--host-soft)] text-[var(--host)]">
            <CalendarDays className="size-5" aria-hidden="true" />
          </div>
          <h3 className="mt-4 text-xl">No matching schedule items</h3>
          <p className="mt-1 max-w-md text-sm text-ink-2">
            Create an event or generate recurring class sessions from Events &amp; Classes to populate your schedule.
          </p>
        </div>
      ) : viewMode === 'calendar' ? (
        <ScheduleBoard
          label={`${host.name} schedule`}
          items={filtered}
          timeZone={hostTz}
          hostCoverUrl={host.coverUrl}
          renderAction={(item) => (
            <ButtonLink
              to={item.sourceKind === 'event' ? `../events/${item.sourceId}` : `../classes/${item.parentSeriesId}`}
              variant="secondary"
              size="sm"
            >
              {item.sourceKind === 'event' ? 'Manage event' : 'Manage class'}
            </ButtonLink>
          )}
        />
      ) : (
        <div className="flex flex-col gap-8">
          {groupedDays.map(([dateKey, group]) => (
            <section key={dateKey}>
              <h3 className="eyebrow">{group.label}</h3>
              <ul className="mt-3 flex flex-col gap-3">
                {group.items.map((item, idx) => (
                  <ScheduleRow
                    key={item.id}
                    item={item}
                    fallbackImageUrl={host.coverUrl}
                    index={idx}
                    action={
                      <ButtonLink
                        to={item.sourceKind === 'event' ? `../events/${item.sourceId}` : `../classes/${item.parentSeriesId}`}
                        variant="secondary"
                        size="sm"
                      >
                        {item.sourceKind === 'event' ? 'Manage event' : 'Manage class'}
                      </ButtonLink>
                    }
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

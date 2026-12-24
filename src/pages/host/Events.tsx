import { CalendarPlus, MapPin, Ticket } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { ErrorState } from '../../components/StateViews';
import { Badge } from '../../components/ui/Badge';
import { ButtonLink } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Skeleton } from '../../components/ui/Spinner';
import { type EventStatus, type EventView } from '../../lib/backend';
import { cx } from '../../lib/cx';
import { initials } from '../../lib/format';
import { EVENT_STATUS_LABELS } from '../../lib/labels';
import { useHostEvents, useWorkspace } from '../../lib/queries';
import { formatDayInZone, formatMoneyCents, formatTimeInZone, getZoneShortName } from '../../lib/timezone';

type FilterTab = 'all' | EventStatus;

const TABS: Array<{ value: FilterTab; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'draft', label: 'Drafts' },
  { value: 'published', label: 'Published' },
  { value: 'cancelled', label: 'Cancelled' },
];

const STATUS_TONE: Record<EventStatus, 'warn' | 'success' | 'danger' | 'neutral'> = {
  draft: 'warn',
  published: 'success',
  cancelled: 'danger',
  completed: 'neutral',
};

function ticketSummary(ev: EventView): string {
  const active = ev.ticketTypes.filter((t) => t.isActive);
  if (active.length === 0) return 'No active ticket types yet';
  const min = Math.min(...active.map((t) => t.priceCents));
  const max = Math.max(...active.map((t) => t.priceCents));
  const cur = active[0].currency ?? 'AUD';
  const priceText = max === 0 ? 'Free' : min === 0 ? `Free – ${formatMoneyCents(max, cur)}` : min < max ? `From ${formatMoneyCents(min, cur)}` : formatMoneyCents(min, cur);
  return `${active.length} ${active.length === 1 ? 'ticket type' : 'ticket types'} · ${priceText}`;
}

export default function Events() {
  const ws = useWorkspace();
  const { host } = ws;
  const canManage = ws.permissions.includes('events.manage');
  const eventsQuery = useHostEvents(host.id);
  const [filter, setFilter] = useState<FilterTab>('all');

  const items = useMemo(() => {
    const all = eventsQuery.data ?? [];
    if (filter === 'all') return all;
    return all.filter((e) => e.status === filter);
  }, [eventsQuery.data, filter]);

  const counts = useMemo(() => {
    const all = eventsQuery.data ?? [];
    return {
      all: all.length,
      draft: all.filter((e) => e.status === 'draft').length,
      published: all.filter((e) => e.status === 'published').length,
      cancelled: all.filter((e) => e.status === 'cancelled').length,
    };
  }, [eventsQuery.data]);

  if (eventsQuery.isPending) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-32 w-full !rounded-card" />
        <Skeleton className="h-32 w-full !rounded-card" />
      </div>
    );
  }
  if (eventsQuery.isError) return <ErrorState error={eventsQuery.error} onRetry={() => eventsQuery.refetch()} />;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl">Events</h2>
          <p className="mt-1 text-sm text-ink-2">
            One-off or seasonal events with configured ticket types, capacities and publish workflow.
          </p>
        </div>
        {canManage && (
          <ButtonLink to="new">
            <CalendarPlus className="size-4" aria-hidden="true" />
            Create event
          </ButtonLink>
        )}
      </div>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter events by status">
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

      {items.length === 0 ? (
        <Card className="px-6 py-12 text-center">
          <div className="mx-auto grid size-12 place-items-center rounded-2xl bg-[var(--host-soft)] text-[var(--host)]">
            <Ticket className="size-5" aria-hidden="true" />
          </div>
          <h3 className="mt-4 text-xl">
            {filter === 'all' ? 'No events yet' : `No ${EVENT_STATUS_LABELS[filter as EventStatus].toLowerCase()} events`}
          </h3>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-ink-2">
            Save an event as a draft while you configure its venue and ticket types, then publish when it’s ready.
          </p>
          {canManage && filter === 'all' && (
            <ButtonLink to="new" className="mt-5">
              Create your first event
            </ButtonLink>
          )}
        </Card>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {items.map((ev) => {
            const img = ev.coverUrl ?? host.coverUrl;
            const place = [ev.venueName, ev.suburb || ev.city].filter(Boolean).join(', ');
            const tzShort = getZoneShortName(ev.startsAt, ev.timezone);
            return (
              <li key={ev.id}>
                <Link
                  to={ev.id}
                  className="group flex h-full flex-col overflow-hidden rounded-card border border-line bg-surface shadow-card transition-[border-color,box-shadow,translate] hover:-translate-y-0.5 hover:border-[var(--host)]/40 hover:shadow-lift"
                >
                  <div className="relative aspect-[16/10] w-full overflow-hidden bg-[var(--host-soft)]">
                    {img ? (
                      <img
                        src={img}
                        alt=""
                        className="size-full object-cover object-center transition-transform duration-500 group-hover:scale-105"
                      />
                    ) : (
                      <span
                        aria-hidden="true"
                        className="grid size-full place-items-center font-display text-4xl font-bold text-[var(--host)]/30"
                      >
                        {initials(ev.title)}
                      </span>
                    )}
                    <div className="absolute top-3 left-3 flex flex-wrap gap-1.5">
                      <Badge tone={STATUS_TONE[ev.status]}>{EVENT_STATUS_LABELS[ev.status]}</Badge>
                      <Badge tone="neutral">{ev.category.name}</Badge>
                    </div>
                  </div>
                  <div className="flex flex-1 flex-col p-5">
                    <p className="text-xs font-semibold tracking-wide text-ink-3 uppercase">
                      {formatDayInZone(ev.startsAt, ev.timezone)} · {formatTimeInZone(ev.startsAt, ev.timezone)} ({tzShort})
                    </p>
                    <h3 className={cx('mt-1.5 text-xl leading-snug', ev.status === 'cancelled' && 'text-ink-3 line-through')}>
                      {ev.title}
                    </h3>
                    {place && (
                      <p className="mt-2 flex items-center gap-1.5 text-sm text-ink-2">
                        <MapPin className="size-3.5 shrink-0 text-ink-3" aria-hidden="true" />
                        <span className="truncate">{place}</span>
                      </p>
                    )}
                    <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3.5 text-xs font-medium text-ink-2">
                      <span>{ticketSummary(ev)}</span>
                      <span className="text-ink-3">
                        {ev.overallCapacity === null ? 'Unlimited capacity' : `${ev.overallCapacity} capacity`}
                      </span>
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

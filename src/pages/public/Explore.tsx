import { ArrowUpRight, Compass, ExternalLink, MapPin, Search, X } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router';
import { PublicHeader } from '../../components/layout/PublicHeader';
import { ErrorState } from '../../components/StateViews';
import { HostMark } from '../../components/ui/Avatar';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { inputClasses } from '../../components/ui/Field';
import { Skeleton } from '../../components/ui/Spinner';
import type { DiscoveryItemKind, DiscoveryItemView } from '../../lib/backend';
import { cx } from '../../lib/cx';
import { initials } from '../../lib/format';
import { hostVars } from '../../lib/hostColors';
import { DISCOVERY_KIND_LABELS } from '../../lib/labels';
import { useDiscoveryFacets, usePublicDiscovery } from '../../lib/queries';
import { formatDayInZone, formatTimeInZone, getZoneShortName } from '../../lib/timezone';

const KIND_TABS: Array<{ value: 'all' | DiscoveryItemKind; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'event', label: 'Events' },
  { value: 'class', label: 'Classes' },
  { value: 'external', label: 'Community (external)' },
];

function itemDetailHref(item: DiscoveryItemView): string {
  if (item.itemKind === 'event') return `/events/${item.id}`;
  if (item.itemKind === 'class') return `/classes/${item.parentSeriesId}?session=${encodeURIComponent(item.id)}`;
  return `/external/${item.id}`;
}

function DiscoveryCard({ item }: { item: DiscoveryItemView }) {
  const place = item.location || [item.suburb, item.city].filter(Boolean).join(', ');
  const tzShort = getZoneShortName(item.startsAt, item.timezone);
  const external = item.itemKind === 'external';
  const full = item.spotsRemaining !== null && item.spotsRemaining <= 0;

  return (
    <article
      style={item.hostColor ? hostVars(item.hostColor) : undefined}
      className={cx(
        'group flex h-full flex-col overflow-hidden rounded-card border border-line bg-surface shadow-card transition-[border-color,box-shadow,translate] duration-300 ease-settle hover:-translate-y-0.5 hover:shadow-lift',
        external ? 'hover:border-info/45' : 'hover:border-[var(--host)]/45',
      )}
    >
      <Link to={itemDetailHref(item)} viewTransition className="flex flex-1 flex-col">
        <div
          className={cx(
            'relative aspect-[16/10] w-full overflow-hidden',
            external ? 'bg-paper-2' : 'bg-[var(--host-soft)]',
          )}
        >
          {item.coverUrl ? (
            <>
              <img
                src={item.coverUrl}
                alt=""
                loading="lazy"
                className="size-full object-cover object-center transition-transform duration-700 ease-out group-hover:scale-105"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-ink/35 via-ink/10 to-transparent"
              />
            </>
          ) : (
            <span
              aria-hidden="true"
              className={cx(
                'grid size-full place-items-center font-display text-5xl font-bold tracking-tight',
                external ? 'text-ink/15' : 'text-[var(--host)]/30',
              )}
            >
              {initials(item.title)}
            </span>
          )}
          <div className="absolute top-3 left-3 flex flex-wrap gap-1.5">
            <Badge tone={external ? 'info' : 'ink'} className="shadow-xs">
              {external && <ExternalLink className="size-3" aria-hidden="true" />}
              {DISCOVERY_KIND_LABELS[item.itemKind]}
            </Badge>
            <Badge tone="neutral" className="bg-surface/95 text-ink shadow-xs backdrop-blur-xs">
              {item.categoryName}
            </Badge>
          </div>
          {full && (
            <div className="absolute right-3 bottom-3">
              <Badge tone="danger" className="shadow-xs">Full</Badge>
            </div>
          )}
        </div>

        <div className="flex flex-1 flex-col p-5">
          <p className="text-xs font-semibold tracking-wide text-ink-3 uppercase">
            {item.itemKind === 'class' ? 'Next: ' : ''}
            {formatDayInZone(item.startsAt, item.timezone)} · {formatTimeInZone(item.startsAt, item.timezone)} ({tzShort})
          </p>

          <h2 className="mt-1.5 line-clamp-2 text-xl leading-snug text-ink">{item.title}</h2>

          <div className="mt-2.5 flex items-center gap-2 text-sm text-ink-2">
            {!external && item.hostColor ? (
              <HostMark name={item.hostName} logoUrl={item.hostLogoUrl} color={item.hostColor} size="xs" />
            ) : null}
            <span className="truncate font-medium">
              {item.hostName}
              {external && <span className="ml-1 font-normal text-ink-3">· external organiser</span>}
            </span>
          </div>

          {place && (
            <p className="mt-2 flex items-center gap-1.5 text-sm text-ink-3">
              <MapPin className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{place}</span>
            </p>
          )}

          <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3.5 text-xs font-medium">
            <span className="text-ink">{item.priceSummary}</span>
            {external ? (
              <span className="inline-flex items-center gap-1 text-info">
                External booking
                <ArrowUpRight className="size-3.5" aria-hidden="true" />
              </span>
            ) : (
              <span className={cx(full ? 'text-danger' : 'text-[var(--host)]')}>
                {item.spotsRemaining === null
                  ? 'Open capacity'
                  : full
                    ? 'Sold out'
                    : `${item.spotsRemaining} ${item.spotsRemaining === 1 ? 'spot' : 'spots'} left`}
              </span>
            )}
          </div>
        </div>
      </Link>

      {external && item.externalUrl && (
        <div className="border-t border-line bg-paper/50 px-5 py-2.5">
          <a
            href={item.externalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-info underline-offset-4 hover:underline"
          >
            Book on organiser website
            <ExternalLink className="size-3" aria-hidden="true" />
          </a>
        </div>
      )}
    </article>
  );
}

export default function Explore() {
  const [params, setParams] = useSearchParams();
  const city = params.get('city') ?? '';
  const suburb = params.get('suburb') ?? '';
  const categorySlug = params.get('category') ?? '';
  const rawKind = params.get('kind') ?? 'all';
  const kind: 'all' | DiscoveryItemKind =
    rawKind === 'event' || rawKind === 'class' || rawKind === 'external' ? rawKind : 'all';
  const query = params.get('q') ?? '';

  const facetsQuery = useDiscoveryFacets();
  const resultsQuery = usePublicDiscovery({ city, suburb, categorySlug, kind, query });

  useEffect(() => {
    document.title = city ? `Explore ${city} · Joinio` : 'Explore events & classes · Joinio';
    return () => {
      document.title = 'Joinio';
    };
  }, [city]);

  const updateFilter = (patch: Partial<{ city: string; suburb: string; category: string; kind: string; q: string }>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (!v || v === 'all') next.delete(k);
      else next.set(k, v);
    }
    if ('city' in patch && patch.city !== city) next.delete('suburb');
    setParams(next, { replace: true });
  };

  const resetAll = () => setParams(new URLSearchParams(), { replace: true });

  const cities = facetsQuery.data?.cities ?? [];
  const availableSuburbs = useMemo(() => {
    if (!city || !facetsQuery.data) return [];
    const matchedKey = Object.keys(facetsQuery.data.suburbsByCity).find((c) => c.toLowerCase() === city.toLowerCase());
    return matchedKey ? facetsQuery.data.suburbsByCity[matchedKey] : [];
  }, [city, facetsQuery.data]);

  const categories = useMemo(() => {
    const all = facetsQuery.data?.categories ?? [];
    if (kind === 'event' || kind === 'external') return all.filter((c) => c.kindScope === 'event' || c.kindScope === 'both');
    if (kind === 'class') return all.filter((c) => c.kindScope === 'class' || c.kindScope === 'both');
    return all;
  }, [facetsQuery.data, kind]);

  const hasFilters = !!(city || suburb || categorySlug || kind !== 'all' || query.trim());
  const items = resultsQuery.data ?? [];

  return (
    <div className="min-h-dvh">
      <PublicHeader next="/explore" />
      <main id="main" className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
        <header className="max-w-2xl">
          <p className="eyebrow">Explore</p>
          <h1 className="mt-2 text-4xl sm:text-5xl">
            {city ? `Events & classes in ${city}` : 'Find your next event or class'}
          </h1>
          <p className="mt-3 text-[17px] text-ink-2">
            Start with your city, narrow by suburb or category, and book straight into published Joinio activities or jump to approved community events.
          </p>
        </header>

        <section
          aria-label="Browse filters"
          className="mt-8 flex flex-col gap-5 rounded-card border border-line bg-surface p-4 shadow-card sm:p-6"
        >
          {/* Step 1: City-first selection + optional suburb + search */}
          <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.6fr)]">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="explore-city" className="text-xs font-semibold tracking-wide text-ink-3 uppercase">
                City
              </label>
              <select
                id="explore-city"
                value={city}
                onChange={(e) => updateFilter({ city: e.target.value })}
                className={cx(inputClasses, 'h-11')}
              >
                <option value="">All cities</option>
                {cities.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="explore-suburb" className="text-xs font-semibold tracking-wide text-ink-3 uppercase">
                Suburb <span className="font-normal normal-case text-ink-3">(optional)</span>
              </label>
              <select
                id="explore-suburb"
                value={suburb}
                disabled={!city || availableSuburbs.length === 0}
                onChange={(e) => updateFilter({ suburb: e.target.value })}
                className={cx(inputClasses, 'h-11 disabled:bg-paper disabled:text-ink-3')}
              >
                <option value="">{city ? 'All suburbs' : 'Choose a city first'}</option>
                {availableSuburbs.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="explore-search" className="text-xs font-semibold tracking-wide text-ink-3 uppercase">
                Search
              </label>
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-ink-3" aria-hidden="true" />
                <input
                  id="explore-search"
                  type="search"
                  value={query}
                  onChange={(e) => updateFilter({ q: e.target.value })}
                  placeholder="Title, studio, organiser, venue or suburb…"
                  className={cx(inputClasses, 'h-11 pr-9 pl-10')}
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => updateFilter({ q: '' })}
                    aria-label="Clear search"
                    className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-full p-1 text-ink-3 hover:bg-paper-2 hover:text-ink"
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Step 2: City quick pills when multiple cities exist */}
          {cities.length > 0 && (
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Quick city selection">
              <button
                type="button"
                aria-pressed={!city}
                onClick={() => updateFilter({ city: '' })}
                className={cx(
                  'rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors',
                  !city ? 'border-ink bg-ink text-paper' : 'border-line bg-paper text-ink-2 hover:border-ink/40 hover:text-ink',
                )}
              >
                All cities
              </button>
              {cities.map((c) => {
                const active = city.toLowerCase() === c.toLowerCase();
                return (
                  <button
                    key={c}
                    type="button"
                    aria-pressed={active}
                    onClick={() => updateFilter({ city: c })}
                    className={cx(
                      'inline-flex items-center gap-1 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors',
                      active ? 'border-ink bg-ink text-paper' : 'border-line bg-paper text-ink-2 hover:border-ink/40 hover:text-ink',
                    )}
                  >
                    <MapPin className="size-3" aria-hidden="true" />
                    {c}
                  </button>
                );
              })}
            </div>
          )}

          {/* Step 3: Type tabs + Category chips */}
          <div className="flex flex-col gap-3 border-t border-line pt-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter by activity type">
                {KIND_TABS.map((t) => {
                  const active = kind === t.value;
                  return (
                    <button
                      key={t.value}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => updateFilter({ kind: t.value })}
                      className={cx(
                        'rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors',
                        active ? 'border-ember bg-ember text-white' : 'border-line bg-surface text-ink-2 hover:border-ink/40 hover:text-ink',
                      )}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>
              {hasFilters && (
                <Button variant="ghost" size="sm" onClick={resetAll}>
                  Clear filters
                </Button>
              )}
            </div>

            {categories.length > 0 && (
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by category">
                <button
                  type="button"
                  aria-pressed={!categorySlug}
                  onClick={() => updateFilter({ category: '' })}
                  className={cx(
                    'rounded-full px-3 py-1 text-xs font-medium transition-colors',
                    !categorySlug ? 'bg-ink text-paper' : 'bg-paper-2 text-ink-2 hover:text-ink',
                  )}
                >
                  All categories
                </button>
                {categories.map((cat) => {
                  const active = categorySlug === cat.slug;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => updateFilter({ category: active ? '' : cat.slug })}
                      className={cx(
                        'rounded-full px-3 py-1 text-xs font-medium transition-colors',
                        active ? 'bg-ink text-paper' : 'bg-paper-2 text-ink-2 hover:text-ink',
                      )}
                    >
                      {cat.name}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        <section className="mt-8" aria-label="Discovery results">
          <div className="mb-4 flex items-baseline justify-between gap-4">
            <p className="text-sm text-ink-2">
              {resultsQuery.isPending
                ? 'Loading activities…'
                : `${items.length} ${items.length === 1 ? 'listing' : 'listings'}${city ? ` in ${suburb ? `${suburb}, ${city}` : city}` : ''}`}
            </p>
          </div>

          {resultsQuery.isPending ? (
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="overflow-hidden rounded-card border border-line bg-surface shadow-card">
                  <Skeleton className="aspect-[16/10] w-full !rounded-none" />
                  <div className="flex flex-col gap-3 p-5">
                    <Skeleton className="h-3 w-1/2" />
                    <Skeleton className="h-6 w-4/5" />
                    <Skeleton className="h-4 w-2/3" />
                  </div>
                </div>
              ))}
            </div>
          ) : resultsQuery.isError ? (
            <ErrorState error={resultsQuery.error} onRetry={() => resultsQuery.refetch()} />
          ) : items.length === 0 ? (
            <Card className="px-6 py-14 text-center">
              <div className="mx-auto grid size-12 place-items-center rounded-2xl bg-paper-2 text-ink-2">
                <Compass className="size-5" aria-hidden="true" />
              </div>
              <h2 className="mt-4 text-2xl">No matching events or classes</h2>
              <p className="mx-auto mt-2 max-w-md text-sm text-ink-2">
                Try broadening your suburb, switching categories, or clearing the search term to see more upcoming listings.
              </p>
              {hasFilters && (
                <Button variant="secondary" className="mt-5" onClick={resetAll}>
                  Show all listings
                </Button>
              )}
            </Card>
          ) : (
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((item) => (
                <DiscoveryCard key={`${item.itemKind}-${item.id}`} item={item} />
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}

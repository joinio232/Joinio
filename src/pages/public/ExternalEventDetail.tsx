import { ArrowLeft, CalendarDays, Clock, ExternalLink, MapPin, UserRound } from 'lucide-react';
import { useEffect } from 'react';
import { Link, useParams } from 'react-router';
import { PublicHeader } from '../../components/layout/PublicHeader';
import { ErrorState } from '../../components/StateViews';
import { Badge } from '../../components/ui/Badge';
import { Card } from '../../components/ui/Card';
import { CoverMedia } from '../../components/ui/CoverMedia';
import { Skeleton } from '../../components/ui/Spinner';
import { durationLabel, initials } from '../../lib/format';
import { usePublicExternalEvent } from '../../lib/queries';
import { formatDayInZone, formatTimeInZone, getZoneShortName } from '../../lib/timezone';

export default function ExternalEventDetail() {
  const { listingId = '' } = useParams();
  const query = usePublicExternalEvent(listingId);

  useEffect(() => {
    if (query.data) document.title = `${query.data.title} · Joinio`;
    return () => {
      document.title = 'Joinio';
    };
  }, [query.data]);

  const ext = query.data;
  const place = ext ? [ext.venueName, ext.suburb, ext.city].filter(Boolean).join(', ') : '';
  const durationMinutes = ext ? Math.max(1, Math.round((Date.parse(ext.endsAt) - Date.parse(ext.startsAt)) / 60_000)) : 0;
  const tzShort = ext ? getZoneShortName(ext.startsAt, ext.timezone) : '';

  return (
    <div className="min-h-dvh">
      <PublicHeader next={`/external/${listingId}`} />
      <main id="main" className="mx-auto max-w-3xl px-4 py-6 sm:px-6 sm:py-10">
        <Link to="/explore?kind=external" className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-2 hover:text-ink">
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back to Explore
        </Link>

        {query.isPending ? (
          <Skeleton className="mt-6 h-[460px] !rounded-card" />
        ) : query.isError ? (
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        ) : ext ? (
          <Card className="mt-6 overflow-hidden">
            <CoverMedia
              src={ext.coverUrl}
              alt={ext.title}
              bgClass="bg-paper-2"
              fallback={
                <span aria-hidden="true" className="grid size-full place-items-center font-display text-7xl font-bold text-ink/15">
                  {initials(ext.title)}
                </span>
              }
              badges={
                <>
                  <Badge tone="info" className="shadow-xs">
                    <ExternalLink className="size-3" aria-hidden="true" />
                    External community event
                  </Badge>
                  <Badge tone="neutral" className="bg-surface/95 text-ink shadow-xs backdrop-blur-xs">{ext.category.name}</Badge>
                </>
              }
            />

            <div className="p-5 sm:p-8">
              <h1 className="text-3xl sm:text-5xl">{ext.title}</h1>
              <p className="mt-3 text-sm font-medium text-ink-2">
                Listed price: <span className="text-ink">{ext.priceSummary}</span>
              </p>

              <dl className="mt-6 grid gap-4 border-y border-line py-5 sm:grid-cols-2">
                <div className="flex items-start gap-3">
                  <CalendarDays className="mt-0.5 size-4 shrink-0 text-info" aria-hidden="true" />
                  <div>
                    <dt className="text-xs font-semibold tracking-wide text-ink-3 uppercase">Date & time</dt>
                    <dd className="mt-0.5 text-sm font-medium text-ink">
                      {formatDayInZone(ext.startsAt, ext.timezone)} · {formatTimeInZone(ext.startsAt, ext.timezone)} – {formatTimeInZone(ext.endsAt, ext.timezone)} ({tzShort})
                    </dd>
                    <dd className="mt-0.5 flex items-center gap-1 text-xs text-ink-3">
                      <Clock className="size-3" aria-hidden="true" />
                      {durationLabel(durationMinutes)} · {ext.timezone}
                    </dd>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <MapPin className="mt-0.5 size-4 shrink-0 text-info" aria-hidden="true" />
                  <div>
                    <dt className="text-xs font-semibold tracking-wide text-ink-3 uppercase">Location</dt>
                    <dd className="mt-0.5 text-sm font-medium text-ink">{place || 'See organiser website'}</dd>
                  </div>
                </div>

                <div className="flex items-start gap-3 sm:col-span-2">
                  <UserRound className="mt-0.5 size-4 shrink-0 text-info" aria-hidden="true" />
                  <div>
                    <dt className="text-xs font-semibold tracking-wide text-ink-3 uppercase">External organiser</dt>
                    <dd className="mt-0.5 text-sm font-medium text-ink">{ext.organizerName}</dd>
                  </div>
                </div>
              </dl>

              {ext.description && (
                <section className="mt-6" aria-labelledby="ext-about">
                  <h2 id="ext-about" className="text-xl">
                    About this event
                  </h2>
                  <p className="mt-2 whitespace-pre-line text-[15px] leading-relaxed text-ink-2">{ext.description}</p>
                </section>
              )}

              <div className="mt-8 flex flex-col gap-4 rounded-2xl border border-info/25 bg-info-soft p-5 sm:flex-row sm:items-center sm:justify-between">
                <div className="max-w-lg text-sm text-ink-2">
                  <p className="font-semibold text-ink">Booked directly on the organiser’s website</p>
                  <p className="mt-1">
                    Joinio lists this approved community event for discovery only. Availability, tickets and payments are handled externally by {ext.organizerName}.
                  </p>
                </div>
                {ext.hasEnded ? (
                  <Badge tone="neutral">Event ended</Badge>
                ) : (
                  <a
                    href={ext.externalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="press inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-full bg-ink px-6 text-[15px] font-medium text-paper hover:bg-ink-2"
                  >
                    External booking link
                    <ExternalLink className="size-4" aria-hidden="true" />
                  </a>
                )}
              </div>
            </div>
          </Card>
        ) : null}
      </main>
    </div>
  );
}

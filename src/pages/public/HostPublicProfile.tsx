import { useQuery } from '@tanstack/react-query';
import { CalendarDays, Pencil } from 'lucide-react';
import { useEffect } from 'react';
import { useParams } from 'react-router';
import { HostProfileHeader } from '../../components/host/HostProfileHeader';
import { PublicHeader } from '../../components/layout/PublicHeader';
import { ScheduleBoard } from '../../components/schedule/ScheduleBoard';
import { ErrorState } from '../../components/StateViews';
import { ButtonLink } from '../../components/ui/Button';
import { Skeleton } from '../../components/ui/Spinner';
import { api } from '../../lib/backend';
import { formatMonthYear } from '../../lib/format';
import { hostVars } from '../../lib/hostColors';
import { ACTIVITY_FOCUS_NOUN } from '../../lib/labels';
import { usePublicHostSchedule } from '../../lib/queries';

const UPCOMING_TITLE = { events: 'Upcoming events', classes: 'Upcoming classes', both: 'Upcoming events & classes' } as const;

export default function HostPublicProfile() {
  const { handle = '' } = useParams();
  const query = useQuery({ queryKey: ['public-host', handle], queryFn: () => api.getPublicHost(handle) });
  const schedule = usePublicHostSchedule(query.isSuccess ? handle : '');

  useEffect(() => {
    if (query.data) document.title = `${query.data.name} · Joinio`;
    return () => {
      document.title = 'Joinio';
    };
  }, [query.data]);

  return (
    <div className="min-h-dvh">
      <PublicHeader next={`/h/${handle}`} />
      <main id="main">
        {query.isPending ? (
          <div>
            <Skeleton className="h-56 !rounded-none sm:h-[400px]" />
            <div className="mx-auto max-w-6xl px-4 sm:px-6">
              <Skeleton className="-mt-12 size-24 !rounded-[28px]" />
              <Skeleton className="mt-5 h-12 w-80 max-w-full" />
              <Skeleton className="mt-4 h-20 w-full max-w-2xl" />
            </div>
          </div>
        ) : query.isError ? (
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        ) : (
          <>
            <HostProfileHeader
              host={query.data}
              transitionName={`cover-${query.data.handle}`}
              actions={
                query.data.viewerCanManage ? (
                  <ButtonLink to={`/manage/${query.data.handle}/profile`} viewTransition variant="secondary">
                    <Pencil className="size-4" aria-hidden="true" />
                    Edit profile
                  </ButtonLink>
                ) : undefined
              }
            />

            <section className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20" aria-labelledby="upcoming" style={hostVars(query.data.color)}>
              <h2 id="upcoming" className="text-3xl">
                {UPCOMING_TITLE[query.data.activityFocus]}
              </h2>
              {schedule.isPending ? (
                <div className="mt-6 flex flex-col gap-3">
                  <Skeleton className="h-[74px] w-full !rounded-2xl" />
                  <Skeleton className="h-28 w-full !rounded-card" />
                  <Skeleton className="h-28 w-full !rounded-card" />
                </div>
              ) : schedule.isError ? (
                <p role="alert" className="mt-6 text-ink-2">
                  We couldn’t load the schedule.{' '}
                  <button type="button" onClick={() => schedule.refetch()} className="font-semibold text-ink underline underline-offset-4 hover:no-underline">
                    Try again
                  </button>
                </p>
              ) : schedule.data && schedule.data.length > 0 ? (
                <div className="mt-6">
                  <ScheduleBoard
                    label={`${query.data.name} schedule`}
                    items={schedule.data}
                    timeZone={schedule.data[0]?.timezone ?? 'Australia/Melbourne'}
                    hostCoverUrl={query.data.coverUrl}
                  />
                </div>
              ) : (
                <div className="mt-6 flex flex-col items-start gap-4 rounded-card border border-dashed border-line-strong px-6 py-10 sm:flex-row sm:items-center sm:px-8">
                  <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-[var(--host-soft)] text-[var(--host)]" aria-hidden="true">
                    <CalendarDays className="size-5" />
                  </span>
                  <div>
                    <p className="font-medium text-ink">Nothing scheduled yet</p>
                    <p className="mt-0.5 text-ink-2">
                      When {query.data.name} publishes {ACTIVITY_FOCUS_NOUN[query.data.activityFocus]} on Joinio, you’ll find them here.
                    </p>
                  </div>
                </div>
              )}
              <p className="mt-10 text-sm text-ink-3">On Joinio since {formatMonthYear(query.data.createdAt)}</p>
            </section>
          </>
        )}
      </main>
    </div>
  );
}

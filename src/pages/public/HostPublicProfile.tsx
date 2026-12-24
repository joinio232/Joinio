import { useMutation, useQuery } from '@tanstack/react-query';
import { CalendarDays, Check, Heart, Pencil } from 'lucide-react';
import { useEffect } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useAuth } from '../../auth/AuthProvider';
import { HostProfileHeader } from '../../components/host/HostProfileHeader';
import { PublicHeader } from '../../components/layout/PublicHeader';
import { ScheduleBoard } from '../../components/schedule/ScheduleBoard';
import { ErrorState } from '../../components/StateViews';
import { Button, ButtonLink } from '../../components/ui/Button';
import { Skeleton } from '../../components/ui/Spinner';
import { useToast } from '../../components/ui/Toast';
import { api, errorMessage } from '../../lib/backend';
import { formatMonthYear } from '../../lib/format';
import { hostVars } from '../../lib/hostColors';
import { ACTIVITY_FOCUS_NOUN } from '../../lib/labels';
import { useHostFollowStatus, usePublicHostSchedule, useRefreshAll } from '../../lib/queries';

const UPCOMING_TITLE = { events: 'Upcoming events', classes: 'Upcoming classes', both: 'Upcoming events & classes' } as const;

export default function HostPublicProfile() {
  const { handle = '' } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const refreshAll = useRefreshAll();
  const query = useQuery({ queryKey: ['public-host', handle], queryFn: () => api.getPublicHost(handle) });
  const schedule = usePublicHostSchedule(query.isSuccess ? handle : '');
  const followStatus = useHostFollowStatus(query.isSuccess ? handle : undefined);

  const toggleFollow = useMutation({
    mutationFn: async () => {
      if (followStatus.data?.isFollowing) return api.unfollowHost(handle);
      return api.followHost(handle);
    },
    onSuccess: (next) => {
      refreshAll();
      toast.info(next.isFollowing ? `Following ${query.data?.name ?? 'host'}.` : `Unfollowed ${query.data?.name ?? 'host'}.`);
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const onFollowClick = () => {
    if (!user) {
      navigate(`/signin?next=${encodeURIComponent(`/h/${handle}`)}`);
      return;
    }
    toggleFollow.mutate();
  };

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
                <>
                  <Button
                    variant={followStatus.data?.isFollowing ? 'secondary' : 'primary'}
                    loading={toggleFollow.isPending}
                    disabled={followStatus.isPending}
                    aria-pressed={followStatus.data?.isFollowing ?? false}
                    onClick={onFollowClick}
                  >
                    {followStatus.data?.isFollowing ? (
                      <>
                        <Check className="size-4" aria-hidden="true" />
                        Following
                      </>
                    ) : (
                      <>
                        <Heart className="size-4" aria-hidden="true" />
                        Follow
                      </>
                    )}
                    {followStatus.data && (
                      <span className="ml-0.5 rounded-full bg-ink/10 px-2 py-0.5 text-xs tabular-nums">
                        {followStatus.data.followerCount}
                      </span>
                    )}
                  </Button>
                  {query.data.viewerCanManage && (
                    <ButtonLink to={`/manage/${query.data.handle}/profile`} viewTransition variant="secondary">
                      <Pencil className="size-4" aria-hidden="true" />
                      Edit profile
                    </ButtonLink>
                  )}
                </>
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
                    renderAction={(item) => (
                      <ButtonLink
                        to={
                          item.sourceKind === 'event'
                            ? `/events/${item.sourceId}`
                            : `/classes/${item.parentSeriesId}?session=${encodeURIComponent(item.sourceId)}`
                        }
                        viewTransition
                        size="sm"
                        variant="secondary"
                      >
                        View &amp; book
                      </ButtonLink>
                    )}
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

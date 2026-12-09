import { useMutation, useQuery } from '@tanstack/react-query';
import { CalendarPlus } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { ScheduleBoard } from '../../components/schedule/ScheduleBoard';
import { ErrorState } from '../../components/StateViews';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { FieldShell, FormError, inputClasses, TextField } from '../../components/ui/Field';
import { Skeleton } from '../../components/ui/Spinner';
import { useToast } from '../../components/ui/Toast';
import { api, ApiError, errorMessage, type ActivityKind, type ActivityView, type WorkspaceHost } from '../../lib/backend';
import { cx } from '../../lib/cx';
import { dayKey, dayLabel, formatTime } from '../../lib/format';
import { useRefreshAll, useWorkspace } from '../../lib/queries';

const DURATIONS = [30, 45, 50, 60, 75, 90, 120, 150, 180];
const KIND_COPY: Record<ActivityKind, string> = { class: 'Class', event: 'Event' };

function ScheduleDialog({ host, open, onClose }: { host: WorkspaceHost; open: boolean; onClose: () => void }) {
  const toast = useToast();
  const refreshAll = useRefreshAll();
  const formId = useId();
  const kinds: ActivityKind[] = host.activityFocus === 'classes' ? ['class'] : host.activityFocus === 'events' ? ['event'] : ['class', 'event'];
  const tomorrow = () => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return dayKey(d);
  };
  const blank = () => ({ kind: kinds[0], title: '', date: tomorrow(), time: '18:00', durationMinutes: 60, capacity: '', location: '', leader: '' });
  const [form, setForm] = useState(blank);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const set = (key: keyof ReturnType<typeof blank>) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const save = useMutation({
    mutationFn: () =>
      api.scheduleActivity(host.id, {
        ...form,
        durationMinutes: Number(form.durationMinutes),
        capacity: form.capacity.trim() === '' ? null : Number(form.capacity),
      }),
    onSuccess: (a) => {
      toast.success(`${a.title} is on the schedule for ${dayLabel(new Date(a.startsAt))}, ${formatTime(a.startsAt)}.`);
      refreshAll();
      close();
    },
    onError: (err) => {
      if (err instanceof ApiError) setFieldErrors(err.fieldErrors);
    },
  });

  const close = () => {
    setForm(blank());
    setFieldErrors({});
    save.reset();
    onClose();
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!form.title.trim()) errs.title = 'Give it a name.';
    setFieldErrors(errs);
    if (Object.keys(errs).length === 0) save.mutate();
  };

  const noun = kinds.length === 1 ? KIND_COPY[kinds[0]].toLowerCase() : 'class or event';

  return (
    <Dialog
      open={open}
      onClose={close}
      title={`Schedule a ${noun}`}
      description="It appears on your public page straight away. Booking isn’t open yet, so nobody can reserve a spot."
      footer={
        <>
          <Button variant="ghost" onClick={close} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={save.isPending}>
            Add to schedule
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        <FormError message={save.isError && Object.keys(fieldErrors).length === 0 ? errorMessage(save.error) : null} />
        {kinds.length > 1 && (
          <fieldset>
            <legend className="text-sm font-medium">Type</legend>
            <div className="mt-2 inline-flex rounded-full border border-line-strong p-1">
              {kinds.map((k) => (
                <label
                  key={k}
                  className={cx(
                    'cursor-pointer rounded-full px-4 py-1.5 text-sm font-medium transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ember',
                    form.kind === k ? 'bg-ink text-paper' : 'text-ink-2 hover:text-ink',
                  )}
                >
                  <input type="radio" name="kind" value={k} checked={form.kind === k} onChange={set('kind')} className="sr-only" />
                  {KIND_COPY[k]}
                </label>
              ))}
            </div>
            {fieldErrors.kind && <p className="mt-1.5 text-[13px] text-danger">{fieldErrors.kind}</p>}
          </fieldset>
        )}
        <TextField label="Name" value={form.title} onChange={set('title')} error={fieldErrors.title} maxLength={80} placeholder="e.g. Reformer Foundations" />
        <div className="grid gap-5 sm:grid-cols-2">
          <TextField label="Date" type="date" value={form.date} min={dayKey(new Date())} onChange={set('date')} error={fieldErrors.date} />
          <TextField label="Start time" type="time" value={form.time} onChange={set('time')} />
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          <FieldShell id={`${formId}-duration`} label="Length" error={fieldErrors.durationMinutes}>
            <select id={`${formId}-duration`} value={form.durationMinutes} onChange={set('durationMinutes')} className={cx(inputClasses, 'h-11')}>
              {DURATIONS.map((m) => (
                <option key={m} value={m}>
                  {m < 60 ? `${m} minutes` : m % 60 ? `${Math.floor(m / 60)} hr ${m % 60} min` : `${m / 60} hour${m > 60 ? 's' : ''}`}
                </option>
              ))}
            </select>
          </FieldShell>
          <TextField
            label="Spaces"
            optional
            type="number"
            inputMode="numeric"
            min={1}
            value={form.capacity}
            onChange={set('capacity')}
            error={fieldErrors.capacity}
            hint="Leave empty for no limit."
          />
        </div>
        <TextField label="Location" optional value={form.location} onChange={set('location')} error={fieldErrors.location} maxLength={80} placeholder="e.g. Studio 1" />
        <TextField label="Instructor or leader" optional value={form.leader} onChange={set('leader')} error={fieldErrors.leader} maxLength={80} />
      </form>
    </Dialog>
  );
}

export default function Schedule() {
  const ws = useWorkspace();
  const { host } = ws;
  const toast = useToast();
  const refreshAll = useRefreshAll();
  const canManage = ws.permissions.includes('schedule.manage');
  const [creating, setCreating] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<ActivityView | null>(null);

  const query = useQuery({ queryKey: ['schedule', host.id], queryFn: () => api.listSchedule(host.id) });
  const cancel = useMutation({
    mutationFn: (a: ActivityView) => api.cancelActivity(host.id, a.id),
    onSuccess: (a) => {
      toast.success(`${a.title} on ${dayLabel(new Date(a.startsAt))} is cancelled.`);
      refreshAll();
      setCancelTarget(null);
    },
  });

  const upcoming = query.data?.filter((a) => a.status === 'scheduled' && Date.parse(a.startsAt) > Date.now()).length ?? 0;

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-3xl">Schedule</h2>
          <p className="mt-1 text-ink-2">
            {query.data ? `${upcoming} upcoming ${upcoming === 1 ? 'session' : 'sessions'}. ` : ''}
            {canManage ? 'Everything here is visible on your public page.' : 'Only Owners can add or cancel sessions for now.'}
          </p>
        </div>
        {canManage && (
          <Button onClick={() => setCreating(true)}>
            <CalendarPlus className="size-4" aria-hidden="true" />
            Schedule {host.activityFocus === 'events' ? 'an event' : host.activityFocus === 'classes' ? 'a class' : 'something'}
          </Button>
        )}
      </div>

      <div className="mt-8">
        {query.isPending ? (
          <div className="flex flex-col gap-3">
            <Skeleton className="h-[74px] w-full !rounded-2xl" />
            <Skeleton className="h-28 w-full !rounded-card" />
            <Skeleton className="h-28 w-full !rounded-card" />
          </div>
        ) : query.isError ? (
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        ) : (
          <>
            <ScheduleBoard
              label={`${host.name} schedule`}
              activities={query.data}
              days={21}
              renderAction={
                canManage
                  ? (a) =>
                      a.status === 'scheduled' &&
                      Date.parse(a.startsAt) > Date.now() && (
                        <Button variant="ghost" size="sm" onClick={() => setCancelTarget(a)}>
                          Cancel
                          <span className="sr-only">
                            {' '}
                            {a.title}, {dayLabel(new Date(a.startsAt))} {formatTime(a.startsAt)}
                          </span>
                        </Button>
                      )
                  : undefined
              }
            />
            {/* Booking isn't built, so the seeded "going" / "spots left" figures must not pass as real. */}
            <p className="mt-4 text-sm text-ink-3">Booking through Joinio isn’t open yet. Spaces taken on the sample sessions are demo data.</p>
          </>
        )}
      </div>

      {canManage && <ScheduleDialog host={host} open={creating} onClose={() => setCreating(false)} />}
      <Dialog
        open={cancelTarget !== null}
        onClose={() => !cancel.isPending && setCancelTarget(null)}
        title={`Cancel ${cancelTarget?.title ?? 'this session'}?`}
        description={
          cancelTarget
            ? `${dayLabel(new Date(cancelTarget.startsAt))} at ${formatTime(cancelTarget.startsAt)}. It stays on your public page marked as cancelled, so regulars know not to come.`
            : undefined
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setCancelTarget(null)} disabled={cancel.isPending}>
              Keep it
            </Button>
            <Button variant="danger" loading={cancel.isPending} onClick={() => cancelTarget && cancel.mutate(cancelTarget)}>
              Cancel session
            </Button>
          </>
        }
      >
        <FormError message={cancel.isError ? errorMessage(cancel.error) : null} />
      </Dialog>
    </div>
  );
}

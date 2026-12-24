import { useMutation } from '@tanstack/react-query';
import { ArrowLeft, CalendarPlus, Pause, Pencil, Play, Plus, RefreshCw, Trash2, XCircle } from 'lucide-react';
import { useId, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ImagePicker } from '../../components/ImagePicker';
import { ErrorState, NoPermissionPanel } from '../../components/StateViews';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardHeader } from '../../components/ui/Card';
import { Dialog } from '../../components/ui/Dialog';
import { FormError, inputClasses, TextArea, TextField } from '../../components/ui/Field';
import { Select } from '../../components/ui/Select';
import { Skeleton } from '../../components/ui/Spinner';
import { useToast } from '../../components/ui/Toast';
import {
  api,
  ApiError,
  errorMessage,
  EVENT_LIMITS,
  RECURRENCE_FREQUENCIES,
  SCHEDULE_LIMITS,
  type Category,
  type ClassSeriesStatus,
  type ClassSeriesView,
  type ClassSession,
  type RecurrenceFrequency,
  type RecurrenceSlotInput,
  type WorkspaceHost,
} from '../../lib/backend';
import { cx } from '../../lib/cx';
import { durationLabel } from '../../lib/format';
import {
  CLASS_SERIES_STATUS_LABELS,
  CLASS_SESSION_STATUS_LABELS,
  RECURRENCE_FREQUENCY_LABELS,
  WEEKDAY_FULL_LABELS,
} from '../../lib/labels';
import { useCategories, useHostClassSeriesDetail, useRefreshAll, useWorkspace } from '../../lib/queries';
import {
  addDaysDateStr,
  COMMON_TIMEZONES,
  formatDayInZone,
  formatLocalTimeLabel,
  formatMoneyCents,
  formatTimeInZone,
  getZoneParts,
  getZoneShortName,
  localDateTimeToUtcIso,
  todayDateStrInZone,
} from '../../lib/timezone';

function parseDollarsToCents(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/^\d+(?:\.\d{1,2})?$/.test(trimmed)) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

type SessionTab = 'upcoming' | 'past' | 'cancelled';

function EditSessionDialog({
  open,
  onClose,
  hostId,
  series,
  session,
}: {
  open: boolean;
  onClose: () => void;
  hostId: string;
  series: ClassSeriesView;
  session: ClassSession;
}) {
  const toast = useToast();
  const refreshAll = useRefreshAll();
  const parts = getZoneParts(session.startsAt, series.timezone);

  const [dateStr, setDateStr] = useState(parts.dateStr);
  const [timeStr, setTimeStr] = useState(parts.timeStr);
  const [durationStr, setDurationStr] = useState(String(session.durationMinutes));
  const [capacityOverrideStr, setCapacityOverrideStr] = useState(
    session.capacityOverride != null ? String(session.capacityOverride) : '',
  );
  const [locationOverride, setLocationOverride] = useState(session.locationOverride ?? '');
  const [leaderOverride, setLeaderOverride] = useState(session.leaderOverride ?? '');
  const [priceOverrideStr, setPriceOverrideStr] = useState(
    session.dropInPriceOverrideCents != null ? (session.dropInPriceOverrideCents / 100).toFixed(2) : '',
  );
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: async () => {
      setFieldErrors({});
      setErrMsg(null);
      let startsAt = '';
      try {
        startsAt = localDateTimeToUtcIso(dateStr, timeStr, series.timezone);
      } catch {
        setFieldErrors({ startsAt: 'Enter a valid date and time.' });
        throw new Error('local-validation');
      }
      const durationMinutes = Number(durationStr);
      if (!Number.isInteger(durationMinutes) || durationMinutes < SCHEDULE_LIMITS.durationMin || durationMinutes > SCHEDULE_LIMITS.durationMax) {
        setFieldErrors({ durationMinutes: 'Duration must be 15–600 minutes.' });
        throw new Error('local-validation');
      }
      let capacityOverride: number | null = null;
      if (capacityOverrideStr.trim()) {
        const c = Number(capacityOverrideStr.trim());
        if (!Number.isInteger(c) || c < 1 || c > SCHEDULE_LIMITS.capacityMax) {
          setFieldErrors({ capacityOverride: `Capacity must be 1–${SCHEDULE_LIMITS.capacityMax}.` });
          throw new Error('local-validation');
        }
        capacityOverride = c;
      }
      let dropInPriceOverrideCents: number | null = null;
      if (priceOverrideStr.trim()) {
        const p = parseDollarsToCents(priceOverrideStr);
        if (p === null) {
          setFieldErrors({ dropInPriceOverrideCents: 'Enter a valid dollar price or leave empty.' });
          throw new Error('local-validation');
        }
        dropInPriceOverrideCents = p;
      }
      return api.updateClassSession(hostId, session.id, {
        startsAt,
        durationMinutes,
        capacityOverride,
        locationOverride: locationOverride.trim() || null,
        leaderOverride: leaderOverride.trim() || null,
        dropInPriceOverrideCents,
      });
    },
    onSuccess: () => {
      toast.success('Session updated.');
      refreshAll();
      onClose();
    },
    onError: (err) => {
      if (err instanceof Error && err.message === 'local-validation') return;
      if (err instanceof ApiError) {
        setFieldErrors(err.fieldErrors);
        setErrMsg(err.message);
      } else {
        setErrMsg(errorMessage(err));
      }
    },
  });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Edit individual session"
      description={`Changes here apply only to this session (${series.timezone}) and will not alter your recurring weekday slots or other dates.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending}>
            Save session
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <FormError message={errMsg} />
        <div className="grid items-start gap-3 sm:grid-cols-3">
          <TextField label="Date" type="date" value={dateStr} onChange={(e) => setDateStr(e.target.value)} error={fieldErrors.startsAt} />
          <TextField label="Start time" type="time" value={timeStr} onChange={(e) => setTimeStr(e.target.value)} />
          <TextField label="Duration (min)" type="number" min={15} max={600} value={durationStr} onChange={(e) => setDurationStr(e.target.value)} error={fieldErrors.durationMinutes} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField
            label="Capacity override"
            optional
            type="number"
            min={1}
            max={1000}
            value={capacityOverrideStr}
            onChange={(e) => setCapacityOverrideStr(e.target.value)}
            placeholder={series.defaultCapacity != null ? `Default (${series.defaultCapacity})` : 'Unlimited'}
            error={fieldErrors.capacityOverride}
          />
          <TextField
            label="Drop-in price override (AUD)"
            optional
            prefix="$"
            value={priceOverrideStr}
            onChange={(e) => setPriceOverrideStr(e.target.value)}
            placeholder={`Default (${formatMoneyCents(series.dropInPriceCents, series.currency ?? 'AUD')})`}
            error={fieldErrors.dropInPriceOverrideCents}
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField
            label="Location override"
            optional
            value={locationOverride}
            onChange={(e) => setLocationOverride(e.target.value)}
            placeholder={series.defaultLocation || 'Use class default'}
            error={fieldErrors.locationOverride}
          />
          <TextField
            label="Instructor / leader override"
            optional
            value={leaderOverride}
            onChange={(e) => setLeaderOverride(e.target.value)}
            placeholder={series.defaultLeader || 'Use class default'}
            error={fieldErrors.leaderOverride}
          />
        </div>
      </div>
    </Dialog>
  );
}

function AddSingleSessionDialog({
  open,
  onClose,
  hostId,
  series,
}: {
  open: boolean;
  onClose: () => void;
  hostId: string;
  series: ClassSeriesView;
}) {
  const toast = useToast();
  const refreshAll = useRefreshAll();
  const defaultDay = addDaysDateStr(todayDateStrInZone(series.timezone), 1);
  const [dateStr, setDateStr] = useState(defaultDay);
  const [timeStr, setTimeStr] = useState('09:00');
  const [durationStr, setDurationStr] = useState(String(series.defaultDurationMinutes));
  const [capacityStr, setCapacityStr] = useState('');
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: async () => {
      setErrMsg(null);
      const startsAt = localDateTimeToUtcIso(dateStr, timeStr, series.timezone);
      const durationMinutes = Number(durationStr);
      const capacityOverride = capacityStr.trim() ? Number(capacityStr.trim()) : null;
      return api.createClassSession(hostId, series.id, {
        startsAt,
        durationMinutes,
        capacityOverride,
      });
    },
    onSuccess: () => {
      toast.success('Single session added.');
      refreshAll();
      onClose();
    },
    onError: (err) => setErrMsg(errorMessage(err)),
  });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Add single session"
      description={`Schedules one standalone occurrence under ${series.title} (${series.timezone}).`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => create.mutate()} loading={create.isPending}>
            Add session
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <FormError message={errMsg} />
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField label="Date" type="date" value={dateStr} onChange={(e) => setDateStr(e.target.value)} />
          <TextField label="Start time" type="time" value={timeStr} onChange={(e) => setTimeStr(e.target.value)} />
          <TextField label="Duration (min)" type="number" min={15} max={600} value={durationStr} onChange={(e) => setDurationStr(e.target.value)} />
          <TextField
            label="Capacity override"
            optional
            type="number"
            min={1}
            max={1000}
            value={capacityStr}
            onChange={(e) => setCapacityStr(e.target.value)}
            placeholder={series.defaultCapacity != null ? `Default (${series.defaultCapacity})` : 'Unlimited'}
          />
        </div>
      </div>
    </Dialog>
  );
}

function ClassDetailBody({
  host,
  categories,
  series,
  canManageClasses,
  canManageSessions,
}: {
  host: WorkspaceHost;
  categories: Category[];
  series: ClassSeriesView | null;
  canManageClasses: boolean;
  canManageSessions: boolean;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const refreshAll = useRefreshAll();
  const categoryIdField = useId();
  const tzIdField = useId();
  const freqIdField = useId();

  const initialTz = series?.timezone ?? host.timezone ?? 'Australia/Melbourne';
  const todayLocal = todayDateStrInZone(initialTz);

  const [title, setTitle] = useState(series?.title ?? '');
  const [categoryId, setCategoryId] = useState(series?.categoryId ?? categories[0]?.id ?? '');
  const [description, setDescription] = useState(series?.description ?? '');
  const [coverUrl, setCoverUrl] = useState<string | null>(series?.coverUrl ?? null);
  const [timezone, setTimezone] = useState(initialTz);
  const [durationStr, setDurationStr] = useState(String(series?.defaultDurationMinutes ?? 50));
  const [capacityStr, setCapacityStr] = useState(series?.defaultCapacity != null ? String(series.defaultCapacity) : '');
  const [defaultLocation, setDefaultLocation] = useState(series?.defaultLocation ?? '');
  const [defaultLeader, setDefaultLeader] = useState(series?.defaultLeader ?? '');
  const [city, setCity] = useState(series?.city ?? host.city ?? '');
  const [suburb, setSuburb] = useState(series?.suburb ?? host.suburb ?? '');
  const [isFreeDropIn, setIsFreeDropIn] = useState(series ? series.dropInPriceCents === 0 : false);
  const [dropInDollars, setDropInDollars] = useState(
    series && series.dropInPriceCents > 0 ? (series.dropInPriceCents / 100).toFixed(2) : '',
  );
  const [acceptsStripe, setAcceptsStripe] = useState(series?.acceptsStripe ?? false);
  const [acceptsManualPayment, setAcceptsManualPayment] = useState(series?.acceptsManualPayment ?? true);
  const [attendanceTrackingMode, setAttendanceTrackingMode] = useState<'optional' | 'disabled'>(
    series?.attendanceTrackingMode ?? 'optional',
  );
  const [policySummary, setPolicySummary] = useState(series?.cancellationPolicySummary ?? '');
  const [isRecurring, setIsRecurring] = useState(series?.isRecurring ?? true);
  const [frequency, setFrequency] = useState<RecurrenceFrequency>(series?.recurrenceFrequency ?? 'weekly');
  const [intervalStr, setIntervalStr] = useState(String(series?.recurrenceInterval ?? 1));
  const [seriesStartsOn, setSeriesStartsOn] = useState(series?.seriesStartsOn ?? todayLocal);
  const [seriesEndsOn, setSeriesEndsOn] = useState(series?.seriesEndsOn ?? '');

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  // Recurrence slots builder state
  const [slotsDraft, setSlotsDraft] = useState<RecurrenceSlotInput[]>(
    series?.slots.map((s) => ({
      dayOfWeek: s.dayOfWeek,
      localStartTime: s.localStartTime,
      durationMinutesOverride: s.durationMinutesOverride,
      locationOverride: s.locationOverride,
      leaderOverride: s.leaderOverride,
    })) ?? [{ dayOfWeek: 1, localStartTime: '07:00' }],
  );
  const [newSlotDay, setNewSlotDay] = useState(1);
  const [newSlotTime, setNewSlotTime] = useState('07:00');
  const [newSlotLoc, setNewSlotLoc] = useState('');

  // Generation window
  const [genFrom, setGenFrom] = useState(todayLocal);
  const [genUntil, setGenUntil] = useState(addDaysDateStr(todayLocal, 28));

  // Sessions filter & dialogs
  const [sessionTab, setSessionTab] = useState<SessionTab>('upcoming');
  const [editingSession, setEditingSession] = useState<ClassSession | null>(null);
  const [addSingleOpen, setAddSingleOpen] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<ClassSession | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  const seriesReadOnly = !canManageClasses || series?.status === 'archived';

  const saveSeries = useMutation({
    mutationFn: async () => {
      setFieldErrors({});
      setFormError(null);
      const errors: Record<string, string> = {};

      const defaultDurationMinutes = Number(durationStr);
      if (!Number.isInteger(defaultDurationMinutes) || defaultDurationMinutes < 15 || defaultDurationMinutes > 600) {
        errors.defaultDurationMinutes = 'Choose a duration between 15 and 600 minutes.';
      }
      let defaultCapacity: number | null = null;
      if (capacityStr.trim()) {
        const cap = Number(capacityStr.trim());
        if (!Number.isInteger(cap) || cap < 1 || cap > 1000) errors.defaultCapacity = 'Capacity must be 1–1000, or blank.';
        else defaultCapacity = cap;
      }
      let dropInPriceCents = 0;
      if (!isFreeDropIn) {
        const parsed = parseDollarsToCents(dropInDollars);
        if (parsed === null) errors.dropInPriceCents = 'Enter a valid dollar amount (e.g. 28 or 28.50).';
        else dropInPriceCents = parsed;
      }
      const recurrenceInterval = isRecurring ? Number(intervalStr) : null;
      if (isRecurring && (!recurrenceInterval || !Number.isInteger(recurrenceInterval) || recurrenceInterval < 1)) {
        errors.recurrenceInterval = 'Enter a whole number >= 1.';
      }

      if (Object.keys(errors).length > 0) {
        setFieldErrors(errors);
        setFormError('Please check the highlighted fields.');
        throw new Error('local-validation');
      }

      const payload = {
        categoryId,
        title,
        description,
        coverUrl,
        timezone,
        defaultDurationMinutes,
        defaultCapacity,
        defaultLocation,
        defaultLeader,
        city,
        suburb,
        isRecurring,
        recurrenceFrequency: isRecurring ? frequency : null,
        recurrenceInterval,
        seriesStartsOn: seriesStartsOn.trim() || null,
        seriesEndsOn: seriesEndsOn.trim() || null,
        dropInPriceCents,
        currency: 'AUD',
        acceptsStripe,
        acceptsManualPayment,
        attendanceTrackingMode,
        cancellationPolicySummary: policySummary,
      };

      if (series) return api.updateClassSeries(host.id, series.id, payload);
      return api.createClassSeries(host.id, payload);
    },
    onSuccess: (saved) => {
      toast.success(series ? 'Class offering saved.' : 'Class offering created.');
      refreshAll();
      if (!series) {
        navigate(`/manage/${host.handle}/classes/${saved.id}`, { replace: true });
      }
    },
    onError: (err) => {
      if (err instanceof Error && err.message === 'local-validation') return;
      if (err instanceof ApiError) {
        setFieldErrors(err.fieldErrors);
        setFormError(err.message);
      } else {
        setFormError(errorMessage(err));
      }
    },
  });

  const changeStatus = useMutation({
    mutationFn: (status: ClassSeriesStatus) => api.setClassSeriesStatus(host.id, series!.id, status),
    onSuccess: (updated) => {
      toast.info(`Class marked ${CLASS_SERIES_STATUS_LABELS[updated.status].toLowerCase()}.`);
      refreshAll();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const saveSlots = useMutation({
    mutationFn: () => api.replaceClassRecurrenceSlots(host.id, series!.id, slotsDraft),
    onSuccess: () => {
      toast.success('Recurring weekday schedule saved.');
      refreshAll();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const generateSessions = useMutation({
    mutationFn: () => api.generateClassSessions(host.id, series!.id, { fromDate: genFrom, untilDate: genUntil }),
    onSuccess: (res) => {
      if (res.created.length > 0) {
        toast.success(`Generated ${res.created.length} new sessions (${res.skippedCount} already scheduled).`);
      } else {
        toast.info(`All ${res.skippedCount} matching sessions already exist — zero duplicates added.`);
      }
      refreshAll();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const cancelSessionMut = useMutation({
    mutationFn: () => api.cancelClassSession(host.id, cancelTarget!.id, cancelReason),
    onSuccess: () => {
      toast.info('Session cancelled.');
      setCancelTarget(null);
      setCancelReason('');
      refreshAll();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const filteredSessions = useMemo(() => {
    const all = series?.sessions ?? [];
    const nowMs = Date.now();
    if (sessionTab === 'cancelled') return all.filter((s) => s.status === 'cancelled');
    if (sessionTab === 'past') return all.filter((s) => s.status !== 'cancelled' && Date.parse(s.endsAt) <= nowMs).reverse();
    return all.filter((s) => s.status === 'scheduled' && Date.parse(s.endsAt) > nowMs);
  }, [series?.sessions, sessionTab]);

  const addDraftSlot = () => {
    if (slotsDraft.some((s) => s.dayOfWeek === newSlotDay && s.localStartTime === newSlotTime)) {
      toast.error('That weekday and start time is already listed.');
      return;
    }
    setSlotsDraft((prev) =>
      [...prev, { dayOfWeek: newSlotDay, localStartTime: newSlotTime, locationOverride: newSlotLoc.trim() || null }].sort(
        (a, b) => a.dayOfWeek - b.dayOfWeek || a.localStartTime.localeCompare(b.localStartTime),
      ),
    );
    setNewSlotLoc('');
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Link to={`/manage/${host.handle}/classes`} className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-2 hover:text-ink">
            <ArrowLeft className="size-4" aria-hidden="true" />
            All classes
          </Link>
          {series && (
            <Badge tone={series.status === 'active' ? 'success' : series.status === 'paused' ? 'warn' : 'neutral'}>
              {CLASS_SERIES_STATUS_LABELS[series.status]}
            </Badge>
          )}
        </div>
        {series && canManageClasses && (
          <div className="flex flex-wrap items-center gap-2">
            {series.status === 'active' && (
              <Button variant="secondary" size="sm" onClick={() => changeStatus.mutate('paused')} loading={changeStatus.isPending}>
                <Pause className="size-3.5" aria-hidden="true" />
                Pause class
              </Button>
            )}
            {series.status === 'paused' && (
              <Button variant="accent" size="sm" onClick={() => changeStatus.mutate('active')} loading={changeStatus.isPending}>
                <Play className="size-3.5" aria-hidden="true" />
                Resume class
              </Button>
            )}
            {series.status !== 'archived' && (
              <Button variant="ghost" size="sm" onClick={() => changeStatus.mutate('archived')} loading={changeStatus.isPending}>
                Archive
              </Button>
            )}
          </div>
        )}
      </div>

      {series?.status === 'paused' && (
        <div role="status" className="rounded-card border border-warn/25 bg-warn-soft px-5 py-3.5 text-sm text-warn">
          <strong>This class offering is paused.</strong> New sessions cannot be generated while paused; existing sessions stay intact until edited or cancelled.
        </div>
      )}

      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          saveSeries.mutate();
        }}
        noValidate
        className="flex flex-col gap-6"
      >
        <FormError message={formError} />

        <Card>
          <CardHeader
            title="Class offering"
            description="Shared details and defaults for this reusable class. Scheduled dates live in Sessions below."
          />
          <div className="flex flex-col gap-5 p-5 sm:p-6">
            <TextField
              label="Class name"
              value={title}
              disabled={seriesReadOnly}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Reformer Foundations"
              maxLength={SCHEDULE_LIMITS.titleMax}
              error={fieldErrors.title}
            />

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <label htmlFor={categoryIdField} className="text-sm font-medium text-ink">
                  Category
                </label>
                <Select
                  id={categoryIdField}
                  value={categoryId}
                  disabled={seriesReadOnly}
                  invalid={!!fieldErrors.categoryId}
                  onChange={setCategoryId}
                  options={categories.map((cat) => ({ value: cat.id, label: cat.name }))}
                />
                {fieldErrors.categoryId && <p className="text-[13px] text-danger">{fieldErrors.categoryId}</p>}
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor={tzIdField} className="text-sm font-medium text-ink">
                  Time zone
                </label>
                <Select
                  id={tzIdField}
                  value={timezone}
                  disabled={seriesReadOnly}
                  invalid={!!fieldErrors.timezone}
                  onChange={setTimezone}
                  options={COMMON_TIMEZONES.map((tz) => ({ value: tz.value, label: tz.label }))}
                />
                {fieldErrors.timezone && <p className="text-[13px] text-danger">{fieldErrors.timezone}</p>}
              </div>
            </div>

            <TextArea
              label="Description"
              optional
              value={description}
              disabled={seriesReadOnly}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Who it’s for, skill level, and what to bring."
              maxLength={EVENT_LIMITS.descriptionMax}
              error={fieldErrors.description}
            />

            <ImagePicker
              label="Cover photo"
              shape="cover"
              value={coverUrl}
              disabled={seriesReadOnly}
              onChange={seriesReadOnly ? () => {} : setCoverUrl}
              hint="Wide banner photo shown for this class. PNG or JPG, up to 5 MB."
            >
              <div className="aspect-[16/10] w-full max-w-sm overflow-hidden rounded-2xl border border-line bg-[var(--host-soft)]">
                {coverUrl ? (
                  <img src={coverUrl} alt="" className="size-full object-cover" />
                ) : (
                  <div className="grid size-full place-items-center text-xs font-medium text-ink-3">No cover photo selected</div>
                )}
              </div>
            </ImagePicker>

            <div className="grid gap-4 sm:grid-cols-3">
              <TextField
                label="Default duration (min)"
                type="number"
                min={15}
                max={600}
                value={durationStr}
                disabled={seriesReadOnly}
                onChange={(e) => setDurationStr(e.target.value)}
                error={fieldErrors.defaultDurationMinutes}
              />
              <TextField
                label="Default capacity"
                optional
                type="number"
                min={1}
                max={1000}
                value={capacityStr}
                disabled={seriesReadOnly}
                onChange={(e) => setCapacityStr(e.target.value)}
                placeholder="Unlimited"
                error={fieldErrors.defaultCapacity}
              />
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-ink">Drop-in price</span>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-ink-2">
                    <input
                      type="checkbox"
                      checked={isFreeDropIn}
                      disabled={seriesReadOnly}
                      onChange={(e) => setIsFreeDropIn(e.target.checked)}
                      className="size-3.5 accent-ink"
                    />
                    Free ($0)
                  </label>
                </div>
                {isFreeDropIn ? (
                  <div className={cx(inputClasses, 'flex h-11 items-center text-ink-3')}>Free ($0.00 AUD)</div>
                ) : (
                  <input
                    aria-label="Drop-in price in AUD"
                    value={dropInDollars}
                    disabled={seriesReadOnly}
                    onChange={(e) => setDropInDollars(e.target.value)}
                    placeholder="32.00"
                    className={cx(inputClasses, 'h-11')}
                  />
                )}
                {fieldErrors.dropInPriceCents && <p className="text-[13px] text-danger">{fieldErrors.dropInPriceCents}</p>}
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label="Default studio / location"
                optional
                value={defaultLocation}
                disabled={seriesReadOnly}
                onChange={(e) => setDefaultLocation(e.target.value)}
                placeholder="e.g. Reformer Room A"
                maxLength={SCHEDULE_LIMITS.textMax}
                error={fieldErrors.defaultLocation}
              />
              <TextField
                label="Default instructor / leader"
                optional
                value={defaultLeader}
                disabled={seriesReadOnly}
                onChange={(e) => setDefaultLeader(e.target.value)}
                placeholder="e.g. Maya Okafor"
                maxLength={SCHEDULE_LIMITS.textMax}
                error={fieldErrors.defaultLeader}
              />
              <TextField
                label="City"
                optional
                value={city}
                disabled={seriesReadOnly}
                onChange={(e) => setCity(e.target.value)}
                maxLength={EVENT_LIMITS.placeMax}
              />
              <TextField
                label="Suburb"
                optional
                value={suburb}
                disabled={seriesReadOnly}
                onChange={(e) => setSuburb(e.target.value)}
                maxLength={EVENT_LIMITS.placeMax}
              />
            </div>

            <TextArea
              label="Host cancellation policy summary"
              optional
              value={policySummary}
              disabled={seriesReadOnly}
              onChange={(e) => setPolicySummary(e.target.value)}
              placeholder="Optional summary shown for participant clarity (bookings & policies apply in later modules)."
              maxLength={EVENT_LIMITS.policySummaryMax}
              className="[&_textarea]:min-h-20"
            />

            <div className="rounded-2xl border border-line bg-paper/60 p-4">
              <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-ink">
                <input
                  type="checkbox"
                  checked={isRecurring}
                  disabled={seriesReadOnly}
                  onChange={(e) => setIsRecurring(e.target.checked)}
                  className="size-4 accent-ink"
                />
                Recurring weekly/biweekly/monthly class schedule
              </label>

              {isRecurring && (
                <div className="mt-4 grid gap-4 sm:grid-cols-4">
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor={freqIdField} className="text-sm font-medium text-ink">
                      Cadence
                    </label>
                    <Select
                      id={freqIdField}
                      value={frequency}
                      disabled={seriesReadOnly}
                      onChange={(v) => setFrequency(v as RecurrenceFrequency)}
                      options={RECURRENCE_FREQUENCIES.map((f) => ({
                        value: f,
                        label: RECURRENCE_FREQUENCY_LABELS[f],
                      }))}
                    />
                  </div>
                  <TextField
                    label="Interval"
                    type="number"
                    min={1}
                    value={intervalStr}
                    disabled={seriesReadOnly}
                    onChange={(e) => setIntervalStr(e.target.value)}
                    error={fieldErrors.recurrenceInterval}
                  />
                  <TextField
                    label="Series start date"
                    type="date"
                    value={seriesStartsOn}
                    disabled={seriesReadOnly}
                    onChange={(e) => setSeriesStartsOn(e.target.value)}
                    error={fieldErrors.seriesStartsOn}
                  />
                  <TextField
                    label="Series end date"
                    optional
                    type="date"
                    value={seriesEndsOn}
                    disabled={seriesReadOnly}
                    onChange={(e) => setSeriesEndsOn(e.target.value)}
                    error={fieldErrors.seriesEndsOn}
                  />
                </div>
              )}
            </div>
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Accepted payment methods"
            description="Choose how participants can settle paid single-session drop-ins. Confirmed Event fees do not apply to class bookings."
          />
          <div className="flex flex-col gap-3 p-5 sm:p-6">
            <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-ink">
              <input
                type="checkbox"
                checked={acceptsStripe}
                disabled={seriesReadOnly}
                onChange={(e) => setAcceptsStripe(e.target.checked)}
                className="size-4 accent-ink"
              />
              Accept Card payments via Stripe Standard Connect (DEMO test mode)
            </label>
            <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-ink">
              <input
                type="checkbox"
                checked={acceptsManualPayment}
                disabled={seriesReadOnly}
                onChange={(e) => setAcceptsManualPayment(e.target.checked)}
                className="size-4 accent-ink"
              />
              Accept Cash / PayID manual confirmation (configured in Payments)
            </label>
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Optional attendance tracking"
            description="Choose whether authorised team members can mark attended, no-show, or excused on confirmed sessions. Unrecorded never implies no-show."
          />
          <div className="p-5 sm:p-6">
            <Select
              value={attendanceTrackingMode}
              disabled={seriesReadOnly}
              onChange={(v) => setAttendanceTrackingMode(v as 'optional' | 'disabled')}
              options={[
                { value: 'optional', label: 'Optional tracking enabled' },
                { value: 'disabled', label: 'Disabled (attendance not tracked)' },
              ]}
            />
          </div>
        </Card>

        {!seriesReadOnly && (
          <div className="flex justify-end">
            <Button type="submit" loading={saveSeries.isPending}>
              {series ? 'Save class offering' : 'Create class & configure schedule'}
            </Button>
          </div>
        )}
      </form>

      {series && series.isRecurring && (
        <Card>
          <CardHeader
            title="Recurring weekly slots & session generation"
            description="Define which weekdays and local times repeat, then idempotently generate concrete sessions without overwriting edits."
          />
          <div className="flex flex-col gap-6 p-5 sm:p-6">
            <div>
              {slotsDraft.length === 0 ? (
                <p className="rounded-xl border border-dashed border-line-strong px-4 py-5 text-center text-sm text-ink-3">
                  No weekday slots added yet. Add at least one slot below.
                </p>
              ) : (
                <ul className="flex flex-wrap gap-2">
                  {slotsDraft.map((slot) => (
                    <li
                      key={`${slot.dayOfWeek}-${slot.localStartTime}`}
                      className="inline-flex items-center gap-2 rounded-full border border-line-strong bg-surface py-1.5 pr-2 pl-3.5 text-sm"
                    >
                      <span className="font-medium text-ink">
                        {WEEKDAY_FULL_LABELS[slot.dayOfWeek]} · {formatLocalTimeLabel(slot.localStartTime)}
                      </span>
                      {slot.locationOverride && <span className="text-xs text-ink-3">({slot.locationOverride})</span>}
                      {!seriesReadOnly && (
                        <button
                          type="button"
                          onClick={() =>
                            setSlotsDraft((prev) =>
                              prev.filter((x) => !(x.dayOfWeek === slot.dayOfWeek && x.localStartTime === slot.localStartTime)),
                            )
                          }
                          aria-label={`Remove ${WEEKDAY_FULL_LABELS[slot.dayOfWeek]} ${slot.localStartTime}`}
                          className="grid size-6 place-items-center rounded-full text-ink-3 hover:bg-paper-2 hover:text-ink"
                        >
                          <Trash2 className="size-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              {!seriesReadOnly && (
                <div className="mt-4 flex flex-wrap items-end gap-3 rounded-2xl border border-line bg-paper/60 p-4">
                  <div className="flex flex-col gap-1">
                    <label className="text-xs font-medium text-ink-2">Weekday</label>
                    <Select
                      size="sm"
                      ariaLabel="Weekday"
                      value={String(newSlotDay)}
                      onChange={(v) => setNewSlotDay(Number(v))}
                      className="w-36"
                      options={WEEKDAY_FULL_LABELS.map((label, idx) => ({
                        value: String(idx),
                        label,
                      }))}
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-xs font-medium text-ink-2">Local start ({series.timezone})</label>
                    <input
                      type="time"
                      value={newSlotTime}
                      onChange={(e) => setNewSlotTime(e.target.value)}
                      className={cx(inputClasses, 'h-10 w-36')}
                    />
                  </div>
                  <div className="flex min-w-40 flex-1 flex-col gap-1">
                    <label className="text-xs font-medium text-ink-2">Room / location override (optional)</label>
                    <input
                      value={newSlotLoc}
                      onChange={(e) => setNewSlotLoc(e.target.value)}
                      placeholder={series.defaultLocation || 'Same as default'}
                      className={cx(inputClasses, 'h-10')}
                    />
                  </div>
                  <Button type="button" variant="secondary" size="sm" onClick={addDraftSlot}>
                    <Plus className="size-4" aria-hidden="true" />
                    Add slot
                  </Button>
                  <Button type="button" size="sm" onClick={() => saveSlots.mutate()} loading={saveSlots.isPending}>
                    Save weekday slots
                  </Button>
                </div>
              )}
            </div>

            {canManageSessions && (
              <div className="border-t border-line pt-5">
                <h3 className="text-base font-semibold">Generate sessions</h3>
                <p className="mt-1 text-sm text-ink-2">
                  Safe to re-run: already-scheduled, edited, or cancelled sessions are never duplicated or overwritten.
                </p>
                <div className="mt-3 flex flex-wrap items-end gap-3">
                  <TextField label="From date" type="date" value={genFrom} onChange={(e) => setGenFrom(e.target.value)} className="w-44" />
                  <TextField label="Until date" type="date" value={genUntil} onChange={(e) => setGenUntil(e.target.value)} className="w-44" />
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setGenUntil(addDaysDateStr(genFrom, 28))}
                  >
                    +4 weeks
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setGenUntil(addDaysDateStr(genFrom, 56))}
                  >
                    +8 weeks
                  </Button>
                  <Button
                    type="button"
                    onClick={() => generateSessions.mutate()}
                    loading={generateSessions.isPending}
                    disabled={series.status !== 'active' || series.slots.length === 0}
                  >
                    <RefreshCw className="size-4" aria-hidden="true" />
                    Generate sessions
                  </Button>
                </div>
              </div>
            )}
          </div>
        </Card>
      )}

      {series && (
        <Card>
          <CardHeader
            title="Class sessions"
            description={`Individual scheduled dates for ${series.title} in ${series.timezone}.`}
            action={
              canManageSessions &&
              series.status === 'active' && (
                <Button variant="secondary" size="sm" onClick={() => setAddSingleOpen(true)}>
                  <CalendarPlus className="size-4" aria-hidden="true" />
                  Add single session
                </Button>
              )
            }
          />
          <div className="p-5 sm:p-6">
            <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter class sessions">
              {(
                [
                  { id: 'upcoming', label: 'Upcoming' },
                  { id: 'past', label: 'Past' },
                  { id: 'cancelled', label: 'Cancelled' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={sessionTab === tab.id}
                  onClick={() => setSessionTab(tab.id)}
                  className={cx(
                    'rounded-full border px-3.5 py-1 text-xs font-medium transition-colors',
                    sessionTab === tab.id ? 'border-ink bg-ink text-paper' : 'border-line bg-paper text-ink-2 hover:border-ink/40',
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {filteredSessions.length === 0 ? (
              <p className="mt-4 rounded-2xl border border-dashed border-line-strong px-5 py-8 text-center text-sm text-ink-3">
                No {sessionTab} sessions yet.
              </p>
            ) : (
              <ul className="mt-4 divide-y divide-line overflow-hidden rounded-2xl border border-line">
                {filteredSessions.map((cs) => {
                  const tzShort = getZoneShortName(cs.startsAt, series.timezone);
                  const capLabel = cs.effectiveCapacity === null ? 'Unlimited capacity' : `Capacity: ${cs.effectiveCapacity}`;
                  const locLabel = cs.locationOverride ?? series.defaultLocation;
                  const leaderLabel = cs.leaderOverride ?? series.defaultLeader;
                  const isFuture = Date.parse(cs.startsAt) > Date.now();
                  return (
                    <li key={cs.id} className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={cx('font-medium text-ink', cs.status === 'cancelled' && 'text-ink-3 line-through')}>
                            {formatDayInZone(cs.startsAt, series.timezone)} · {formatTimeInZone(cs.startsAt, series.timezone)} ({tzShort})
                          </span>
                          <Badge tone={cs.status === 'cancelled' ? 'danger' : 'success'}>
                            {CLASS_SESSION_STATUS_LABELS[cs.status]}
                          </Badge>
                          <Badge tone="outline">{cs.recurrenceSlotId ? 'Recurring' : 'Single'}</Badge>
                          {cs.capacityOverride !== null && <Badge tone="neutral">Custom cap</Badge>}
                        </div>
                        <p className="mt-1 text-xs text-ink-2">
                          {durationLabel(cs.durationMinutes)} · {capLabel}
                          {locLabel ? ` · ${locLabel}` : ''}
                          {leaderLabel ? ` · ${leaderLabel}` : ''}
                        </p>
                        {cs.cancellationReason && <p className="mt-1 text-xs text-danger">Reason: {cs.cancellationReason}</p>}
                      </div>

                      {canManageSessions && cs.status === 'scheduled' && (
                        <div className="flex items-center gap-1.5">
                          <Button variant="ghost" size="sm" onClick={() => setEditingSession(cs)}>
                            <Pencil className="size-3.5" aria-hidden="true" />
                            Edit
                          </Button>
                          {isFuture && (
                            <Button variant="ghost" size="sm" onClick={() => setCancelTarget(cs)}>
                              <XCircle className="size-3.5 text-danger" aria-hidden="true" />
                              Cancel
                            </Button>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </Card>
      )}

      {series && editingSession && (
        <EditSessionDialog
          open={!!editingSession}
          onClose={() => setEditingSession(null)}
          hostId={host.id}
          series={series}
          session={editingSession}
        />
      )}

      {series && addSingleOpen && (
        <AddSingleSessionDialog
          open={addSingleOpen}
          onClose={() => setAddSingleOpen(false)}
          hostId={host.id}
          series={series}
        />
      )}

      <Dialog
        open={!!cancelTarget}
        onClose={() => {
          setCancelTarget(null);
          setCancelReason('');
        }}
        title="Cancel this session?"
        description={
          cancelTarget && series
            ? `${formatDayInZone(cancelTarget.startsAt, series.timezone)} at ${formatTimeInZone(cancelTarget.startsAt, series.timezone)} remains recorded as cancelled.`
            : undefined
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setCancelTarget(null)}>
              Keep session
            </Button>
            <Button variant="danger" onClick={() => cancelSessionMut.mutate()} loading={cancelSessionMut.isPending}>
              Cancel session
            </Button>
          </>
        }
      >
        <TextField
          label="Cancellation reason"
          optional
          value={cancelReason}
          onChange={(e) => setCancelReason(e.target.value)}
          placeholder="e.g. Coach away"
        />
      </Dialog>
    </div>
  );
}

export default function ClassDetail() {
  const ws = useWorkspace();
  const { seriesId } = useParams();
  const isNew = !seriesId;
  const categoriesQuery = useCategories('class');
  const detailQuery = useHostClassSeriesDetail(ws.host.id, isNew ? undefined : seriesId);

  const canView = ws.permissions.includes('workspace.view');
  const canManageClasses = ws.permissions.includes('classes.manage');
  const canManageSessions = canManageClasses || ws.permissions.includes('schedule.manage');

  if (!canView || (isNew && !canManageClasses)) {
    return <NoPermissionPanel what={isNew ? 'create classes' : 'view this class'} />;
  }

  if (categoriesQuery.isPending || (!isNew && detailQuery.isPending)) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-44" />
        <Skeleton className="h-80 w-full !rounded-card" />
      </div>
    );
  }

  if (categoriesQuery.isError) return <ErrorState error={categoriesQuery.error} onRetry={() => categoriesQuery.refetch()} />;
  if (!isNew && detailQuery.isError) return <ErrorState error={detailQuery.error} onRetry={() => detailQuery.refetch()} />;

  return (
    <ClassDetailBody
      key={isNew ? 'new' : detailQuery.data!.id}
      host={ws.host}
      categories={categoriesQuery.data}
      series={isNew ? null : detailQuery.data!}
      canManageClasses={canManageClasses}
      canManageSessions={canManageSessions}
    />
  );
}

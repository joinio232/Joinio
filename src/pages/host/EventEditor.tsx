import { useMutation } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, Pencil, Plus, Ticket, Trash2, XCircle } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ImagePicker } from '../../components/ImagePicker';
import { ErrorState, NoPermissionPanel } from '../../components/StateViews';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardHeader } from '../../components/ui/Card';
import { Dialog } from '../../components/ui/Dialog';
import { FormError, TextArea, TextField } from '../../components/ui/Field';
import { Select } from '../../components/ui/Select';
import { Skeleton } from '../../components/ui/Spinner';
import { useToast } from '../../components/ui/Toast';
import {
  api,
  ApiError,
  errorMessage,
  EVENT_LIMITS,
  type Category,
  type EventTicketType,
  type EventView,
  type WorkspaceHost,
} from '../../lib/backend';
import { EVENT_STATUS_LABELS } from '../../lib/labels';
import { useCategories, useHostEvent, useRefreshAll, useWorkspace } from '../../lib/queries';
import {
  addDaysDateStr,
  COMMON_TIMEZONES,
  formatMoneyCents,
  getZoneParts,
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

function toDateTimeLocal(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function TicketDialog({
  open,
  onClose,
  hostId,
  event,
  editing,
}: {
  open: boolean;
  onClose: () => void;
  hostId: string;
  event: EventView;
  editing: EventTicketType | null;
}) {
  const toast = useToast();
  const refreshAll = useRefreshAll();
  const priceId = useId();

  const [name, setName] = useState(editing?.name ?? '');
  const [description, setDescription] = useState(editing?.description ?? '');
  const [isFree, setIsFree] = useState(editing ? editing.priceCents === 0 : false);
  const [priceDollars, setPriceDollars] = useState(
    editing && editing.priceCents > 0 ? (editing.priceCents / 100).toFixed(2) : '',
  );
  const [capacityStr, setCapacityStr] = useState(editing?.capacity != null ? String(editing.capacity) : '');
  const [minPerOrderStr, setMinPerOrderStr] = useState(String(editing?.minPerOrder ?? 1));
  const [maxPerOrderStr, setMaxPerOrderStr] = useState(editing?.maxPerOrder != null ? String(editing.maxPerOrder) : '');
  const [isActive, setIsActive] = useState(editing?.isActive ?? true);
  const [ebEnabled, setEbEnabled] = useState(editing?.earlyBirdPriceCents !== null && editing?.earlyBirdPriceCents !== undefined);
  const [ebPriceDollars, setEbPriceDollars] = useState(
    editing?.earlyBirdPriceCents != null ? (editing.earlyBirdPriceCents / 100).toFixed(2) : '',
  );
  const [ebStartsAt, setEbStartsAt] = useState(toDateTimeLocal(editing?.earlyBirdStartsAt ?? null));
  const [ebEndsAt, setEbEndsAt] = useState(toDateTimeLocal(editing?.earlyBirdEndsAt ?? null));
  const [ebMaxQtyStr, setEbMaxQtyStr] = useState(editing?.earlyBirdMaxQuantity != null ? String(editing.earlyBirdMaxQuantity) : '');
  const [localError, setLocalError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const save = useMutation({
    mutationFn: async () => {
      setFieldErrors({});
      setLocalError(null);

      let priceCents = 0;
      if (!isFree) {
        const parsed = parseDollarsToCents(priceDollars);
        if (parsed === null) {
          setFieldErrors({ priceCents: 'Enter a valid amount (e.g. 25 or 25.50).' });
          throw new Error('local-validation');
        }
        priceCents = parsed;
      }

      const capTrim = capacityStr.trim();
      let capacity: number | null = null;
      if (capTrim) {
        const n = Number(capTrim);
        if (!Number.isInteger(n) || n <= 0) {
          setFieldErrors({ capacity: 'Enter a whole number above 0, or leave empty.' });
          throw new Error('local-validation');
        }
        capacity = n;
      }

      const minPerOrder = Number(minPerOrderStr);
      if (!Number.isInteger(minPerOrder) || minPerOrder < 1) {
        setFieldErrors({ minPerOrder: 'Minimum per order must be at least 1.' });
        throw new Error('local-validation');
      }

      const maxTrim = maxPerOrderStr.trim();
      let maxPerOrder: number | null = null;
      if (maxTrim) {
        const n = Number(maxTrim);
        if (!Number.isInteger(n) || n < minPerOrder) {
          setFieldErrors({ maxPerOrder: 'Maximum must be at least the minimum per order.' });
          throw new Error('local-validation');
        }
        maxPerOrder = n;
      }

      let earlyBirdPriceCents: number | null = null;
      let earlyBirdStartsAt: string | null = null;
      let earlyBirdEndsAt: string | null = null;
      let earlyBirdMaxQuantity: number | null = null;
      if (!isFree && ebEnabled) {
        const parsedEb = parseDollarsToCents(ebPriceDollars);
        if (parsedEb === null) {
          setFieldErrors({ earlyBirdPriceCents: 'Enter a valid Early Bird amount (e.g. 15.00).' });
          throw new Error('local-validation');
        }
        earlyBirdPriceCents = parsedEb;
        earlyBirdStartsAt = ebStartsAt ? new Date(ebStartsAt).toISOString() : null;
        earlyBirdEndsAt = ebEndsAt ? new Date(ebEndsAt).toISOString() : null;
        if (ebMaxQtyStr.trim()) {
          const n = Number(ebMaxQtyStr.trim());
          if (!Number.isInteger(n) || n < 1) {
            setFieldErrors({ earlyBirdMaxQuantity: 'Enter a whole number of at least 1.' });
            throw new Error('local-validation');
          }
          earlyBirdMaxQuantity = n;
        }
      }

      return api.upsertEventTicketType(hostId, event.id, {
        id: editing?.id,
        name,
        description,
        priceCents,
        currency: 'AUD',
        earlyBirdPriceCents,
        earlyBirdStartsAt,
        earlyBirdEndsAt,
        earlyBirdMaxQuantity,
        capacity,
        minPerOrder,
        maxPerOrder,
        isActive,
      });
    },
    onSuccess: () => {
      toast.success(editing ? 'Ticket tier updated.' : 'Ticket tier added.');
      refreshAll();
      onClose();
    },
    onError: (err) => {
      if (err instanceof Error && err.message === 'local-validation') return;
      if (err instanceof ApiError) {
        setFieldErrors(err.fieldErrors);
        setLocalError(err.message);
      } else {
        setLocalError(errorMessage(err));
      }
    },
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={editing ? 'Edit ticket type' : 'Add ticket type'}
      description={
        event.overallCapacity !== null
          ? `Caps total venue allocations at ${event.overallCapacity}; individual ticket tiers cannot exceed this limit.`
          : 'Configure ticket pricing and availability limits.'
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button onClick={onSubmit} loading={save.isPending}>
            {editing ? 'Save ticket tier' : 'Add ticket tier'}
          </Button>
        </>
      }
    >
      <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        <FormError message={localError} />
        <TextField
          label="Ticket name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="General Admission"
          maxLength={EVENT_LIMITS.ticketNameMax}
          error={fieldErrors.name}
        />
        <TextArea
          label="Description"
          optional
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="What’s included with this ticket"
          maxLength={EVENT_LIMITS.ticketDescMax}
          className="[&_textarea]:min-h-20"
          error={fieldErrors.description}
        />

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm font-medium text-ink">Pricing</span>
            <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-ink-2">
              <input
                type="checkbox"
                checked={isFree}
                onChange={(e) => setIsFree(e.target.checked)}
                className="size-4 accent-ink"
              />
              Free ticket ($0)
            </label>
          </div>
          {!isFree && (
            <TextField
              id={priceId}
              label="Standard ticket price (AUD)"
              prefix="$"
              inputMode="decimal"
              value={priceDollars}
              onChange={(e) => setPriceDollars(e.target.value)}
              placeholder="25.00"
              error={fieldErrors.priceCents}
            />
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <TextField
            label="Tier capacity"
            optional
            type="number"
            min={1}
            step={1}
            value={capacityStr}
            onChange={(e) => setCapacityStr(e.target.value)}
            placeholder="Unlimited"
            error={fieldErrors.capacity}
          />
          <TextField
            label="Min / order"
            type="number"
            min={1}
            step={1}
            value={minPerOrderStr}
            onChange={(e) => setMinPerOrderStr(e.target.value)}
            error={fieldErrors.minPerOrder}
          />
          <TextField
            label="Max / order"
            optional
            type="number"
            min={1}
            step={1}
            value={maxPerOrderStr}
            onChange={(e) => setMaxPerOrderStr(e.target.value)}
            placeholder="No limit"
            error={fieldErrors.maxPerOrder}
          />
        </div>

        <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-line bg-paper px-3.5 py-2.5 text-sm">
          <input
            type="checkbox"
            checked={isActive}
            onChange={(e) => setIsActive(e.target.checked)}
            className="size-4 accent-ink"
          />
          <span className="font-medium text-ink">Active (available when event is published)</span>
        </label>
        {fieldErrors.isActive && <p className="text-xs text-danger">{fieldErrors.isActive}</p>}

        {!isFree && (
          <div className="flex flex-col gap-3 rounded-xl border border-line bg-paper p-3.5">
            <label className="flex cursor-pointer items-center gap-2.5 text-sm">
              <input
                type="checkbox"
                checked={ebEnabled}
                onChange={(e) => setEbEnabled(e.target.checked)}
                className="size-4 accent-ink"
              />
              <span className="font-medium text-ink">Enable Early Bird pricing</span>
            </label>
            <p className="text-xs text-ink-3">
              Automatically switches to the standard price once the Early Bird end time passes or the quantity cap fills.
            </p>
            {ebEnabled && (
              <div className="flex flex-col gap-3 pt-1">
                <div className="grid gap-3 sm:grid-cols-2">
                  <TextField
                    label="Early Bird price (AUD)"
                    prefix="$"
                    inputMode="decimal"
                    value={ebPriceDollars}
                    onChange={(e) => setEbPriceDollars(e.target.value)}
                    placeholder="18.00"
                    error={fieldErrors.earlyBirdPriceCents}
                  />
                  <TextField
                    label="Early Bird cap"
                    optional
                    type="number"
                    min={1}
                    step={1}
                    value={ebMaxQtyStr}
                    onChange={(e) => setEbMaxQtyStr(e.target.value)}
                    placeholder="All tickets"
                    error={fieldErrors.earlyBirdMaxQuantity}
                  />
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <TextField
                    label="Starts at"
                    optional
                    type="datetime-local"
                    value={ebStartsAt}
                    onChange={(e) => setEbStartsAt(e.target.value)}
                    error={fieldErrors.earlyBirdStartsAt}
                  />
                  <TextField
                    label="Ends at"
                    optional
                    type="datetime-local"
                    value={ebEndsAt}
                    onChange={(e) => setEbEndsAt(e.target.value)}
                    error={fieldErrors.earlyBirdEndsAt}
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </form>
    </Dialog>
  );
}

function EventEditorBody({
  host,
  categories,
  existing,
  canManageEvents,
  canManageTickets,
  canCancel,
}: {
  host: WorkspaceHost;
  categories: Category[];
  existing: EventView | null;
  canManageEvents: boolean;
  canManageTickets: boolean;
  canCancel: boolean;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const refreshAll = useRefreshAll();
  const categorySelectId = useId();
  const timezoneSelectId = useId();

  const initialTz = existing?.timezone ?? host.timezone ?? 'Australia/Melbourne';
  const defaultDate = addDaysDateStr(todayDateStrInZone(initialTz), 7);
  const startParts = existing ? getZoneParts(existing.startsAt, initialTz) : null;
  const endParts = existing ? getZoneParts(existing.endsAt, initialTz) : null;

  const [title, setTitle] = useState(existing?.title ?? '');
  const [categoryId, setCategoryId] = useState(existing?.categoryId ?? categories[0]?.id ?? '');
  const [description, setDescription] = useState(existing?.description ?? '');
  const [coverUrl, setCoverUrl] = useState<string | null>(existing?.coverUrl ?? null);
  const [timezone, setTimezone] = useState(initialTz);
  const [startDate, setStartDate] = useState(startParts?.dateStr ?? defaultDate);
  const [startTime, setStartTime] = useState(startParts?.timeStr ?? '18:00');
  const [endDate, setEndDate] = useState(endParts?.dateStr ?? defaultDate);
  const [endTime, setEndTime] = useState(endParts?.timeStr ?? '20:00');
  const [overallCapacityStr, setOverallCapacityStr] = useState(
    existing?.overallCapacity != null ? String(existing.overallCapacity) : '',
  );
  const [venueName, setVenueName] = useState(existing?.venueName ?? '');
  const [streetAddress, setStreetAddress] = useState(existing?.streetAddress ?? '');
  const [city, setCity] = useState(existing?.city ?? host.city ?? '');
  const [suburb, setSuburb] = useState(existing?.suburb ?? host.suburb ?? '');
  const [organizerName, setOrganizerName] = useState(existing?.organizerName ?? host.name ?? '');
  const [attendanceTrackingMode, setAttendanceTrackingMode] = useState<'optional' | 'disabled'>(
    existing?.attendanceTrackingMode ?? 'optional',
  );
  const [acceptsStripe, setAcceptsStripe] = useState(existing?.acceptsStripe ?? false);
  const [acceptsManualPayment, setAcceptsManualPayment] = useState(existing?.acceptsManualPayment ?? true);

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [ticketDialog, setTicketDialog] = useState<{ open: boolean; editing: EventTicketType | null }>({
    open: false,
    editing: null,
  });
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState<string | null>(null);

  const readOnly = !canManageEvents || existing?.status === 'cancelled' || existing?.status === 'completed';

  function buildPayload() {
    const errors: Record<string, string> = {};
    let startsAt = '';
    let endsAt = '';
    try {
      startsAt = localDateTimeToUtcIso(startDate, startTime, timezone);
    } catch {
      errors.startsAt = 'Enter a valid start date and time.';
    }
    try {
      endsAt = localDateTimeToUtcIso(endDate, endTime, timezone);
    } catch {
      errors.endsAt = 'Enter a valid end date and time.';
    }
    if (startsAt && endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) {
      errors.endsAt = 'End time must be later than start time.';
    }

    const capTrim = overallCapacityStr.trim();
    let overallCapacity: number | null = null;
    if (capTrim) {
      const parsed = Number(capTrim);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        errors.overallCapacity = 'Enter a whole number above 0, or leave blank.';
      } else {
        overallCapacity = parsed;
      }
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setFormError('Please check the highlighted fields.');
      return null;
    }

    return {
      categoryId,
      title,
      description,
      coverUrl,
      startsAt,
      endsAt,
      timezone,
      city,
      suburb,
      venueName,
      streetAddress,
      organizerName,
      overallCapacity,
      attendanceTrackingMode,
      acceptsStripe,
      acceptsManualPayment,
    };
  }

  const save = useMutation({
    mutationFn: async () => {
      setFieldErrors({});
      setFormError(null);
      const payload = buildPayload();
      if (!payload) throw new Error('local-validation');
      if (existing) {
        return api.updateEvent(host.id, existing.id, payload);
      }
      return api.createEventDraft(host.id, payload);
    },
    onSuccess: (saved) => {
      toast.success(existing ? 'Event changes saved.' : 'Event draft created.');
      refreshAll();
      if (!existing) {
        navigate(`/manage/${host.handle}/events/${saved.id}`, { replace: true });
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

  const publish = useMutation({
    mutationFn: async () => {
      if (!existing) throw new Error('Save the event draft first.');
      setFieldErrors({});
      setFormError(null);
      const payload = buildPayload();
      if (!payload) throw new Error('local-validation');
      await api.updateEvent(host.id, existing.id, payload);
      return api.publishEvent(host.id, existing.id);
    },
    onSuccess: () => {
      toast.success('Event published.');
      refreshAll();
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

  const cancelEv = useMutation({
    mutationFn: async () => {
      const trimmed = cancelReason.trim();
      if (!trimmed) {
        setCancelError('Enter a reason for cancelling this event.');
        throw new Error('local-validation');
      }
      setCancelError(null);
      return api.cancelEvent(host.id, existing!.id, trimmed);
    },
    onSuccess: () => {
      toast.info('Event cancelled. Its record remains in your history.');
      setCancelOpen(false);
      setCancelReason('');
      setCancelError(null);
      refreshAll();
    },
    onError: (err) => {
      if (err instanceof Error && err.message === 'local-validation') return;
      setCancelError(errorMessage(err));
    },
  });

  const deleteTicket = useMutation({
    mutationFn: (tierId: string) => api.deleteEventTicketType(host.id, existing!.id, tierId),
    onSuccess: () => {
      toast.info('Ticket tier removed.');
      refreshAll();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Link
            to={`/manage/${host.handle}/events`}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-2 hover:text-ink"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            All events
          </Link>
          {existing && (
            <Badge tone={existing.status === 'published' ? 'success' : existing.status === 'cancelled' ? 'danger' : 'warn'}>
              {EVENT_STATUS_LABELS[existing.status]}
            </Badge>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {existing && canCancel && (existing.status === 'draft' || existing.status === 'published') && (
            <Button variant="ghost" onClick={() => setCancelOpen(true)}>
              <XCircle className="size-4" aria-hidden="true" />
              Cancel event
            </Button>
          )}
          {existing && canManageEvents && existing.status === 'draft' && (
            <Button variant="accent" onClick={() => publish.mutate()} loading={publish.isPending}>
              <CheckCircle2 className="size-4" aria-hidden="true" />
              Publish event
            </Button>
          )}
        </div>
      </div>

      {existing?.status === 'cancelled' && (
        <div role="status" className="rounded-card border border-danger/25 bg-danger-soft px-5 py-4 text-sm text-danger">
          <strong>This event has been cancelled.</strong>
          {existing.cancellationReason && <span className="ml-1">Reason: {existing.cancellationReason}</span>}
          <span className="block text-xs text-danger/80">Cancelled events remain preserved for historical and audit records.</span>
        </div>
      )}

      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
        <FormError message={formError} />

        <Card>
          <CardHeader title="Event details" description="Shown to people on your host schedule once published." />
          <div className="flex flex-col gap-5 p-5 sm:p-6">
            <TextField
              label="Event title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              disabled={readOnly}
              placeholder="e.g. Merri Creek 10K Community Run"
              maxLength={EVENT_LIMITS.titleMax}
              error={fieldErrors.title}
            />

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <label htmlFor={categorySelectId} className="text-sm font-medium text-ink">
                  Category
                </label>
                <Select
                  id={categorySelectId}
                  value={categoryId}
                  disabled={readOnly}
                  invalid={!!fieldErrors.categoryId}
                  onChange={setCategoryId}
                  options={categories.map((cat) => ({ value: cat.id, label: cat.name }))}
                />
                {fieldErrors.categoryId && <p className="text-[13px] text-danger">{fieldErrors.categoryId}</p>}
              </div>

              <TextField
                label="Organiser / host contact name"
                optional
                value={organizerName}
                onChange={(e) => setOrganizerName(e.target.value)}
                disabled={readOnly}
                maxLength={EVENT_LIMITS.organizerMax}
                error={fieldErrors.organizerName}
              />
            </div>

            <TextArea
              label="Description"
              optional
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              disabled={readOnly}
              placeholder="Describe what happens, what to bring and who it’s for."
              maxLength={EVENT_LIMITS.descriptionMax}
              error={fieldErrors.description}
            />

            <ImagePicker
              label="Cover photo"
              shape="cover"
              value={coverUrl}
              disabled={readOnly}
              onChange={readOnly ? () => {} : setCoverUrl}
              hint="Wide banner works best. PNG or JPG, up to 5 MB."
            >
              <div className="aspect-[16/10] w-full max-w-sm overflow-hidden rounded-2xl border border-line bg-[var(--host-soft)]">
                {coverUrl ? (
                  <img src={coverUrl} alt="" className="size-full object-cover" />
                ) : (
                  <div className="grid size-full place-items-center text-xs font-medium text-ink-3">No cover photo selected</div>
                )}
              </div>
            </ImagePicker>
            {fieldErrors.coverUrl && <p className="text-[13px] text-danger">{fieldErrors.coverUrl}</p>}
          </div>
        </Card>

        <Card>
          <CardHeader title="Date, time & location" description="Times use the chosen IANA time zone cleanly across DST." />
          <div className="flex flex-col gap-5 p-5 sm:p-6">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <label htmlFor={timezoneSelectId} className="text-sm font-medium text-ink">
                  Time zone
                </label>
                <Select
                  id={timezoneSelectId}
                  value={timezone}
                  disabled={readOnly}
                  invalid={!!fieldErrors.timezone}
                  onChange={setTimezone}
                  options={[
                    ...COMMON_TIMEZONES.map((tz) => ({ value: tz.value, label: tz.label })),
                    ...(!COMMON_TIMEZONES.some((t) => t.value === timezone) ? [{ value: timezone, label: timezone }] : []),
                  ]}
                />
                {fieldErrors.timezone && <p className="text-[13px] text-danger">{fieldErrors.timezone}</p>}
              </div>

              <TextField
                label="Overall capacity"
                optional
                type="number"
                min={1}
                step={1}
                value={overallCapacityStr}
                disabled={readOnly}
                onChange={(e) => setOverallCapacityStr(e.target.value)}
                placeholder="Leave blank for unlimited"
                hint="Caps total venue allocations; individual ticket tiers cannot exceed this limit."
                error={fieldErrors.overallCapacity}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-4">
              <TextField
                label="Start date"
                type="date"
                value={startDate}
                disabled={readOnly}
                onChange={(e) => setStartDate(e.target.value)}
                error={fieldErrors.startsAt}
              />
              <TextField
                label="Start time"
                type="time"
                value={startTime}
                disabled={readOnly}
                onChange={(e) => setStartTime(e.target.value)}
              />
              <TextField
                label="End date"
                type="date"
                value={endDate}
                disabled={readOnly}
                onChange={(e) => setEndDate(e.target.value)}
                error={fieldErrors.endsAt}
              />
              <TextField
                label="End time"
                type="time"
                value={endTime}
                disabled={readOnly}
                onChange={(e) => setEndTime(e.target.value)}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label="Venue name"
                value={venueName}
                disabled={readOnly}
                onChange={(e) => setVenueName(e.target.value)}
                placeholder="e.g. Fitzroy Town Hall"
                maxLength={EVENT_LIMITS.venueMax}
                error={fieldErrors.venueName}
              />
              <TextField
                label="Street address"
                optional
                value={streetAddress}
                disabled={readOnly}
                onChange={(e) => setStreetAddress(e.target.value)}
                placeholder="e.g. 201 Napier St"
                maxLength={EVENT_LIMITS.addressMax}
                error={fieldErrors.streetAddress}
              />
              <TextField
                label="City"
                value={city}
                disabled={readOnly}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Melbourne"
                maxLength={EVENT_LIMITS.placeMax}
                error={fieldErrors.city}
              />
              <TextField
                label="Suburb"
                optional
                value={suburb}
                disabled={readOnly}
                onChange={(e) => setSuburb(e.target.value)}
                placeholder="Fitzroy"
                maxLength={EVENT_LIMITS.placeMax}
                error={fieldErrors.suburb}
              />
            </div>
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Accepted payment methods"
            description="Choose how participants can pay for paid tickets on this event. Confirmed AUD Event fees: $0 free, $0.15 up to $5.00, $0.50 above $5.00 per ticket."
          />
          <div className="flex flex-col gap-3 p-5 sm:p-6">
            <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-ink">
              <input
                type="checkbox"
                checked={acceptsStripe}
                disabled={readOnly}
                onChange={(e) => setAcceptsStripe(e.target.checked)}
                className="size-4 accent-ink"
              />
              Accept Card payments via Stripe Standard Connect (test mode)
            </label>
            <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-ink">
              <input
                type="checkbox"
                checked={acceptsManualPayment}
                disabled={readOnly}
                onChange={(e) => setAcceptsManualPayment(e.target.checked)}
                className="size-4 accent-ink"
              />
              Accept Cash / PayID manual confirmation (configured in Payments)
            </label>
            <p className="text-xs text-ink-3">
              Stripe processing fees are charged directly to your connected account. Joinio never deducts platform fees from Cash or PayID payments.
            </p>
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Optional attendance tracking"
            description="Choose whether authorised team members can mark attended, no-show, or excused on confirmed event bookings. Unrecorded never implies no-show."
          />
          <div className="p-5 sm:p-6">
            <Select
              value={attendanceTrackingMode}
              disabled={readOnly}
              onChange={(v) => setAttendanceTrackingMode(v as 'optional' | 'disabled')}
              options={[
                { value: 'optional', label: 'Optional tracking enabled' },
                { value: 'disabled', label: 'Disabled (attendance not tracked)' },
              ]}
            />
          </div>
        </Card>

        {!readOnly && (
          <div className="flex flex-wrap items-center justify-end gap-3">
            <Button type="submit" loading={save.isPending}>
              {existing ? 'Save event changes' : 'Save draft & configure tickets'}
            </Button>
          </div>
        )}
      </form>

      {existing ? (
        <Card>
          <CardHeader
            title="Ticket types"
            description="Create free ($0) or paid ticket tiers in AUD (e.g. 25.50). Stored securely in integer cents; at least one active ticket type is required to publish."
            action={
              canManageTickets &&
              existing.status !== 'cancelled' &&
              existing.status !== 'completed' && (
                <Button variant="secondary" size="sm" onClick={() => setTicketDialog({ open: true, editing: null })}>
                  <Plus className="size-4" aria-hidden="true" />
                  Add ticket type
                </Button>
              )
            }
          />
          <div className="p-5 sm:p-6">
            {fieldErrors.tickets && <FormError message={fieldErrors.tickets} />}
            {existing.ticketTypes.length === 0 ? (
              <div className="mt-2 rounded-2xl border border-dashed border-line-strong px-5 py-8 text-center">
                <Ticket className="mx-auto size-5 text-ink-3" aria-hidden="true" />
                <p className="mt-2 text-sm font-medium text-ink">No ticket types configured yet</p>
                <p className="mt-1 text-xs text-ink-3">Add a free or paid ticket tier before publishing this event.</p>
              </div>
            ) : (
              <ul className="mt-2 divide-y divide-line overflow-hidden rounded-2xl border border-line">
                {existing.ticketTypes.map((tier) => (
                  <li key={tier.id} className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-medium text-ink">{tier.name}</p>
                        <Badge tone={tier.isActive ? 'success' : 'neutral'}>{tier.isActive ? 'Active' : 'Paused'}</Badge>
                        <Badge tone="ink">{formatMoneyCents(tier.priceCents, tier.currency ?? 'AUD')}</Badge>
                        {tier.earlyBirdPriceCents !== null && (
                          <Badge tone="info">
                            Early Bird {formatMoneyCents(tier.earlyBirdPriceCents, tier.currency ?? 'AUD')}
                          </Badge>
                        )}
                      </div>
                      {tier.description && <p className="mt-0.5 text-sm text-ink-2">{tier.description}</p>}
                      <p className="mt-1 text-xs text-ink-3">
                        {tier.capacity === null ? 'Unlimited capacity' : `Capacity: ${tier.capacity}`}
                        {' · '}Order qty: {tier.minPerOrder}–{tier.maxPerOrder ?? 'no max'}
                      </p>
                    </div>
                    {canManageTickets && existing.status !== 'cancelled' && existing.status !== 'completed' && (
                      <div className="flex items-center gap-1.5">
                        <Button variant="ghost" size="sm" onClick={() => setTicketDialog({ open: true, editing: tier })}>
                          <Pencil className="size-3.5" aria-hidden="true" />
                          Edit
                        </Button>
                        {existing.status === 'draft' && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => deleteTicket.mutate(tier.id)}
                            disabled={deleteTicket.isPending}
                          >
                            <Trash2 className="size-3.5 text-danger" aria-hidden="true" />
                            Remove
                          </Button>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
      ) : (
        <Card className="px-5 py-4">
          <p className="text-sm text-ink-2">
            Save this draft first to configure ticket types, capacities and publish your event.
          </p>
        </Card>
      )}

      {existing && ticketDialog.open && (
        <TicketDialog
          open={ticketDialog.open}
          onClose={() => setTicketDialog({ open: false, editing: null })}
          hostId={host.id}
          event={existing}
          editing={ticketDialog.editing}
        />
      )}

      <Dialog
        open={cancelOpen}
        onClose={() => {
          setCancelOpen(false);
          setCancelError(null);
        }}
        title="Cancel this event?"
        description="The event stays visible in your host records and audit log as cancelled, and is removed from your public schedule."
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => {
                setCancelOpen(false);
                setCancelError(null);
              }}
            >
              Keep event
            </Button>
            <Button variant="danger" onClick={() => cancelEv.mutate()} loading={cancelEv.isPending}>
              Confirm cancellation
            </Button>
          </>
        }
      >
        <TextField
          label="Cancellation reason"
          required
          value={cancelReason}
          onChange={(e) => {
            setCancelReason(e.target.value);
            if (cancelError) setCancelError(null);
          }}
          placeholder="e.g. Severe weather or venue unavailability"
          error={cancelError}
        />
      </Dialog>
    </div>
  );
}

export default function EventEditor() {
  const ws = useWorkspace();
  const { eventId } = useParams();
  const isNew = !eventId;
  const categoriesQuery = useCategories('event');
  const eventQuery = useHostEvent(ws.host.id, isNew ? undefined : eventId);

  const canView = ws.permissions.includes('workspace.view');
  const canManageEvents = ws.permissions.includes('events.manage');
  const canManageTickets = ws.permissions.includes('tickets.manage');
  const canCancel = canManageEvents || ws.permissions.includes('schedule.manage');

  if (!canView || (isNew && !canManageEvents)) {
    return <NoPermissionPanel what={isNew ? 'create events' : 'view this event'} />;
  }

  if (categoriesQuery.isPending || (!isNew && eventQuery.isPending)) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-44" />
        <Skeleton className="h-80 w-full !rounded-card" />
      </div>
    );
  }

  if (categoriesQuery.isError) return <ErrorState error={categoriesQuery.error} onRetry={() => categoriesQuery.refetch()} />;
  if (!isNew && eventQuery.isError) return <ErrorState error={eventQuery.error} onRetry={() => eventQuery.refetch()} />;

  return (
    <EventEditorBody
      key={isNew ? 'new' : eventQuery.data!.id}
      host={ws.host}
      categories={categoriesQuery.data}
      existing={isNew ? null : eventQuery.data!}
      canManageEvents={canManageEvents}
      canManageTickets={canManageTickets}
      canCancel={canCancel}
    />
  );
}

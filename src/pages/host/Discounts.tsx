import { useMutation } from '@tanstack/react-query';
import { Pause, Pencil, Play, Plus, Tag } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { ErrorState, NoPermissionPanel } from '../../components/StateViews';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardHeader } from '../../components/ui/Card';
import { Dialog } from '../../components/ui/Dialog';
import { FormError, inputClasses, TextField } from '../../components/ui/Field';
import { Skeleton } from '../../components/ui/Spinner';
import { useToast } from '../../components/ui/Toast';
import {
  api,
  ApiError,
  errorMessage,
  type DiscountCode,
  type DiscountType,
  type EventView,
} from '../../lib/backend';
import { cx } from '../../lib/cx';
import { useHostDiscountCodes, useHostEvents, useRefreshAll, useWorkspace } from '../../lib/queries';
import { formatMoneyCents } from '../../lib/timezone';

function toLocalDateTimeInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function DiscountDialog({
  open,
  onClose,
  hostId,
  events,
  editing,
}: {
  open: boolean;
  onClose: () => void;
  hostId: string;
  events: EventView[];
  editing: DiscountCode | null;
}) {
  const toast = useToast();
  const refreshAll = useRefreshAll();

  const [code, setCode] = useState(editing?.code ?? '');
  const [discountType, setDiscountType] = useState<DiscountType>(editing?.discountType ?? 'percent');
  const [percentStr, setPercentStr] = useState(editing?.percentBps ? String(editing.percentBps / 100) : '10');
  const [amountStr, setAmountStr] = useState(editing?.amountOffCents ? (editing.amountOffCents / 100).toFixed(2) : '5.00');
  const [scopeType, setScopeType] = useState<'all_eligible' | 'events_only' | 'specific_event'>(
    editing?.scopeType === 'specific_event' || editing?.scopeType === 'events_only' ? editing.scopeType : 'events_only',
  );
  const [targetEventId, setTargetEventId] = useState(editing?.targetEventId ?? events[0]?.id ?? '');
  const [maxRedemptions, setMaxRedemptions] = useState(editing?.maxRedemptions != null ? String(editing.maxRedemptions) : '');
  const [maxPerUser, setMaxPerUser] = useState(editing?.maxRedemptionsPerUser != null ? String(editing.maxRedemptionsPerUser) : '');
  const [startsAt, setStartsAt] = useState(toLocalDateTimeInput(editing?.startsAt ?? null));
  const [expiresAt, setExpiresAt] = useState(toLocalDateTimeInput(editing?.expiresAt ?? null));
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const save = useMutation({
    mutationFn: () => {
      const percentBps = discountType === 'percent' ? Math.round(Number(percentStr) * 100) : null;
      const amountOffCents = discountType === 'fixed_amount' ? Math.round(Number(amountStr) * 100) : null;
      return api.upsertHostDiscountCode(hostId, {
        id: editing?.id,
        code,
        discountType,
        percentBps,
        amountOffCents,
        currency: discountType === 'fixed_amount' ? 'AUD' : null,
        scopeType,
        targetEventId: scopeType === 'specific_event' ? targetEventId : null,
        maxRedemptions: maxRedemptions.trim() ? Number(maxRedemptions) : null,
        maxRedemptionsPerUser: maxPerUser.trim() ? Number(maxPerUser) : null,
        startsAt: startsAt ? new Date(startsAt).toISOString() : null,
        expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
        isActive: editing?.isActive ?? true,
      });
    },
    onSuccess: () => {
      toast.success(editing ? 'Discount code updated.' : 'Discount code created.');
      refreshAll();
      onClose();
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        setFieldErrors(err.fieldErrors);
        setError(err.message);
      } else {
        setError(errorMessage(err));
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
      onClose={() => !save.isPending && onClose()}
      title={editing ? 'Edit discount code' : 'Create host-funded discount code'}
      description="Host-funded discounts reduce the booking subtotal for your own events and are validated on the server."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button onClick={onSubmit} loading={save.isPending}>
            {editing ? 'Save changes' : 'Create code'}
          </Button>
        </>
      }
    >
      <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        <FormError message={error} />
        <TextField
          label="Code"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          placeholder="CLAY15"
          hint="Uppercase letters, numbers, dashes or underscores (2 to 32 chars)."
          error={fieldErrors.code}
        />

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="disc-type" className="text-sm font-medium text-ink">
              Discount type
            </label>
            <select
              id="disc-type"
              value={discountType}
              onChange={(e) => setDiscountType(e.target.value as DiscountType)}
              className={cx(inputClasses, 'h-11')}
            >
              <option value="percent">Percentage (%)</option>
              <option value="fixed_amount">Fixed amount (AUD)</option>
            </select>
          </div>
          {discountType === 'percent' ? (
            <TextField
              label="Percent off"
              inputMode="decimal"
              value={percentStr}
              onChange={(e) => setPercentStr(e.target.value)}
              placeholder="10"
              error={fieldErrors.percentBps}
            />
          ) : (
            <TextField
              label="Amount off (AUD)"
              prefix="$"
              inputMode="decimal"
              value={amountStr}
              onChange={(e) => setAmountStr(e.target.value)}
              placeholder="5.00"
              error={fieldErrors.amountOffCents}
            />
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="disc-scope" className="text-sm font-medium text-ink">
              Applies to
            </label>
            <select
              id="disc-scope"
              value={scopeType}
              onChange={(e) => setScopeType(e.target.value as 'all_eligible' | 'events_only' | 'specific_event')}
              className={cx(inputClasses, 'h-11')}
            >
              <option value="events_only">All your events</option>
              <option value="all_eligible">All eligible activities</option>
              <option value="specific_event">A specific event</option>
            </select>
          </div>
          {scopeType === 'specific_event' && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="disc-event" className="text-sm font-medium text-ink">
                Event
              </label>
              <select
                id="disc-event"
                value={targetEventId}
                onChange={(e) => setTargetEventId(e.target.value)}
                className={cx(inputClasses, 'h-11')}
              >
                {events.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.title}
                  </option>
                ))}
              </select>
              {fieldErrors.targetEventId && <p className="text-xs text-danger">{fieldErrors.targetEventId}</p>}
            </div>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <TextField
            label="Max total uses"
            optional
            type="number"
            min={1}
            value={maxRedemptions}
            onChange={(e) => setMaxRedemptions(e.target.value)}
            placeholder="Unlimited"
            error={fieldErrors.maxRedemptions}
          />
          <TextField
            label="Max uses per user"
            optional
            type="number"
            min={1}
            value={maxPerUser}
            onChange={(e) => setMaxPerUser(e.target.value)}
            placeholder="Unlimited"
            error={fieldErrors.maxRedemptionsPerUser}
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <TextField
            label="Valid from"
            optional
            type="datetime-local"
            value={startsAt}
            onChange={(e) => setStartsAt(e.target.value)}
            error={fieldErrors.startsAt}
          />
          <TextField
            label="Expires at"
            optional
            type="datetime-local"
            value={expiresAt}
            onChange={(e) => setExpiresAt(e.target.value)}
            error={fieldErrors.expiresAt}
          />
        </div>
      </form>
    </Dialog>
  );
}

export default function Discounts() {
  const ws = useWorkspace();
  const toast = useToast();
  const refreshAll = useRefreshAll();
  const canManage = ws.permissions.includes('discounts.manage');
  const hostId = ws.host.id;

  const codesQuery = useHostDiscountCodes(hostId, canManage);
  const eventsQuery = useHostEvents(hostId);
  const [dialog, setDialog] = useState<{ open: boolean; editing: DiscountCode | null }>({ open: false, editing: null });

  const toggleActive = useMutation({
    mutationFn: ({ id, next }: { id: string; next: boolean }) => api.setDiscountCodeActive(hostId, id, next),
    onSuccess: (updated) => {
      toast.success(updated.isActive ? `${updated.code} resumed.` : `${updated.code} paused.`);
      refreshAll();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  if (!canManage) {
    return <NoPermissionPanel what="manage discount codes" />;
  }

  if (codesQuery.isPending || eventsQuery.isPending) {
    return <Skeleton className="h-64 !rounded-card" />;
  }
  if (codesQuery.isError) return <ErrorState error={codesQuery.error} onRetry={refreshAll} />;
  if (eventsQuery.isError) return <ErrorState error={eventsQuery.error} onRetry={refreshAll} />;

  const codes = codesQuery.data;
  const events = eventsQuery.data;
  const eventTitles = new Map(events.map((e) => [e.id, e.title]));

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader
          title="Host-funded discount codes"
          description="Promo codes scoped strictly to your host. Platform-funded codes (such as JOINIO5) are managed separately by Joinio operators."
          action={
            <Button size="sm" onClick={() => setDialog({ open: true, editing: null })}>
              <Plus className="size-4" aria-hidden="true" />
              New discount code
            </Button>
          }
        />
        <div className="p-5 sm:p-6">
          {codes.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line-strong px-5 py-10 text-center">
              <Tag className="mx-auto size-5 text-ink-3" aria-hidden="true" />
              <p className="mt-2 text-sm font-medium text-ink">No discount codes yet</p>
              <p className="mt-1 text-xs text-ink-3">Create a percentage or fixed AUD discount for your events.</p>
            </div>
          ) : (
            <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line">
              {codes.map((c) => {
                const valueLabel =
                  c.discountType === 'percent' && c.percentBps !== null
                    ? `${(c.percentBps / 100).toFixed(c.percentBps % 100 === 0 ? 0 : 2)}% off`
                    : formatMoneyCents(c.amountOffCents ?? 0, c.currency ?? 'AUD') + ' off';
                const scopeLabel =
                  c.scopeType === 'specific_event'
                    ? eventTitles.get(c.targetEventId ?? '') ?? 'Specific event'
                    : c.scopeType === 'events_only'
                      ? 'All your events'
                      : 'All eligible activities';

                return (
                  <li key={c.id} className="flex flex-wrap items-center justify-between gap-4 px-4 py-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-bold text-ink">{c.code}</span>
                        <Badge tone="ink">{valueLabel}</Badge>
                        <Badge tone={c.isActive ? 'success' : 'neutral'}>{c.isActive ? 'Active' : 'Paused'}</Badge>
                      </div>
                      <p className="mt-1 text-xs text-ink-2">
                        {scopeLabel} · Used {c.redemptionsCount}
                        {c.maxRedemptions !== null ? ` / ${c.maxRedemptions}` : ''}
                        {c.expiresAt ? ` · Expires ${new Date(c.expiresAt).toLocaleDateString()}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button variant="ghost" size="sm" onClick={() => setDialog({ open: true, editing: c })}>
                        <Pencil className="size-3.5" aria-hidden="true" />
                        Edit
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        loading={toggleActive.isPending}
                        onClick={() => toggleActive.mutate({ id: c.id, next: !c.isActive })}
                      >
                        {c.isActive ? <Pause className="size-3.5" aria-hidden="true" /> : <Play className="size-3.5" aria-hidden="true" />}
                        {c.isActive ? 'Pause' : 'Resume'}
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </Card>

      {dialog.open && (
        <DiscountDialog
          open={dialog.open}
          onClose={() => setDialog({ open: false, editing: null })}
          hostId={hostId}
          events={events}
          editing={dialog.editing}
        />
      )}
    </div>
  );
}

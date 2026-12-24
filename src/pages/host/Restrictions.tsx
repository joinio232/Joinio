import { useMutation } from '@tanstack/react-query';
import { Lock, Plus, ShieldAlert, ShieldCheck, ShieldOff } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { ErrorState, NoPermissionPanel } from '../../components/StateViews';
import { Badge, RestrictionStatusBadge } from '../../components/ui/Badge';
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
  type HostParticipantRestrictionView,
  type NoShowPenaltyType,
  type PolicyAppliesTo,
  type RestrictionType,
} from '../../lib/backend';
import { RESTRICTION_TYPE_LABELS } from '../../lib/labels';
import {
  useHostKnownParticipants,
  useHostNoShowPolicies,
  useHostRestrictions,
  useRefreshAll,
  useWorkspace,
} from '../../lib/queries';
import { formatDayInZone, formatTimeInZone } from '../../lib/timezone';

export default function Restrictions() {
  const { host, permissions } = useWorkspace();
  const toast = useToast();
  const refreshAll = useRefreshAll();

  const canManageRestrictions = permissions.includes('restrictions.manage');
  const canViewRestrictions = canManageRestrictions || permissions.includes('bookings.view');
  const canManagePolicies = permissions.includes('policies.manage');

  const restrictionsQuery = useHostRestrictions(host.id, canViewRestrictions);
  const participantsQuery = useHostKnownParticipants(host.id, canManageRestrictions);
  const policiesQuery = useHostNoShowPolicies(host.id, canManagePolicies);

  const [createOpen, setCreateOpen] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState('');
  const [restrictionType, setRestrictionType] = useState<RestrictionType>('booking_blocked');
  const [endsAtInput, setEndsAtInput] = useState('');
  const [internalNote, setInternalNote] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [createFieldErrors, setCreateFieldErrors] = useState<Record<string, string>>({});

  const [liftTarget, setLiftTarget] = useState<HostParticipantRestrictionView | null>(null);
  const [liftReason, setLiftReason] = useState('');
  const [liftError, setLiftError] = useState<string | null>(null);

  const [policyAppliesTo, setPolicyAppliesTo] = useState<PolicyAppliesTo>('both');
  const [policyPenalty, setPolicyPenalty] = useState<NoShowPenaltyType>('warning');
  const [policyNotes, setPolicyNotes] = useState('');
  const [policyError, setPolicyError] = useState<string | null>(null);

  const createRestriction = useMutation({
    mutationFn: () => {
      const parsedEndsAt = endsAtInput.trim() ? new Date(endsAtInput.trim()).toISOString() : null;
      return api.createHostRestriction(host.id, {
        userId: selectedUserId,
        restrictionType,
        sourceReason: 'manual_host_action',
        endsAt: parsedEndsAt,
        internalNote,
      });
    },
    onSuccess: (created) => {
      toast.success(`Manual restriction saved for ${created.participantName}.`);
      setCreateOpen(false);
      setSelectedUserId('');
      setRestrictionType('booking_blocked');
      setEndsAtInput('');
      setInternalNote('');
      setCreateError(null);
      setCreateFieldErrors({});
      refreshAll();
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        setCreateFieldErrors(err.fieldErrors);
        setCreateError(err.message);
      } else {
        setCreateError(errorMessage(err));
      }
    },
  });

  const liftRestriction = useMutation({
    mutationFn: () => api.liftHostRestriction(host.id, liftTarget!.id, liftReason),
    onSuccess: (lifted) => {
      toast.info(`Restriction lifted for ${lifted.participantName}.`);
      setLiftTarget(null);
      setLiftReason('');
      setLiftError(null);
      refreshAll();
    },
    onError: (err) => setLiftError(errorMessage(err)),
  });

  const saveDraftPolicy = useMutation({
    mutationFn: () =>
      api.createDraftNoShowPolicy(host.id, {
        appliesTo: policyAppliesTo,
        penaltyType: policyPenalty,
        notes: policyNotes,
      }),
    onSuccess: () => {
      toast.success('Dormant policy draft saved (inactive pending Product Owner approval).');
      setPolicyNotes('');
      setPolicyError(null);
      refreshAll();
    },
    onError: (err) => setPolicyError(errorMessage(err)),
  });

  if (!canViewRestrictions && !canManagePolicies) {
    return <NoPermissionPanel what="manage participant restrictions or policies" />;
  }

  const knownParticipants = participantsQuery.data ?? [];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-ink">Participant restrictions</h2>
          <p className="mt-1 text-sm text-ink-2">
            Manually manage host-scoped participant restrictions. Internal notes stay private to authorised host team
            members; participants only see Joinio’s approved generic message.
          </p>
        </div>
        {canManageRestrictions && (
          <Button
            onClick={() => {
              setSelectedUserId(knownParticipants[0]?.userId ?? '');
              setCreateError(null);
              setCreateFieldErrors({});
              setCreateOpen(true);
            }}
            disabled={knownParticipants.length === 0}
          >
            <Plus className="size-4" aria-hidden="true" />
            Add manual restriction
          </Button>
        )}
      </div>

      {canViewRestrictions && (
        <Card>
          <CardHeader
            title="Manual restrictions"
            description="Scoped strictly to this host. Automated no-show or late-cancellation penalties remain disabled."
          />

          {restrictionsQuery.isPending ? (
            <div className="p-6">
              <Skeleton className="h-24" />
            </div>
          ) : restrictionsQuery.isError ? (
            <div className="p-6">
              <ErrorState error={restrictionsQuery.error} onRetry={() => restrictionsQuery.refetch()} />
            </div>
          ) : (restrictionsQuery.data ?? []).length === 0 ? (
            <div className="px-6 py-12 text-center">
              <ShieldCheck className="mx-auto size-8 text-ink-3" aria-hidden="true" />
              <p className="mt-3 text-base font-semibold text-ink">No participant restrictions for this host</p>
              <p className="mt-1 text-sm text-ink-3">
                {knownParticipants.length === 0
                  ? 'Participants appear for selection once they have booked or hold a pass with your host.'
                  : 'Create a manual restriction only when needed for booking or offline payment controls.'}
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-line">
              {(restrictionsQuery.data ?? []).map((r) => (
                <li key={r.id} className="flex flex-col gap-2.5 px-5 py-4 sm:px-6">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold text-ink">{r.participantName}</p>
                        <RestrictionStatusBadge status={r.status} />
                        <Badge tone="neutral">{RESTRICTION_TYPE_LABELS[r.restrictionType].label}</Badge>
                        {r.isCurrentlyEnforced && <Badge tone="warn">Currently enforced</Badge>}
                      </div>
                      <p className="mt-0.5 text-xs text-ink-3">
                        {r.participantEmail ? `${r.participantEmail} · ` : ''}
                        Starts {formatDayInZone(r.startsAt, host.timezone)} {formatTimeInZone(r.startsAt, host.timezone)}
                        {r.endsAt
                          ? ` · Ends ${formatDayInZone(r.endsAt, host.timezone)} ${formatTimeInZone(r.endsAt, host.timezone)}`
                          : ' · No expiry date'}
                        {' · '}Added by {r.createdByName}
                      </p>
                    </div>
                    {canManageRestrictions && r.status === 'active' && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setLiftTarget(r);
                          setLiftReason('');
                          setLiftError(null);
                        }}
                      >
                        <ShieldOff className="size-3.5" aria-hidden="true" />
                        Lift restriction
                      </Button>
                    )}
                  </div>

                  {r.internalNote !== null ? (
                    <div className="rounded-xl bg-paper px-3.5 py-2.5 text-xs text-ink-2">
                      <span className="font-semibold text-ink">Host-only internal note:</span> {r.internalNote}
                    </div>
                  ) : (
                    <p className="text-xs text-ink-3">Internal note hidden (requires restrictions.manage permission).</p>
                  )}

                  {r.liftedAt && (
                    <p className="text-xs text-ink-3">
                      Lifted by {r.liftedByName ?? 'Host'} on {formatDayInZone(r.liftedAt, host.timezone)}
                      {r.liftReason ? ` — "${r.liftReason}"` : ''}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {canManagePolicies && (
        <Card>
          <CardHeader
            title="Automated no-show policies (Draft · PO approval required)"
            description="Policy drafts may be prepared here, but automated enforcement stays fail-closed until Product Owner sign-off."
          />
          <div className="flex flex-col gap-5 p-5 sm:p-6">
            <div className="flex items-start gap-2.5 rounded-xl border border-line bg-paper px-4 py-3 text-xs text-ink-2">
              <Lock className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden="true" />
              <span>
                <strong>Dormant only:</strong> Recording missed attendance never automatically penalises participants or
                creates restrictions. Saved policies remain inactive <code>draft</code> records (<code>isActive = false</code>).
              </span>
            </div>

            <form
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                setPolicyError(null);
                saveDraftPolicy.mutate();
              }}
              className="grid gap-4 sm:grid-cols-3"
            >
              {policyError && (
                <div className="sm:col-span-3">
                  <FormError message={policyError} />
                </div>
              )}
              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-medium text-ink">Scope (draft)</label>
                <Select
                  value={policyAppliesTo}
                  onChange={(v) => setPolicyAppliesTo(v as PolicyAppliesTo)}
                  options={[
                    { value: 'both', label: 'Events & Classes' },
                    { value: 'classes', label: 'Classes only' },
                    { value: 'events', label: 'Events only' },
                  ]}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-medium text-ink">Proposed penalty (inactive)</label>
                <Select
                  value={policyPenalty}
                  onChange={(v) => setPolicyPenalty(v as NoShowPenaltyType)}
                  options={[
                    { value: 'warning', label: 'Warning only (draft)' },
                    { value: 'credit_forfeit', label: 'Forfeit class credit (locked)' },
                    { value: 'temporary_booking_restriction', label: 'Temporary booking restriction (locked)' },
                    { value: 'require_prepayment', label: 'Require prepayment (locked)' },
                  ]}
                />
              </div>
              <TextField
                label="Draft notes"
                optional
                value={policyNotes}
                onChange={(e) => setPolicyNotes(e.target.value)}
                placeholder="Notes for future PO review"
              />
              <div className="sm:col-span-3 flex justify-end">
                <Button type="submit" variant="secondary" loading={saveDraftPolicy.isPending}>
                  Save inactive draft
                </Button>
              </div>
            </form>

            {(policiesQuery.data ?? []).length > 0 && (
              <ul className="divide-y divide-line rounded-xl border border-line">
                {(policiesQuery.data ?? []).map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs sm:text-sm">
                    <div>
                      <span className="font-medium text-ink">{p.appliesTo}</span> · {p.penaltyType}
                      {p.notes ? <span className="ml-2 text-ink-3">— {p.notes}</span> : null}
                    </div>
                    <Badge tone="neutral">Draft (inactive)</Badge>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
      )}

      <Dialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Add manual participant restriction"
        description="Participants never see your internal notes; they only receive Joinio’s approved generic restriction notice if they attempt a blocked action."
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)} disabled={createRestriction.isPending}>
              Cancel
            </Button>
            <Button type="submit" form="create-restriction-form" loading={createRestriction.isPending}>
              Save restriction
            </Button>
          </>
        }
      >
        <form
          id="create-restriction-form"
          onSubmit={(e) => {
            e.preventDefault();
            setCreateError(null);
            createRestriction.mutate();
          }}
          className="flex flex-col gap-4"
        >
          <FormError message={createError} />
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium text-ink">Known participant</label>
            <Select
              value={selectedUserId}
              onChange={setSelectedUserId}
              options={knownParticipants.map((p) => ({
                value: p.userId,
                label: `${p.fullName}${p.email ? ` (${p.email})` : ''} · ${p.totalBookingsCount} booking(s)`,
              }))}
            />
            {createFieldErrors.userId && <p className="text-xs text-danger">{createFieldErrors.userId}</p>}
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium text-ink">Restriction type</label>
            <Select
              value={restrictionType}
              onChange={(v) => setRestrictionType(v as RestrictionType)}
              options={(Object.keys(RESTRICTION_TYPE_LABELS) as RestrictionType[]).map((key) => ({
                value: key,
                label: RESTRICTION_TYPE_LABELS[key].label,
              }))}
            />
            <p className="text-xs text-ink-3">{RESTRICTION_TYPE_LABELS[restrictionType].description}</p>
          </div>

          <TextField
            label="Expiry date & time"
            optional
            type="datetime-local"
            value={endsAtInput}
            onChange={(e) => setEndsAtInput(e.target.value)}
            error={createFieldErrors.endsAt}
            hint="Leave empty for an open-ended manual restriction until lifted."
          />

          <TextArea
            label="Host-only internal note"
            value={internalNote}
            onChange={(e) => setInternalNote(e.target.value)}
            error={createFieldErrors.internalNote}
            placeholder="Reason visible strictly to authorised members of this host."
            maxLength={500}
            className="[&_textarea]:min-h-24"
          />

          <div className="flex gap-2 rounded-xl bg-paper px-3.5 py-2.5 text-xs text-ink-2">
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden="true" />
            <span>
              Participant-facing response when blocked: “
              {restrictionType === 'booking_blocked'
                ? 'Booking with this host is currently restricted.'
                : 'This payment method is currently unavailable for your account with this host.'}
              ”
            </span>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={!!liftTarget}
        onClose={() => setLiftTarget(null)}
        title={liftTarget ? `Lift restriction for ${liftTarget.participantName}?` : 'Lift restriction'}
        description="Lifting takes effect immediately and writes an immutable entry to the host audit log."
        footer={
          <>
            <Button variant="ghost" onClick={() => setLiftTarget(null)} disabled={liftRestriction.isPending}>
              Cancel
            </Button>
            <Button onClick={() => liftRestriction.mutate()} loading={liftRestriction.isPending}>
              Confirm lift
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <FormError message={liftError} />
          <TextField
            label="Internal lift reason"
            optional
            value={liftReason}
            onChange={(e) => setLiftReason(e.target.value)}
            placeholder="e.g. Resolved directly with participant"
            maxLength={500}
          />
        </div>
      </Dialog>
    </div>
  );
}

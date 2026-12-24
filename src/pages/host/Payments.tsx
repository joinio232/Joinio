import { useMutation } from '@tanstack/react-query';
import { Banknote, CheckCircle2, CreditCard, RefreshCw, ShieldAlert, Unplug } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { ErrorState, NoPermissionPanel } from '../../components/StateViews';
import {
  Badge,
  BookingStatusBadge,
  DemoBadge,
  OfflineFeeStatusBadge,
  PaymentRecordStatusBadge,
  RefundStatusBadge,
} from '../../components/ui/Badge';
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
  type HostPaymentAccountView,
  type HostPaymentView,
  type PayIdIdentifierType,
  type RefundReason,
  type RefundView,
} from '../../lib/backend';
import { PAYMENT_METHOD_LABELS, REFUND_REASON_LABELS } from '../../lib/labels';
import { STRIPE_FEE_DISCLOSURE } from '../../lib/pricing';
import {
  useHostFinancialSummary,
  useHostOfflineFees,
  useHostPaymentAccount,
  useHostPayments,
  useHostRefunds,
  useRefreshAll,
  useWorkspace,
} from '../../lib/queries';
import { formatCurrencyCents } from '../../lib/timezone';

function PaymentSettingsSection({ hostId, account }: { hostId: string; account: HostPaymentAccountView }) {
  const toast = useToast();
  const refreshAll = useRefreshAll();
  const [stripeAcctInput, setStripeAcctInput] = useState(account.stripeAccountId ?? '');
  const [stripeError, setStripeError] = useState<string | null>(null);

  const [cashEnabled, setCashEnabled] = useState(account.cashEnabled);
  const [cashInstructions, setCashInstructions] = useState(account.cashInstructions);
  const [payidEnabled, setPayidEnabled] = useState(account.payidEnabled);
  const [payidType, setPayidType] = useState<PayIdIdentifierType>(account.payidIdentifierType ?? 'email');
  const [payidIdentifier, setPayidIdentifier] = useState(account.payidIdentifier);
  const [payidAccountName, setPayidAccountName] = useState(account.payidAccountName);
  const [payidInstructions, setPayidInstructions] = useState(account.payidInstructions);
  const [autoExpire, setAutoExpire] = useState(account.manualPaymentAutoExpireEnabled);
  const [holdMins, setHoldMins] = useState(account.manualPaymentHoldMinutes ? String(account.manualPaymentHoldMinutes) : '1440');
  const [manualError, setManualError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const connectStripe = useMutation({
    mutationFn: () => api.startStripeConnectTestOnboarding(hostId, stripeAcctInput.trim() || undefined),
    onSuccess: (updated) => {
      setStripeAcctInput(updated.stripeAccountId ?? '');
      setStripeError(null);
      toast.success('Stripe Standard Connect test account linked.');
      refreshAll();
    },
    onError: (err) => setStripeError(errorMessage(err)),
  });

  const disconnectStripe = useMutation({
    mutationFn: () => api.disconnectStripeAccount(hostId),
    onSuccess: () => {
      setStripeError(null);
      toast.info('Stripe account disconnected.');
      refreshAll();
    },
    onError: (err) => setStripeError(errorMessage(err)),
  });

  const saveManual = useMutation({
    mutationFn: () =>
      api.updateHostPaymentAccount(hostId, {
        cashEnabled,
        cashInstructions,
        payidEnabled,
        payidIdentifierType: payidEnabled ? payidType : null,
        payidIdentifier,
        payidAccountName,
        payidInstructions,
        manualPaymentAutoExpireEnabled: autoExpire,
        manualPaymentHoldMinutes: autoExpire ? Number(holdMins) : null,
      }),
    onSuccess: () => {
      setManualError(null);
      setFieldErrors({});
      toast.success('Cash and PayID settings saved.');
      refreshAll();
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        setFieldErrors(err.fieldErrors);
        setManualError(err.message);
      } else {
        setManualError(errorMessage(err));
      }
    },
  });

  const onSaveManual = (e: FormEvent) => {
    e.preventDefault();
    saveManual.mutate();
  };

  const stripeConnected = account.stripeOnboardingStatus === 'enabled' && account.chargesEnabled;

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader
          title="Stripe Standard Connect"
          description="Only the single member assigned Stripe payment settings access can view or change this section."
        />
        <div className="flex flex-col gap-4 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-paper/50 p-4">
            <div>
              <p className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-ink-3 uppercase">
                <span>Status (test mode)</span>
                <DemoBadge className="h-5 px-2 text-[10px]" />
              </p>
              <p className="mt-1 font-medium text-ink">
                {stripeConnected
                  ? 'Connected & ready for test checkout'
                  : account.stripeOnboardingStatus === 'disconnected'
                    ? 'Disconnected'
                    : 'Not connected'}
              </p>
              {account.stripeAccountId && (
                <p className="mt-0.5 font-mono text-xs text-ink-3">{account.stripeAccountId}</p>
              )}
            </div>
            <Badge tone={stripeConnected ? 'success' : 'warn'}>
              {stripeConnected ? 'Enabled (test)' : 'Not ready'}
            </Badge>
          </div>

          <p className="rounded-xl bg-info-soft px-3.5 py-2.5 text-xs leading-relaxed text-info">
            Joinio uses <strong>Stripe Standard Connect</strong> only (never Custom Connect). {STRIPE_FEE_DISCLOSURE}
            <br />
            Confirmed AUD Event fees: <strong>$0.00</strong> free, <strong>$0.15</strong> per paid ticket up to $5.00, <strong>$0.50</strong> per paid ticket above $5.00.
          </p>

          <FormError message={stripeError} />

          <TextField
            label="Test connected account ID"
            value={stripeAcctInput}
            onChange={(e) => setStripeAcctInput(e.target.value)}
            placeholder="acct_test_... (auto-generated if blank)"
            hint="Local simulation accepts test account IDs only. Real OAuth onboarding runs via the stripe-connect-oauth Edge Function."
          />

          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => connectStripe.mutate()} loading={connectStripe.isPending}>
              <CreditCard className="size-4" aria-hidden="true" />
              {stripeConnected ? 'Update test account' : 'Connect Stripe (test mode)'}
            </Button>
            {stripeConnected && (
              <Button variant="ghost" className="text-danger hover:bg-danger-soft" onClick={() => disconnectStripe.mutate()} loading={disconnectStripe.isPending}>
                <Unplug className="size-4" aria-hidden="true" />
                Disconnect
              </Button>
            )}
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Cash & PayID instructions"
          description="Shown only to participants with an awaiting manual-confirmation booking. Joinio never deducts fees from offline payments."
        />
        <form onSubmit={onSaveManual} className="flex flex-col gap-4 p-5 sm:p-6" noValidate>
          <FormError message={manualError} />

          <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-ink">
            <input type="checkbox" checked={cashEnabled} onChange={(e) => setCashEnabled(e.target.checked)} className="size-4 accent-ink" />
            Accept Cash payments
          </label>
          {cashEnabled && (
            <TextArea
              label="Cash instructions"
              value={cashInstructions}
              onChange={(e) => setCashInstructions(e.target.value)}
              placeholder="e.g. Pay at the front desk before the event starts and quote your reference."
              className="[&_textarea]:min-h-20"
              error={fieldErrors.cashInstructions}
            />
          )}

          <div className="border-t border-line pt-4">
            <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-ink">
              <input type="checkbox" checked={payidEnabled} onChange={(e) => setPayidEnabled(e.target.checked)} className="size-4 accent-ink" />
              Accept PayID payments
            </label>
            {payidEnabled && (
              <div className="mt-3 flex flex-col gap-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="payid-type" className="text-sm font-medium text-ink">
                      PayID type
                    </label>
                    <Select
                      id="payid-type"
                      value={payidType}
                      onChange={(v) => setPayidType(v as PayIdIdentifierType)}
                      options={[
                        { value: 'email', label: 'Email' },
                        { value: 'phone', label: 'Phone' },
                        { value: 'abn', label: 'ABN' },
                      ]}
                    />
                  </div>
                  <TextField
                    label="PayID identifier"
                    value={payidIdentifier}
                    onChange={(e) => setPayidIdentifier(e.target.value)}
                    placeholder="pay@studio.example"
                    error={fieldErrors.payidIdentifier}
                  />
                </div>
                <TextField
                  label="Account name"
                  value={payidAccountName}
                  onChange={(e) => setPayidAccountName(e.target.value)}
                  placeholder="Studio Name"
                  error={fieldErrors.payidAccountName}
                />
                <TextArea
                  label="PayID instructions"
                  value={payidInstructions}
                  onChange={(e) => setPayidInstructions(e.target.value)}
                  placeholder="Include your Joinio booking reference in the description."
                  className="[&_textarea]:min-h-20"
                  error={fieldErrors.payidInstructions}
                />
              </div>
            )}
          </div>

          <div className="border-t border-line pt-4">
            <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-ink">
              <input type="checkbox" checked={autoExpire} onChange={(e) => setAutoExpire(e.target.checked)} className="size-4 accent-ink" />
              Enable optional hold expiry for unpaid manual bookings
            </label>
            <p className="mt-1 text-xs text-ink-3">
              Off by default because default Cash/PayID hold TTL is pending Product Owner sign-off.
            </p>
            {autoExpire && (
              <div className="mt-3 max-w-xs">
                <TextField
                  label="Hold duration (minutes)"
                  type="number"
                  min={15}
                  max={10080}
                  value={holdMins}
                  onChange={(e) => setHoldMins(e.target.value)}
                  error={fieldErrors.manualPaymentHoldMinutes}
                />
              </div>
            )}
          </div>

          <div className="flex justify-end pt-1">
            <Button type="submit" loading={saveManual.isPending}>
              Save manual payment settings
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}

export default function Payments() {
  const ws = useWorkspace();
  const toast = useToast();
  const refreshAll = useRefreshAll();
  const hostId = ws.host.id;

  const canSettings = ws.permissions.includes('payments.settings');
  const canFinance = ws.permissions.includes('finance.view');
  const canConfirm = ws.permissions.includes('payments.manual_confirm');
  const canRefund = ws.permissions.includes('refunds.manage');
  const canListPayments = canFinance || canConfirm || canRefund;
  const canListRefunds = canFinance || canRefund;

  const accountQuery = useHostPaymentAccount(hostId, canSettings);
  const summaryQuery = useHostFinancialSummary(hostId, canFinance);
  const paymentsQuery = useHostPayments(hostId, canListPayments);
  const refundsQuery = useHostRefunds(hostId, canListRefunds);
  const offlineFeesQuery = useHostOfflineFees(hostId, canFinance);

  const [confirmTarget, setConfirmTarget] = useState<HostPaymentView | null>(null);
  const [confirmNote, setConfirmNote] = useState('');
  const [confirmError, setConfirmError] = useState<string | null>(null);

  const [refundTarget, setRefundTarget] = useState<HostPaymentView | null>(null);
  const [refundAmountDollars, setRefundAmountDollars] = useState('');
  const [refundReason, setRefundReason] = useState<RefundReason>('customer_cancelled');
  const [refundDetail, setRefundDetail] = useState('');
  const [refundError, setRefundError] = useState<string | null>(null);

  const confirmManual = useMutation({
    mutationFn: () => {
      if (!confirmTarget) throw new Error('No payment selected.');
      return api.confirmManualPayment(hostId, confirmTarget.id, confirmNote);
    },
    onSuccess: () => {
      setConfirmTarget(null);
      setConfirmNote('');
      setConfirmError(null);
      toast.success('Manual payment marked as paid. Booking confirmed.');
      refreshAll();
    },
    onError: (err) => setConfirmError(errorMessage(err)),
  });

  const submitRefund = useMutation({
    mutationFn: () => {
      if (!refundTarget) throw new Error('No payment selected.');
      const trimmed = refundAmountDollars.trim();
      if (!/^\d+(?:\.\d{1,2})?$/.test(trimmed)) {
        throw new ApiError('validation', 'Enter a valid refund amount in dollars (e.g. 25.00).');
      }
      const amountCents = Math.round(Number(trimmed) * 100);
      return api.requestRefund(hostId, {
        paymentId: refundTarget.id,
        amountCents,
        reason: refundReason,
        reasonDetail: refundDetail,
      });
    },
    onSuccess: (ref) => {
      setRefundTarget(null);
      setRefundDetail('');
      setRefundError(null);
      refreshAll();
      toast.info(
        ref.status === 'succeeded'
          ? 'Manual refund recorded.'
          : 'Stripe refund requested. Status stays Pending Stripe confirmation until webhook verifies it.',
      );
    },
    onError: (err) => setRefundError(errorMessage(err)),
  });

  const simulateRefundWebhook = useMutation({
    mutationFn: ({ refund, outcome }: { refund: RefundView; outcome: 'succeeded' | 'failed' }) => {
      if (!refund.stripeRefundId) throw new Error('Refund has no Stripe refund ID.');
      return api.simulateTestStripeWebhook({
        id: `evt_test_ref_${crypto.randomUUID().slice(0, 12)}`,
        type: 'refund.updated',
        livemode: false,
        data: {
          object: {
            id: refund.stripeRefundId,
            status: outcome,
            ...(outcome === 'failed' ? { failure_reason: 'simulated_bank_decline' } : {}),
          },
        },
      });
    },
    onSuccess: () => {
      toast.success('Simulated Stripe refund webhook processed.');
      refreshAll();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  if (!canSettings && !canFinance && !canConfirm && !canRefund) {
    return <NoPermissionPanel what="view payments and finance settings" />;
  }

  const anyLoading =
    (canSettings && accountQuery.isPending) ||
    (canFinance && (summaryQuery.isPending || offlineFeesQuery.isPending)) ||
    (canListPayments && paymentsQuery.isPending) ||
    (canListRefunds && refundsQuery.isPending);

  if (anyLoading) {
    return (
      <div className="flex flex-col gap-5">
        <Skeleton className="h-24 !rounded-card" />
        <Skeleton className="h-64 !rounded-card" />
      </div>
    );
  }

  const queryError =
    (canSettings && accountQuery.error) ||
    (canFinance && summaryQuery.error) ||
    (canListPayments && paymentsQuery.error) ||
    (canListRefunds && refundsQuery.error) ||
    (canFinance && offlineFeesQuery.error);

  if (queryError) return <ErrorState error={queryError} onRetry={refreshAll} />;

  const summary = summaryQuery.data;
  const payments = paymentsQuery.data ?? [];
  const refunds = refundsQuery.data ?? [];
  const offlineFees = offlineFeesQuery.data ?? [];

  return (
    <div className="flex flex-col gap-6">
      <div role="note" className="flex items-start gap-3 rounded-2xl border border-warn/30 bg-warn-soft px-4 py-3 text-sm text-warn">
        <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <p>
          <strong>Stripe test mode / local demo layer:</strong> Standard Connect onboarding, Checkout confirmation and refund webhooks run locally in MockBackend. Real money movement requires live Supabase + Stripe test credentials and deployed Edge Functions.
        </p>
      </div>

      {canFinance && summary && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card className="p-5">
            <p className="text-xs font-semibold tracking-wide text-ink-3 uppercase">Stripe captured</p>
            <p className="mt-1 font-display text-2xl font-semibold text-ink tabular-nums">
              {formatCurrencyCents(summary.stripeGrossCapturedCents, summary.currency)}
            </p>
            <p className="mt-1 text-xs text-ink-3">
              Event fees: {formatCurrencyCents(summary.stripePlatformFeeCents, summary.currency)}
            </p>
          </Card>
          <Card className="p-5">
            <p className="text-xs font-semibold tracking-wide text-ink-3 uppercase">Cash / PayID paid</p>
            <p className="mt-1 font-display text-2xl font-semibold text-ink tabular-nums">
              {formatCurrencyCents(summary.manualGrossConfirmedCents, summary.currency)}
            </p>
            <p className="mt-1 text-xs text-ink-3">
              {summary.awaitingManualCount} awaiting ({formatCurrencyCents(summary.awaitingManualCents, summary.currency)})
            </p>
          </Card>
          <Card className="p-5">
            <p className="text-xs font-semibold tracking-wide text-ink-3 uppercase">Offline fees accrued</p>
            <p className="mt-1 font-display text-2xl font-semibold text-ink tabular-nums">
              {formatCurrencyCents(summary.offlineFeesAccruedCents, summary.currency)}
            </p>
            <p className="mt-1 text-xs text-ink-3">Recorded only, never deducted</p>
          </Card>
          <Card className="p-5">
            <p className="text-xs font-semibold tracking-wide text-ink-3 uppercase">Refunds</p>
            <p className="mt-1 font-display text-2xl font-semibold text-ink tabular-nums">
              {formatCurrencyCents(summary.stripeRefundedCents + summary.manualRefundedCents, summary.currency)}
            </p>
            <p className="mt-1 text-xs text-ink-3">{summary.pendingRefundCount} awaiting Stripe confirmation</p>
          </Card>
        </div>
      )}

      {canSettings && accountQuery.data && (
        <PaymentSettingsSection
          key={accountQuery.data.updatedAt}
          hostId={hostId}
          account={accountQuery.data}
        />
      )}

      {canListPayments && (
        <Card>
          <CardHeader
            title="Payments"
            description="Booking status and payment status stay separate. Confirm Cash/PayID payments manually after funds are received."
          />
          <div className="overflow-x-auto p-5 sm:p-6">
            {payments.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-line-strong px-4 py-8 text-center text-sm text-ink-3">
                No payment records yet for this host.
              </p>
            ) : (
              <table className="w-full min-w-[780px] text-left text-sm">
                <thead className="border-b border-line text-xs font-semibold tracking-wide text-ink-3 uppercase">
                  <tr>
                    <th className="pr-3 pb-3">Booking</th>
                    <th className="pr-3 pb-3">Participant</th>
                    <th className="pr-3 pb-3">Method</th>
                    <th className="pr-3 pb-3">Booking status</th>
                    <th className="pr-3 pb-3">Payment status</th>
                    <th className="pr-3 pb-3 text-right">Amount</th>
                    <th className="pr-3 pb-3 text-right">Joinio fee</th>
                    <th className="pb-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {payments.map((p) => (
                    <tr key={p.id}>
                      <td className="py-3 pr-3 align-top">
                        <p className="font-mono text-xs font-semibold text-ink">{p.bookingReference ?? p.id}</p>
                        <p className="text-xs text-ink-2">{p.eventTitle}</p>
                      </td>
                      <td className="py-3 pr-3 align-top">
                        <p className="font-medium text-ink">{p.participantName}</p>
                        {p.participantEmail && <p className="text-xs text-ink-3">{p.participantEmail}</p>}
                      </td>
                      <td className="py-3 pr-3 align-top">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone="outline">{PAYMENT_METHOD_LABELS[p.method]}</Badge>
                          {p.method === 'stripe_card' && <DemoBadge className="h-5 px-2 text-[10px]" />}
                        </div>
                      </td>
                      <td className="py-3 pr-3 align-top">
                        {p.bookingStatus ? <BookingStatusBadge status={p.bookingStatus} /> : '—'}
                      </td>
                      <td className="py-3 pr-3 align-top">
                        <PaymentRecordStatusBadge status={p.status} />
                      </td>
                      <td className="py-3 pr-3 text-right align-top font-semibold tabular-nums">
                        {formatCurrencyCents(p.amountDueCents, p.currency)}
                        {p.refundedCents > 0 && (
                          <p className="text-[11px] font-normal text-danger">
                            Refunded {formatCurrencyCents(p.refundedCents, p.currency)}
                          </p>
                        )}
                      </td>
                      <td className="py-3 pr-3 text-right align-top text-xs text-ink-2 tabular-nums">
                        {formatCurrencyCents(p.platformFeeCents, p.currency)}
                        {p.method !== 'stripe_card' && p.platformFeeCents > 0 && <p className="text-[11px] text-ink-3">Accrued</p>}
                      </td>
                      <td className="py-3 text-right align-top">
                        <div className="flex justify-end gap-1.5">
                          {canConfirm &&
                            (p.method === 'cash' || p.method === 'payid') &&
                            p.status === 'awaiting_manual_confirmation' && (
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => {
                                  setConfirmTarget(p);
                                  setConfirmNote('');
                                  setConfirmError(null);
                                }}
                              >
                                <Banknote className="size-3.5" aria-hidden="true" />
                                Mark as paid
                              </Button>
                            )}
                          {canRefund && p.status === 'succeeded' && p.refundableCents > 0 && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                setRefundTarget(p);
                                setRefundAmountDollars((p.refundableCents / 100).toFixed(2));
                                setRefundReason('customer_cancelled');
                                setRefundDetail('');
                                setRefundError(null);
                              }}
                            >
                              Refund
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </Card>
      )}

      {canListRefunds && (
        <Card>
          <CardHeader
            title="Refunds"
            description="Stripe refunds stay Pending Stripe confirmation until a verified refund.updated webhook arrives from the connected account."
          />
          <div className="overflow-x-auto p-5 sm:p-6">
            {refunds.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-line-strong px-4 py-8 text-center text-sm text-ink-3">
                No refunds recorded yet.
              </p>
            ) : (
              <table className="w-full min-w-[680px] text-left text-sm">
                <thead className="border-b border-line text-xs font-semibold tracking-wide text-ink-3 uppercase">
                  <tr>
                    <th className="pr-3 pb-3">Booking</th>
                    <th className="pr-3 pb-3">Method</th>
                    <th className="pr-3 pb-3">Reason</th>
                    <th className="pr-3 pb-3">Status</th>
                    <th className="pr-3 pb-3 text-right">Amount</th>
                    <th className="pb-3 text-right">Demo webhook</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {refunds.map((r) => (
                    <tr key={r.id}>
                      <td className="py-3 pr-3">
                        <p className="font-mono text-xs font-semibold text-ink">{r.bookingReference ?? r.paymentId}</p>
                        {r.stripeRefundId && <p className="font-mono text-[11px] text-ink-3">{r.stripeRefundId}</p>}
                      </td>
                      <td className="py-3 pr-3 text-xs text-ink-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span>{r.refundMethod.replace('_', ' ')}</span>
                          {r.refundMethod === 'stripe_refund' && <DemoBadge className="h-5 px-2 text-[10px]" />}
                        </div>
                      </td>
                      <td className="py-3 pr-3 text-xs text-ink-2">{REFUND_REASON_LABELS[r.reason]}</td>
                      <td className="py-3 pr-3">
                        <RefundStatusBadge status={r.status} />
                      </td>
                      <td className="py-3 pr-3 text-right font-semibold tabular-nums">
                        {formatCurrencyCents(r.amountCents, r.currency)}
                      </td>
                      <td className="py-3 text-right">
                        {canRefund && r.refundMethod === 'stripe_refund' && r.status === 'pending_provider' && r.stripeRefundId ? (
                          <div className="flex justify-end gap-1.5">
                            <Button
                              size="sm"
                              variant="secondary"
                              loading={simulateRefundWebhook.isPending}
                              onClick={() => simulateRefundWebhook.mutate({ refund: r, outcome: 'succeeded' })}
                            >
                              <RefreshCw className="size-3.5" aria-hidden="true" />
                              Simulate succeeded (DEMO)
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-danger hover:bg-danger-soft"
                              loading={simulateRefundWebhook.isPending}
                              onClick={() => simulateRefundWebhook.mutate({ refund: r, outcome: 'failed' })}
                            >
                              Simulate failed (DEMO)
                            </Button>
                          </div>
                        ) : (
                          <span className="text-xs text-ink-3">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </Card>
      )}

      {canFinance && (
        <Card>
          <CardHeader
            title="Offline Event fee ledger"
            description="Cash and PayID Event platform fees are accrued for accounting only and are never deducted from offline payments."
          />
          <div className="overflow-x-auto p-5 sm:p-6">
            {offlineFees.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-line-strong px-4 py-6 text-center text-sm text-ink-3">
                No offline Event fees accrued yet.
              </p>
            ) : (
              <table className="w-full min-w-[540px] text-left text-sm">
                <thead className="border-b border-line text-xs font-semibold tracking-wide text-ink-3 uppercase">
                  <tr>
                    <th className="pr-3 pb-3">Booking</th>
                    <th className="pr-3 pb-3">Source</th>
                    <th className="pr-3 pb-3">Status</th>
                    <th className="pb-3 text-right">Fee accrued</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {offlineFees.map((f) => (
                    <tr key={f.id}>
                      <td className="py-3 pr-3 font-mono text-xs font-semibold">{f.bookingReference ?? f.bookingId}</td>
                      <td className="py-3 pr-3 text-xs text-ink-2">
                        {f.feeSource === 'manual_payment' ? 'Cash / PayID confirmation' : 'Zero-net discount'}
                      </td>
                      <td className="py-3 pr-3">
                        <OfflineFeeStatusBadge status={f.status} />
                      </td>
                      <td className="py-3 text-right font-semibold tabular-nums">
                        {formatCurrencyCents(f.feeAmountCents, f.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </Card>
      )}

      <Dialog
        open={!!confirmTarget}
        onClose={() => !confirmManual.isPending && setConfirmTarget(null)}
        title="Confirm Cash / PayID payment received?"
        description="Marks the payment as Paid and confirms the booking. Joinio accrues any applicable Event platform fee separately without deducting it from offline funds."
        footer={
          <>
            <Button variant="ghost" disabled={confirmManual.isPending} onClick={() => setConfirmTarget(null)}>
              Cancel
            </Button>
            <Button loading={confirmManual.isPending} onClick={() => confirmManual.mutate()}>
              <CheckCircle2 className="size-4" aria-hidden="true" />
              Mark as paid
            </Button>
          </>
        }
      >
        {confirmTarget && (
          <div className="flex flex-col gap-4">
            <FormError message={confirmError} />
            <p className="text-sm text-ink-2">
              {confirmTarget.participantName} · <strong>{PAYMENT_METHOD_LABELS[confirmTarget.method]}</strong> ·{' '}
              <strong>{formatCurrencyCents(confirmTarget.amountDueCents, confirmTarget.currency)}</strong>
            </p>
            <TextField
              label="Reference note"
              optional
              value={confirmNote}
              onChange={(e) => setConfirmNote(e.target.value)}
              placeholder="e.g. Received at desk / PayID ref #1234"
            />
          </div>
        )}
      </Dialog>

      <Dialog
        open={!!refundTarget}
        onClose={() => !submitRefund.isPending && setRefundTarget(null)}
        title="Issue refund"
        description={
          refundTarget?.method === 'stripe_card'
            ? 'Stripe refunds submit to the connected account and remain Pending Stripe confirmation until verified by webhook.'
            : 'Manual Cash / PayID refunds record immediately as refunded in your ledger.'
        }
        footer={
          <>
            <Button variant="ghost" disabled={submitRefund.isPending} onClick={() => setRefundTarget(null)}>
              Cancel
            </Button>
            <Button variant="danger" loading={submitRefund.isPending} onClick={() => submitRefund.mutate()}>
              {refundTarget?.method === 'stripe_card' ? 'Submit Stripe refund request' : 'Record manual refund'}
            </Button>
          </>
        }
      >
        {refundTarget && (
          <div className="flex flex-col gap-4">
            <FormError message={refundError} />
            <TextField
              label={`Refund amount (${refundTarget.currency})`}
              prefix="$"
              inputMode="decimal"
              value={refundAmountDollars}
              onChange={(e) => setRefundAmountDollars(e.target.value)}
              hint={`Max refundable: ${formatCurrencyCents(refundTarget.refundableCents, refundTarget.currency)}`}
            />
            <div className="flex flex-col gap-1.5">
              <label htmlFor="refund-reason" className="text-sm font-medium text-ink">
                Reason
              </label>
              <Select
                id="refund-reason"
                value={refundReason}
                onChange={(v) => setRefundReason(v as RefundReason)}
                options={Object.entries(REFUND_REASON_LABELS).map(([k, label]) => ({
                  value: k,
                  label,
                }))}
              />
            </div>
            <TextField
              label="Detail"
              optional
              value={refundDetail}
              onChange={(e) => setRefundDetail(e.target.value)}
              placeholder="Optional note for your audit trail"
            />
          </div>
        )}
      </Dialog>
    </div>
  );
}

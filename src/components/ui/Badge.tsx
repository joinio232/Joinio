import type { ReactNode } from 'react';
import type {
  AttendanceStatus,
  BookingPaymentStatus,
  BookingStatus,
  HostRole,
  InvitationStatus,
  OfflineFeeStatus,
  PaymentStatus,
  RefundStatus,
  RestrictionStatus,
} from '../../lib/backend/types';
import { cx } from '../../lib/cx';
import {
  ATTENDANCE_STATUS_LABELS,
  BOOKING_PAYMENT_STATUS_LABELS,
  BOOKING_STATUS_LABELS,
  OFFLINE_FEE_STATUS_LABELS,
  PAYMENT_STATUS_LABELS,
  REFUND_STATUS_LABELS,
  RESTRICTION_STATUS_LABELS,
  ROLE_LABELS,
} from '../../lib/labels';

type Tone = 'neutral' | 'ink' | 'success' | 'warn' | 'danger' | 'info' | 'outline';

const tones: Record<Tone, string> = {
  neutral: 'bg-paper-2 text-ink-2',
  ink: 'bg-ink text-paper',
  success: 'bg-success-soft text-success',
  warn: 'bg-warn-soft text-warn',
  danger: 'bg-danger-soft text-danger',
  info: 'bg-info-soft text-info',
  outline: 'border border-line-strong text-ink-2',
};

export function Badge({ tone = 'neutral', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={cx('inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium whitespace-nowrap', tones[tone], className)}>
      {children}
    </span>
  );
}

function Dot() {
  return <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />;
}

export function RoleBadge({ role }: { role: HostRole }) {
  return <Badge tone={role === 'owner' ? 'ink' : 'outline'}>{ROLE_LABELS[role]}</Badge>;
}

export function MembershipBadge({ status }: { status: 'active' | 'suspended' }) {
  return status === 'active' ? (
    <Badge tone="success"><Dot />Active</Badge>
  ) : (
    <Badge tone="warn"><Dot />Suspended</Badge>
  );
}

const invitationTones: Record<InvitationStatus, { tone: Tone; label: string }> = {
  pending: { tone: 'info', label: 'Pending' },
  accepted: { tone: 'success', label: 'Accepted' },
  declined: { tone: 'neutral', label: 'Declined' },
  revoked: { tone: 'neutral', label: 'Revoked' },
  expired: { tone: 'neutral', label: 'Expired' },
};

export function InvitationBadge({ status }: { status: InvitationStatus }) {
  const { tone, label } = invitationTones[status];
  return <Badge tone={tone}><Dot />{label}</Badge>;
}

const bookingStatusTones: Record<BookingStatus, Tone> = {
  confirmed: 'success',
  pending_payment: 'warn',
  awaiting_manual_confirmation: 'warn',
  cancelled: 'danger',
  expired: 'neutral',
};

export function BookingStatusBadge({ status }: { status: BookingStatus }) {
  return <Badge tone={bookingStatusTones[status]}><Dot />{BOOKING_STATUS_LABELS[status]}</Badge>;
}

const paymentStatusTones: Record<BookingPaymentStatus, Tone> = {
  not_required: 'neutral',
  pending: 'warn',
  awaiting_manual_confirmation: 'warn',
  succeeded: 'success',
  failed: 'danger',
  expired: 'neutral',
  cancelled: 'neutral',
};

export function PaymentStatusBadge({ status }: { status: BookingPaymentStatus }) {
  return <Badge tone={paymentStatusTones[status]}>{BOOKING_PAYMENT_STATUS_LABELS[status]}</Badge>;
}

const paymentRecordTones: Record<PaymentStatus, Tone> = {
  initiated: 'neutral',
  pending_customer_action: 'warn',
  awaiting_manual_confirmation: 'warn',
  succeeded: 'success',
  failed: 'danger',
  expired: 'neutral',
  cancelled: 'neutral',
};

export function PaymentRecordStatusBadge({ status }: { status: PaymentStatus }) {
  return <Badge tone={paymentRecordTones[status]}><Dot />{PAYMENT_STATUS_LABELS[status]}</Badge>;
}

const refundStatusTones: Record<RefundStatus, Tone> = {
  requested: 'info',
  pending_provider: 'warn',
  succeeded: 'success',
  failed: 'danger',
  cancelled: 'neutral',
};

export function RefundStatusBadge({ status }: { status: RefundStatus }) {
  return <Badge tone={refundStatusTones[status]}><Dot />{REFUND_STATUS_LABELS[status]}</Badge>;
}

const offlineFeeTones: Record<OfflineFeeStatus, Tone> = {
  accrued: 'warn',
  invoiced: 'info',
  settled: 'success',
  waived: 'neutral',
  voided_refund: 'neutral',
};

export function OfflineFeeStatusBadge({ status }: { status: OfflineFeeStatus }) {
  return <Badge tone={offlineFeeTones[status]}>{OFFLINE_FEE_STATUS_LABELS[status]}</Badge>;
}

export function DemoBadge({ className }: { className?: string }) {
  return (
    <Badge tone="info" className={cx('font-semibold tracking-wide uppercase', className)}>
      DEMO
    </Badge>
  );
}

const attendanceTones: Record<AttendanceStatus, Tone> = {
  not_applicable: 'neutral',
  unrecorded: 'outline',
  checked_in: 'success',
  no_show: 'warn',
  excused: 'info',
};

export function AttendanceStatusBadge({ status }: { status: AttendanceStatus }) {
  return <Badge tone={attendanceTones[status]}><Dot />{ATTENDANCE_STATUS_LABELS[status]}</Badge>;
}

const restrictionTones: Record<RestrictionStatus, Tone> = {
  active: 'danger',
  expired: 'neutral',
  lifted: 'success',
};

export function RestrictionStatusBadge({ status }: { status: RestrictionStatus }) {
  return <Badge tone={restrictionTones[status]}><Dot />{RESTRICTION_STATUS_LABELS[status]}</Badge>;
}

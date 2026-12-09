import type { ReactNode } from 'react';
import type { HostRole, InvitationStatus } from '../../lib/backend/types';
import { cx } from '../../lib/cx';
import { ROLE_LABELS } from '../../lib/labels';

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

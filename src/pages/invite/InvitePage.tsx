import { useMutation, useQuery } from '@tanstack/react-query';
import { Clock, Lock, MailX, ShieldCheck } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useAuth } from '../../auth/AuthProvider';
import { PublicHeader } from '../../components/layout/PublicHeader';
import { ErrorState } from '../../components/StateViews';
import { HostMark } from '../../components/ui/Avatar';
import { RoleBadge } from '../../components/ui/Badge';
import { Button, ButtonLink } from '../../components/ui/Button';
import { FormError } from '../../components/ui/Field';
import { LogoMark } from '../../components/ui/Logo';
import { Skeleton } from '../../components/ui/Spinner';
import { useToast } from '../../components/ui/Toast';
import { api, errorMessage, type InvitationReview } from '../../lib/backend';
import { expiryLabel, formatDate } from '../../lib/format';
import { cx } from '../../lib/cx';
import { hostVars } from '../../lib/hostColors';
import { ROLE_LABELS } from '../../lib/labels';
import { useRefreshAll } from '../../lib/queries';

function Notice({ icon, title, children, actions }: { icon: ReactNode; title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="rounded-[28px] border border-line bg-surface p-6 text-center shadow-lift sm:p-10">
      <div className="mx-auto grid size-14 place-items-center rounded-2xl bg-paper-2 text-ink-2">{icon}</div>
      <h1 className="mt-5 text-3xl">{title}</h1>
      <div className="mt-3 text-ink-2">{children}</div>
      {actions && <div className="mt-7 flex flex-wrap justify-center gap-2">{actions}</div>}
    </div>
  );
}

function InvitationCard({ token, review }: { token: string; review: Extract<InvitationReview, { kind: 'ok' }> }) {
  const navigate = useNavigate();
  const toast = useToast();
  const refreshAll = useRefreshAll();
  const [confirmDecline, setConfirmDecline] = useState(false);
  const { host } = review;

  const accept = useMutation({
    mutationFn: () => api.acceptInvitation(token),
    onSuccess: (joined) => {
      refreshAll();
      toast.success(`You’ve joined ${joined.name}.`);
      navigate(`/manage/${joined.handle}`, { replace: true });
    },
  });
  const decline = useMutation({
    mutationFn: () => api.declineInvitation(token),
    onSuccess: () => {
      refreshAll();
      toast.info('Invitation declined.');
    },
  });

  if (review.existingMembership === 'active') {
    return (
      <Notice icon={<ShieldCheck className="size-6" />} title={`You’re already on the ${host.name} team`} actions={<ButtonLink to={`/manage/${host.handle}`}>Open workspace</ButtonLink>}>
        <p>There’s nothing more to do here.</p>
      </Notice>
    );
  }
  if (review.existingMembership === 'suspended') {
    return (
      <Notice icon={<Lock className="size-6" />} title="Your access is suspended" actions={<ButtonLink to="/home">Back to your account</ButtonLink>}>
        <p>You’re a member of {host.name}, but an Owner has suspended your access. Contact them if you think this is a mistake.</p>
      </Notice>
    );
  }
  if (review.status !== 'pending') {
    const notices = {
      accepted: { title: 'Invitation already accepted', body: 'This invitation has already been used.' },
      declined: { title: 'You declined this invitation', body: `If you change your mind, ask ${review.invitedByName} to send a new one.` },
      revoked: { title: 'This invitation was withdrawn', body: `${host.name} cancelled this invitation. Contact ${review.invitedByName} if you think that’s a mistake.` },
      expired: { title: 'This invitation has expired', body: `Invitations only last a few days. Ask ${review.invitedByName} to send you a new one.` },
    } as const;
    const n = notices[review.status];
    return (
      <Notice icon={review.status === 'expired' ? <Clock className="size-6" /> : <MailX className="size-6" />} title={n.title} actions={<ButtonLink to="/home">Back to your account</ButtonLink>}>
        <p>{n.body}</p>
      </Notice>
    );
  }

  const busy = accept.isPending || decline.isPending;

  return (
    <article style={hostVars(host.color)} className="animate-[rise_0.5s_cubic-bezier(0.2,0.8,0.2,1)_both] overflow-hidden rounded-[28px] border border-line bg-surface shadow-lift">
      {host.coverUrl && (
        <div className="h-36 overflow-hidden sm:h-44">
          <img src={host.coverUrl} alt="" className="size-full animate-[kenburns_14s_ease-out_both] object-cover" />
        </div>
      )}
      <div className={cx('bg-[var(--host-soft)] px-6 pb-7 sm:px-9', host.coverUrl ? 'pt-0' : 'pt-8')}>
        <HostMark name={host.name} logoUrl={host.logoUrl} color={host.color} size="lg" className={host.coverUrl ? '-mt-8 ring-4 ring-[var(--host-soft)]' : undefined} />
        <p className="mt-6 text-ink-2">{review.invitedByName} invited you to join</p>
        <h1 className="mt-1 text-4xl sm:text-[44px]">{host.name}</h1>
      </div>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-4 px-6 py-6 text-sm sm:px-9">
        <div>
          <dt className="text-ink-3">Role</dt>
          <dd className="mt-1">
            <RoleBadge role={review.role} />
          </dd>
        </div>
        <div>
          <dt className="text-ink-3">Invited by</dt>
          <dd className="mt-1 font-medium">{review.invitedByName}</dd>
        </div>
        <div>
          <dt className="text-ink-3">Sent</dt>
          <dd className="mt-1 font-medium">{formatDate(review.createdAt)}</dd>
        </div>
        <div>
          <dt className="text-ink-3">Expiry</dt>
          <dd className="mt-1 font-medium">{expiryLabel(review.expiresAt)}</dd>
        </div>
      </dl>
      <p className="mx-6 rounded-2xl bg-paper px-4 py-3.5 text-sm text-ink-2 sm:mx-9">
        If you accept, you’ll be able to switch into the {host.name} workspace as {ROLE_LABELS[review.role]}. Your personal account stays
        separate, and the host can end your access at any time.
      </p>
      <div className="flex flex-col gap-4 px-6 pt-6 pb-8 sm:px-9">
        <FormError message={accept.isError ? errorMessage(accept.error) : decline.isError ? errorMessage(decline.error) : null} />
        {confirmDecline ? (
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-line p-4">
            <p className="mr-auto text-sm">Decline this invitation?</p>
            <Button variant="ghost" size="sm" onClick={() => setConfirmDecline(false)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="danger" size="sm" loading={decline.isPending} onClick={() => decline.mutate()}>
              Decline
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap gap-3">
            <Button size="lg" loading={accept.isPending} disabled={busy} onClick={() => accept.mutate()}>
              Accept and join
            </Button>
            <Button size="lg" variant="ghost" disabled={busy} onClick={() => setConfirmDecline(true)}>
              Decline
            </Button>
          </div>
        )}
      </div>
    </article>
  );
}

export default function InvitePage() {
  const { token = '' } = useParams();
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const next = `/invite/${token}`;
  const review = useQuery({ queryKey: ['invite', token, user?.id], queryFn: () => api.reviewInvitation(token), enabled: !!user });

  let content: ReactNode;
  if (!user) {
    // Signed out: reveal nothing about the host. Opening the link grants nothing.
    content = (
      <div className="rounded-[28px] border border-line bg-surface p-6 shadow-lift sm:p-10">
        <LogoMark className="h-8 w-auto" />
        <h1 className="mt-6 text-4xl">You’ve been invited to a team on Joinio</h1>
        <p className="mt-3 text-ink-2">
          Sign in, or create an account, with the email address the invitation was sent to. You’ll see the details and decide whether to
          accept. Nothing happens until you do.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <ButtonLink to={`/signin?next=${encodeURIComponent(next)}`} size="lg">
            Sign in
          </ButtonLink>
          <ButtonLink to={`/signup?next=${encodeURIComponent(next)}`} size="lg" variant="secondary">
            Create an account
          </ButtonLink>
        </div>
      </div>
    );
  } else if (review.isPending) {
    content = <Skeleton className="h-[480px] !rounded-[28px]" />;
  } else if (review.isError) {
    content = <ErrorState error={review.error} onRetry={() => review.refetch()} />;
  } else if (review.data.kind === 'email_mismatch') {
    content = (
      <Notice
        icon={<Lock className="size-6" />}
        title="This invitation is for someone else"
        actions={
          <Button
            onClick={async () => {
              await signOut();
              navigate(`/signin?next=${encodeURIComponent(next)}`);
            }}
          >
            Sign out and switch account
          </Button>
        }
      >
        <p>
          It was sent to <strong className="font-semibold text-ink">{review.data.maskedEmail}</strong>, but you’re signed in as{' '}
          <strong className="font-semibold text-ink">{user.email}</strong>. Sign in with the invited email address to view it.
        </p>
      </Notice>
    );
  } else {
    content = <InvitationCard token={token} review={review.data} />;
  }

  return (
    <div className="min-h-dvh">
      <PublicHeader next={next} />
      <main id="main" className="px-4 pt-6 pb-20 sm:pt-12">
        <div className="mx-auto max-w-lg animate-rise">{content}</div>
      </main>
    </div>
  );
}

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Inbox, RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { api, DEMO_MODE } from '../lib/backend';
import { relativeTime } from '../lib/format';
import { Button } from './ui/Button';
import { Dialog } from './ui/Dialog';

/**
 * DEMO ONLY. Stands in for everyone's email inbox, so invitation and
 * password-reset journeys can be completed end to end without an email provider.
 */
export function DemoInbox() {
  const [open, setOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const queryClient = useQueryClient();
  const { refresh } = useAuth();
  const navigate = useNavigate();
  const { data: emails = [], refetch } = useQuery({ queryKey: ['demo-outbox'], queryFn: () => api.listOutbox(), enabled: DEMO_MODE, staleTime: 0 });

  // Emails can be "sent" by flows that don't refresh queries (e.g. password reset), so reload on open.
  useEffect(() => {
    if (open) refetch();
  }, [open, refetch]);

  if (!DEMO_MODE) return null;

  const reset = async () => {
    await api.resetDemo();
    queryClient.clear();
    refresh();
    setConfirmReset(false);
    setOpen(false);
    navigate('/', { replace: true });
  };

  return (
    <>
      {/* A small round button, so it sits in the page margin on wide screens instead of over the content. */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="Demo inbox"
        className="press fixed bottom-4 left-4 z-30 grid size-10 place-items-center rounded-full border border-line-strong bg-surface text-ink-2 shadow-lift transition-colors hover:text-ink print:hidden"
      >
        <Inbox className="size-4" aria-hidden="true" />
        <span className="sr-only">Demo inbox</span>
        {emails.length > 0 && (
          <span className="absolute -top-1 -right-1 grid h-5 min-w-5 place-items-center rounded-full bg-ink px-1 text-[11px] font-semibold text-paper tabular-nums">
            {emails.length}
            <span className="sr-only">{emails.length === 1 ? ' email' : ' emails'}</span>
          </span>
        )}
      </button>

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        variant="sheet"
        title="Demo inbox"
        description="Nothing is really emailed in this demo. Invitation and password-reset emails land here instead, for every account."
        footer={
          confirmReset ? (
            <>
              <p className="mr-auto self-center text-sm text-ink-2">Erase all changes and sign out?</p>
              <Button variant="ghost" size="sm" onClick={() => setConfirmReset(false)}>Cancel</Button>
              <Button variant="danger" size="sm" onClick={reset}>Reset</Button>
            </>
          ) : (
            <Button variant="ghost" size="sm" onClick={() => setConfirmReset(true)}>
              <RotateCcw className="size-3.5" aria-hidden="true" />
              Reset demo data
            </Button>
          )
        }
      >
        {emails.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-line-strong p-6 text-center text-sm text-ink-3">No emails yet.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {emails.map((email) => (
              <li key={email.id} className="rounded-2xl border border-line bg-paper/50 p-4">
                <div className="flex items-baseline justify-between gap-3 text-xs text-ink-3">
                  <span className="truncate">To {email.to}</span>
                  <time dateTime={email.createdAt} className="shrink-0">{relativeTime(email.createdAt)}</time>
                </div>
                <p className="mt-1.5 text-sm font-semibold text-ink">{email.subject}</p>
                <p className="mt-1.5 text-[13px] leading-relaxed whitespace-pre-line text-ink-2">{email.body}</p>
                <Link
                  to={email.actionPath}
                  onClick={() => setOpen(false)}
                  className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-ember-strong hover:underline"
                >
                  {email.actionLabel}
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Dialog>
    </>
  );
}

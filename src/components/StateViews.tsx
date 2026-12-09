import { Lock, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { errorMessage, isApiError } from '../lib/backend';
import { Button, ButtonLink } from './ui/Button';

export function StatePanel({ icon, title, children, actions }: { icon?: ReactNode; title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center px-4 py-16 text-center sm:py-24">
      {icon && <div className="mb-5 grid size-14 place-items-center rounded-2xl bg-paper-2 text-ink-2">{icon}</div>}
      <h1 className="text-3xl">{title}</h1>
      {children && <div className="mt-3 text-ink-2">{children}</div>}
      {actions && <div className="mt-7 flex flex-wrap justify-center gap-2">{actions}</div>}
    </div>
  );
}

/** Shown inside a host workspace when a page exists but the member's permissions don't include it. */
export function NoPermissionPanel({ what }: { what: string }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center py-12 text-center">
      <div className="mb-5 grid size-14 place-items-center rounded-2xl bg-paper-2 text-ink-2">
        <Lock className="size-6" aria-hidden="true" />
      </div>
      <h2 className="text-2xl">You can’t {what} here</h2>
      <p className="mt-2 text-ink-2">Your permissions for this host don’t include this. The Owner can change what you can do.</p>
      <ButtonLink to=".." variant="secondary" className="mt-6">
        Back to the overview
      </ButtonLink>
    </div>
  );
}

/** Maps backend errors to a deliberate page state. */
export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  if (isApiError(error, 'forbidden')) {
    return (
      <StatePanel
        icon={<Lock className="size-6" aria-hidden="true" />}
        title="You don't have access to this host"
        actions={<ButtonLink to="/home">Back to your account</ButtonLink>}
      >
        <p>If you think you should, ask one of the host’s Owners to invite you, or check that your access hasn’t been suspended.</p>
      </StatePanel>
    );
  }
  if (isApiError(error, 'not_found')) {
    return (
      <StatePanel title="Nothing here" actions={<ButtonLink to="/">Go to Joinio</ButtonLink>}>
        <p>{errorMessage(error)}</p>
      </StatePanel>
    );
  }
  return (
    <StatePanel
      icon={<TriangleAlert className="size-6" aria-hidden="true" />}
      title="Something went wrong"
      actions={onRetry && <Button onClick={onRetry}>Try again</Button>}
    >
      <p>{errorMessage(error)}</p>
    </StatePanel>
  );
}

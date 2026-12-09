import { Check } from 'lucide-react';
import type { HandleStatus } from '../../lib/useHandleCheck';
import { Spinner } from '../ui/Spinner';

export function handleError(status: HandleStatus, serverError?: string): string | undefined {
  if (serverError) return serverError;
  return status.state === 'unavailable' ? status.reason : undefined;
}

export function HandleHint({ status, idle }: { status: HandleStatus; idle: string }) {
  if (status.state === 'checking') {
    return (
      <span className="inline-flex items-center gap-1.5">
        <Spinner className="size-3" /> Checking availability…
      </span>
    );
  }
  if (status.state === 'available') {
    return (
      <span className="inline-flex items-center gap-1 font-medium text-success">
        <Check className="size-3.5" strokeWidth={3} aria-hidden="true" /> Available
      </span>
    );
  }
  return <>{idle}</>;
}

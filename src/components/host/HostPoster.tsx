import { MapPin } from 'lucide-react';
import type { ActivityFocus, HostColor, HostType } from '../../lib/backend/types';
import { cx } from '../../lib/cx';
import { initials } from '../../lib/format';
import { hostVars } from '../../lib/hostColors';
import { ACTIVITY_FOCUS_LABELS, HOST_TYPE_LABELS } from '../../lib/labels';
import { HostMark } from '../ui/Avatar';

export interface PosterHost {
  name: string;
  color: HostColor;
  logoUrl: string | null;
  coverUrl?: string | null;
  /** null while the person hasn't chosen yet (create-host preview). */
  hostType: HostType | null;
  activityFocus: ActivityFocus | null;
  suburb: string;
  city: string;
}

/** A host rendered like a pinned poster: the signature card across Joinio. */
export function HostPoster({ host, className, placeholderName = 'Your host name' }: { host: PosterHost; className?: string; placeholderName?: string }) {
  const name = host.name.trim() || placeholderName;
  const place = host.suburb || host.city;
  return (
    <div className={cx('w-full rounded-[24px] border border-line bg-surface p-2.5 shadow-lift', className)} style={hostVars(host.color)}>
      <div className="relative flex aspect-[5/4] flex-col justify-between overflow-hidden rounded-[18px] bg-[var(--host-soft)] p-4">
        {host.coverUrl && (
          <>
            <img src={host.coverUrl} alt="" className="absolute inset-0 size-full object-cover" />
            <span className="absolute inset-0 bg-gradient-to-t from-ink/75 via-ink/10 to-transparent" aria-hidden="true" />
          </>
        )}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -right-3 -bottom-10 font-display text-[150px] leading-none font-bold tracking-tighter text-[var(--host)] opacity-[0.09] select-none"
        >
          {initials(name)}
        </span>
        <div className="relative flex items-start justify-between gap-3">
          <HostMark name={name} logoUrl={host.logoUrl} color={host.color} size="md" />
          {host.activityFocus && (
            <span className="rounded-full bg-surface/80 px-2.5 py-1 text-[11px] font-semibold text-ink-2">{ACTIVITY_FOCUS_LABELS[host.activityFocus]}</span>
          )}
        </div>
        <p
          className={cx(
            'relative font-display text-[21px] leading-[1.02] font-semibold tracking-[-0.03em] text-balance sm:text-[26px]',
            host.coverUrl ? 'text-paper' : host.name.trim() ? 'text-ink' : 'text-ink/35',
          )}
        >
          {name}
        </p>
      </div>
      <div className="flex items-center justify-between gap-3 px-1.5 pt-2.5 pb-1 text-[13px]">
        <span className={cx('truncate font-medium', host.hostType ? 'text-ink-2' : 'text-ink-3')}>
          {host.hostType ? HOST_TYPE_LABELS[host.hostType] : 'Host type'}
        </span>
        {place && (
          <span className="flex shrink-0 items-center gap-1 text-ink-3">
            <MapPin className="size-3.5" aria-hidden="true" />
            {place}
          </span>
        )}
      </div>
    </div>
  );
}

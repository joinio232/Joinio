import { AtSign, Globe, Mail, MapPin } from 'lucide-react';
import type { ReactNode } from 'react';
import type { PublicHostView } from '../../lib/backend/types';
import { cx } from '../../lib/cx';
import { initials } from '../../lib/format';
import { hostVars } from '../../lib/hostColors';
import { HOST_TYPE_LABELS } from '../../lib/labels';
import { displayUrl } from '../../lib/validation';
import { HostMark } from '../ui/Avatar';

export type ProfileHeaderHost = Pick<
  PublicHostView,
  'name' | 'color' | 'logoUrl' | 'coverUrl' | 'hostType' | 'description' | 'city' | 'suburb' | 'website' | 'instagram' | 'publicEmail'
>;

export function HostLinks({ host, interactive = true }: { host: ProfileHeaderHost; interactive?: boolean }) {
  const items: Array<{ key: string; icon: ReactNode; label: string; href: string }> = [];
  if (host.website) items.push({ key: 'web', icon: <Globe className="size-4" />, label: displayUrl(host.website), href: host.website });
  if (host.instagram) items.push({ key: 'ig', icon: <AtSign className="size-4" />, label: host.instagram, href: `https://instagram.com/${host.instagram}` });
  if (host.publicEmail) items.push({ key: 'mail', icon: <Mail className="size-4" />, label: host.publicEmail, href: `mailto:${host.publicEmail}` });
  if (items.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-2">
      {items.map((item) => (
        <li key={item.key}>
          {interactive ? (
            <a
              href={item.href}
              target={item.key === 'mail' ? undefined : '_blank'}
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center gap-2 rounded-full border border-line-strong bg-surface px-3.5 text-sm text-ink-2 transition-colors hover:border-ink/40 hover:text-ink"
            >
              <span aria-hidden="true">{item.icon}</span>
              {item.label}
              {item.key === 'ig' && <span className="sr-only">on Instagram</span>}
            </a>
          ) : (
            <span className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line-strong bg-surface px-3 text-[13px] text-ink-2">
              <span aria-hidden="true">{item.icon}</span>
              {item.label}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Banner + identity block for a host's public page. `compact` is used for the editor's live preview. */
export function HostProfileHeader({
  host,
  compact = false,
  actions,
  headingLevel: Heading = 'h1',
  transitionName,
}: {
  host: ProfileHeaderHost;
  compact?: boolean;
  actions?: ReactNode;
  headingLevel?: 'h1' | 'h2' | 'h3';
  /** view-transition-name for the cover, so a card elsewhere can morph into it. */
  transitionName?: string;
}) {
  const place = [host.suburb, host.city].filter(Boolean).join(', ');
  return (
    <div style={hostVars(host.color)}>
      <div
        className={cx(
          'relative overflow-hidden bg-[var(--host-soft)]',
          compact ? 'h-24 rounded-t-[18px]' : host.coverUrl ? 'h-56 sm:h-[400px]' : 'h-40 sm:h-56',
        )}
        style={transitionName ? { viewTransitionName: transitionName } : undefined}
      >
        {host.coverUrl ? (
          <>
            <img src={host.coverUrl} alt="" className={cx('size-full object-cover', !compact && 'animate-[kenburns_18s_ease-out_both]')} />
            <div className="absolute inset-0 bg-gradient-to-b from-ink/10 via-transparent to-ink/25" aria-hidden="true" />
          </>
        ) : (
          !compact && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute right-[4%] -bottom-[0.32em] font-display text-[180px] leading-none font-bold tracking-tighter text-[var(--host)] opacity-[0.08] select-none sm:text-[300px]"
            >
              {initials(host.name || 'Host')}
            </span>
          )
        )}
      </div>
      <div className={cx(compact ? 'px-4 pb-4' : 'mx-auto max-w-6xl px-4 sm:px-6')}>
        <div className={cx('relative flex flex-wrap items-end justify-between gap-4', compact ? '-mt-8' : '-mt-12 sm:-mt-14')}>
          <HostMark
            name={host.name || 'Host'}
            logoUrl={host.logoUrl}
            color={host.color}
            size={compact ? 'lg' : 'xl'}
            className={cx('ring-[5px] ring-paper', compact && '!ring-surface ring-4')}
          />
          {actions && <div className="flex flex-wrap items-center gap-3 pb-1">{actions}</div>}
        </div>
        <Heading className={cx('mt-4', compact ? 'text-2xl' : 'text-4xl sm:text-6xl')}>{host.name || 'Your host name'}</Heading>
        <p className={cx('mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-ink-2', compact ? 'text-[13px]' : 'text-[15px]')}>
          <span className="font-medium">{HOST_TYPE_LABELS[host.hostType]}</span>
          {place && (
            <span className="flex items-center gap-1">
              <MapPin className="size-3.5 text-ink-3" aria-hidden="true" />
              {place}
            </span>
          )}
        </p>
        {host.description && (
          <p className={cx('mt-4 max-w-2xl whitespace-pre-line text-ink-2', compact ? 'line-clamp-4 text-[13px]' : 'text-[17px] leading-relaxed')}>
            {host.description}
          </p>
        )}
        <div className={cx(compact ? 'mt-3' : 'mt-6')}>
          <HostLinks host={host} interactive={!compact} />
        </div>
      </div>
    </div>
  );
}

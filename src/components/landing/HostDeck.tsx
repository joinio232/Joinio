import { ArrowLeft, ArrowRight, ArrowUpRight, MapPin } from 'lucide-react';
import { useState, type CSSProperties, type KeyboardEvent } from 'react';
import { Link } from 'react-router';
import type { PublicHostView } from '../../lib/backend/types';
import { cx } from '../../lib/cx';
import { initials } from '../../lib/format';
import { hostVars } from '../../lib/hostColors';
import { ACTIVITY_FOCUS_LABELS, HOST_TYPE_LABELS } from '../../lib/labels';
import { useReducedMotion } from '../../lib/useReducedMotion';
import { HostMark } from '../ui/Avatar';

const SLIDE_MS = 5500;

// Resting place of a card by its distance from the front of the deck.
const DEPTHS = [
  'translate3d(0, 0, 0) rotate(0deg) scale(1)',
  'translate3d(15%, -1%, 0) rotate(6deg) scale(0.9)',
  'translate3d(-14%, -4%, 0) rotate(-7deg) scale(0.84)',
  'translate3d(0, -11%, 0) rotate(1deg) scale(0.8)',
];

/** The landing hero: host pages as a shuffling deck of photo cards. */
export function HostDeck({ hosts }: { hosts: PublicHostView[] }) {
  const n = hosts.length;
  const reducedMotion = useReducedMotion();
  const [active, setActive] = useState(0);
  const [leaving, setLeaving] = useState<number | null>(null);
  // Autoplay stops for good once someone picks a card themselves; it also pauses on hover and keyboard focus.
  const [tookOver, setTookOver] = useState(false);
  const autoplay = !reducedMotion && !tookOver && n > 1;

  const depthOf = (i: number) => (i - active + n) % n;
  const go = (next: number) => {
    const target = (next + n) % n;
    if (target === active) return;
    // Only a single step forward "deals" the front card to the back of the deck.
    setLeaving((target - active + n) % n === 1 ? active : null);
    setActive(target);
  };
  const pick = (next: number) => {
    setTookOver(true);
    go(next);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowRight') pick(active + 1);
    else if (e.key === 'ArrowLeft') pick(active - 1);
  };

  const deckVars = {
    '--deck-0': DEPTHS[0],
    '--deck-back': DEPTHS[Math.min(n - 1, DEPTHS.length - 1)],
  } as CSSProperties;

  return (
    <section aria-roledescription="carousel" aria-label="Hosts on Joinio" onKeyDown={onKeyDown} className="group/deck mx-auto w-full max-w-[440px]">
      <div className="relative mx-auto aspect-[4/5] w-[80%] sm:w-[86%]" style={deckVars}>
        {hosts.map((host, i) => {
          const depth = depthOf(i);
          const front = depth === 0;
          const place = host.suburb || host.city;
          return (
            <div
              key={host.handle}
              role="group"
              aria-roledescription="slide"
              aria-label={`${i + 1} of ${n}: ${host.name}`}
              aria-hidden={!front}
              onClick={front ? undefined : () => pick(i)}
              onAnimationEnd={(e) => e.target === e.currentTarget && setLeaving(null)}
              className={cx(
                'absolute inset-0 rounded-[30px] bg-surface p-2 shadow-pop ring-1 ring-ink/[0.06] transition-[transform,filter] duration-700 ease-[cubic-bezier(0.2,0.8,0.2,1)] will-change-transform',
                !front && 'cursor-pointer brightness-[0.97] saturate-[0.8] hover:brightness-100',
                leaving === i && 'animate-[deck-out_0.95s_cubic-bezier(0.3,0.7,0.2,1)_both]',
              )}
              style={{ transform: DEPTHS[Math.min(depth, DEPTHS.length - 1)], zIndex: 30 - depth * 10, ...hostVars(host.color) }}
            >
              <div
                className="relative size-full overflow-hidden rounded-[23px] bg-[var(--host-soft)]"
                style={front ? { viewTransitionName: `cover-${host.handle}` } : undefined}
              >
                {host.coverUrl ? (
                  <img
                    src={host.coverUrl}
                    alt=""
                    draggable={false}
                    className={cx('size-full object-cover', front && 'animate-[kenburns_12s_ease-out_both]')}
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    className="absolute -right-4 -bottom-12 font-display text-[200px] leading-none font-bold tracking-tighter text-[var(--host)] opacity-10"
                  >
                    {initials(host.name)}
                  </span>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-ink/85 via-ink/15 to-ink/10" aria-hidden="true" />
              </div>

              <div className="pointer-events-none absolute inset-2 flex flex-col justify-between p-4 sm:p-5">
                <div className="flex items-start justify-between gap-3">
                  <HostMark name={host.name} logoUrl={host.logoUrl} color={host.color} size="md" className="ring-2 ring-surface/80" />
                  <span className="rounded-full bg-surface/90 px-2.5 py-1 text-[11px] font-semibold text-ink-2 backdrop-blur">
                    {ACTIVITY_FOCUS_LABELS[host.activityFocus]}
                  </span>
                </div>
                <div className={cx('transition-[opacity,transform] duration-500', front ? 'translate-y-0 opacity-100 delay-200' : 'translate-y-2 opacity-0')}>
                  <p className="flex items-center gap-1.5 text-[13px] font-medium text-paper/80">
                    {HOST_TYPE_LABELS[host.hostType]}
                    {place && (
                      <>
                        <span aria-hidden="true">·</span>
                        <MapPin className="size-3.5" aria-hidden="true" />
                        {place}
                      </>
                    )}
                  </p>
                  <p className="mt-1.5 font-display text-[26px] leading-[1] font-semibold tracking-[-0.03em] text-balance text-paper sm:text-[32px]">
                    {host.name}
                  </p>
                  <span className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-paper px-3.5 py-2 text-[13px] font-semibold text-ink">
                    View host page
                    <ArrowUpRight className="size-3.5" aria-hidden="true" />
                  </span>
                </div>
              </div>

              {front && (
                <Link to={`/h/${host.handle}`} viewTransition className="absolute inset-0 rounded-[30px] focus-visible:outline-offset-4">
                  <span className="sr-only">View {host.name}</span>
                </Link>
              )}
            </div>
          );
        })}
      </div>

      {n > 1 && (
        <div className="mt-10 flex items-center gap-3">
          <div className="flex flex-1 gap-1.5">
            {hosts.map((host, i) => (
              <button
                key={host.handle}
                type="button"
                onClick={() => pick(i)}
                aria-label={`Show ${host.name}`}
                aria-current={i === active ? 'true' : undefined}
                className="group/seg flex h-6 flex-1 items-center"
              >
                <span className="relative h-[3px] w-full overflow-hidden rounded-full bg-ink/15 transition-[height] group-hover/seg:h-[5px]">
                  <span
                    key={i === active ? `on-${active}` : 'off'}
                    onAnimationEnd={() => go(active + 1)}
                    className={cx(
                      'absolute inset-0 origin-left rounded-full bg-ink',
                      i === active && autoplay
                        ? 'animate-[progress_linear_both] group-has-[:focus-visible]/deck:[animation-play-state:paused] group-hover/deck:[animation-play-state:paused]'
                        : i === active || i < active
                          ? 'scale-x-100'
                          : 'scale-x-0',
                    )}
                    style={i === active && autoplay ? { animationDuration: `${SLIDE_MS}ms` } : undefined}
                  />
                </span>
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => pick(active - 1)}
            aria-label="Previous host"
            className="press grid size-10 place-items-center rounded-full border border-line-strong text-ink-2 hover:border-ink hover:text-ink"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => pick(active + 1)}
            aria-label="Next host"
            className="press grid size-10 place-items-center rounded-full bg-ink text-paper hover:bg-ink-2"
          >
            <ArrowRight className="size-4" aria-hidden="true" />
          </button>
        </div>
      )}
      <p className="sr-only" aria-live={autoplay ? 'off' : 'polite'}>
        Showing {hosts[active]?.name}
      </p>
    </section>
  );
}

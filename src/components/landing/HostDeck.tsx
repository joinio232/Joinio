import { ArrowLeft, ArrowRight, ArrowUpRight, MapPin } from 'lucide-react';
import {
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import { Link } from 'react-router';
import type { PublicHostView } from '../../lib/backend/types';
import { cx } from '../../lib/cx';
import { initials } from '../../lib/format';
import { hostVars } from '../../lib/hostColors';
import { ACTIVITY_FOCUS_LABELS, HOST_TYPE_LABELS } from '../../lib/labels';
import { useReducedMotion } from '../../lib/useReducedMotion';
import { HostMark } from '../ui/Avatar';

const SLIDE_MS = 5500;
const DRAG_ACTIVATION_PX = 8;
const SWIPE_DISTANCE_PX = 52;
const SWIPE_FLICK_PX = 24;
const SWIPE_FLICK_VELOCITY = 0.35; // px/ms
const MAX_DRAG_PX = 260;

// Resting place of a card by its distance from the front of the deck.
const DEPTHS = [
  'translate3d(0, 0, 0) rotate(0deg) scale(1)',
  'translate3d(15%, -1%, 0) rotate(6deg) scale(0.9)',
  'translate3d(-14%, -4%, 0) rotate(-7deg) scale(0.84)',
  'translate3d(0, -11%, 0) rotate(1deg) scale(0.8)',
];

function dragCardTransform(dx: number, reducedMotion: boolean) {
  const dropY = reducedMotion ? 0 : Math.abs(dx) * 0.04;
  const tiltDeg = reducedMotion ? 0 : dx * 0.045;
  const scale = reducedMotion ? 1 : 1 - Math.min(Math.abs(dx) / 900, 0.04);
  return `translate3d(${dx.toFixed(1)}px, ${dropY.toFixed(1)}px, 0) rotate(${tiltDeg.toFixed(2)}deg) scale(${scale.toFixed(4)})`;
}

interface DragState {
  pointerId: number;
  startX: number;
  startY: number;
  startTime: number;
  lock: 'pending' | 'horizontal' | 'vertical';
  currentX: number;
  captured: boolean;
}

/** The landing hero: host pages as a shuffling deck of photo cards. */
export function HostDeck({ hosts }: { hosts: PublicHostView[] }) {
  const n = hosts.length;
  const reducedMotion = useReducedMotion();
  const [active, setActive] = useState(0);
  const [leaving, setLeaving] = useState<number | null>(null);
  const [releaseTransform, setReleaseTransform] = useState<string | null>(null);
  // Autoplay stops for good once someone picks or swipes a card; it also pauses while dragging, hovered or focused.
  const [tookOver, setTookOver] = useState(false);
  const [dragX, setDragX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const dragRef = useRef<DragState | null>(null);
  const suppressClickRef = useRef(false);
  const suppressTimerRef = useRef<number | null>(null);

  const autoplay = !reducedMotion && !tookOver && !isDragging && n > 1;

  const depthOf = (i: number) => (i - active + n) % n;
  const go = (next: number, startTransform: string | null = null) => {
    const target = (next + n) % n;
    if (target === active) return;
    // Only a single step forward "deals" the front card to the back of the deck.
    const isForwardOne = (target - active + n) % n === 1;
    setLeaving(isForwardOne ? active : null);
    setReleaseTransform(isForwardOne ? startTransform : null);
    setActive(target);
  };
  const pick = (next: number, startTransform: string | null = null) => {
    setTookOver(true);
    go(next, startTransform);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowRight') pick(active + 1);
    else if (e.key === 'ArrowLeft') pick(active - 1);
  };

  const clearDrag = (el: HTMLElement | null) => {
    const state = dragRef.current;
    if (state?.captured && el) {
      try {
        if (el.hasPointerCapture(state.pointerId)) {
          el.releasePointerCapture(state.pointerId);
        }
      } catch {
        // Ignore if pointer already ended natively.
      }
    }
    dragRef.current = null;
    setIsDragging(false);
    setDragX(0);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (n <= 1) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (suppressTimerRef.current !== null) {
      window.clearTimeout(suppressTimerRef.current);
      suppressTimerRef.current = null;
    }
    suppressClickRef.current = false;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startTime: performance.now(),
      lock: 'pending',
      currentX: 0,
      captured: false,
    };
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== e.pointerId || state.lock === 'vertical') return;

    const dx = e.clientX - state.startX;
    const dy = e.clientY - state.startY;

    if (state.lock === 'pending') {
      if (Math.hypot(dx, dy) < DRAG_ACTIVATION_PX) return;
      // Yield to native vertical scroll when gesture moves mostly vertically.
      if (Math.abs(dy) > Math.abs(dx) * 1.15) {
        state.lock = 'vertical';
        return;
      }
      state.lock = 'horizontal';
      suppressClickRef.current = true;
      setIsDragging(true);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
        state.captured = true;
      } catch {
        state.captured = false;
      }
    }

    const clamped = Math.max(-MAX_DRAG_PX, Math.min(MAX_DRAG_PX, dx));
    state.currentX = clamped;
    setDragX(clamped);
  };

  const finishSwipe = (e: PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== e.pointerId) return;

    const dx = state.currentX;
    const elapsed = Math.max(1, performance.now() - state.startTime);
    const velocity = dx / elapsed;
    const wasHorizontal = state.lock === 'horizontal';

    clearDrag(e.currentTarget);

    if (wasHorizontal) {
      // Prevent click firing on the underlying Link right after pointer release.
      suppressTimerRef.current = window.setTimeout(() => {
        suppressClickRef.current = false;
        suppressTimerRef.current = null;
      }, 120);
    }

    if (!wasHorizontal || cancelled) return;

    const metThreshold =
      Math.abs(dx) >= SWIPE_DISTANCE_PX ||
      (Math.abs(dx) >= SWIPE_FLICK_PX && Math.abs(velocity) >= SWIPE_FLICK_VELOCITY);
    if (!metThreshold) return;

    if (dx < 0) {
      pick(active + 1, dragCardTransform(dx, reducedMotion));
    } else {
      pick(active - 1);
    }
  };

  const onClickCapture = (e: MouseEvent<HTMLDivElement>) => {
    if (!suppressClickRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    suppressClickRef.current = false;
  };

  const deckVars = {
    '--deck-0': DEPTHS[0],
    '--deck-back': DEPTHS[Math.min(n - 1, DEPTHS.length - 1)],
  } as CSSProperties;

  return (
    <section aria-roledescription="carousel" aria-label="Hosts on Joinio" onKeyDown={onKeyDown} className="group/deck mx-auto w-full max-w-[440px]">
      <div
        className={cx(
          'relative mx-auto aspect-[4/5] w-[80%] select-none sm:w-[86%]',
          n > 1 && 'touch-pan-y',
        )}
        style={deckVars}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => finishSwipe(e, false)}
        onPointerCancel={(e) => finishSwipe(e, true)}
        onClickCapture={onClickCapture}
        onDragStart={(e) => e.preventDefault()}
      >
        {hosts.map((host, i) => {
          const depth = depthOf(i);
          const front = depth === 0;
          const draggingFront = front && isDragging;
          const place = host.suburb || host.city;
          const restTransform = DEPTHS[Math.min(depth, DEPTHS.length - 1)];
          const cardTransform = draggingFront ? dragCardTransform(dragX, reducedMotion) : restTransform;
          const cardStyle: CSSProperties & { '--deck-start'?: string } = {
            transform: cardTransform,
            zIndex: draggingFront ? 35 : 30 - depth * 10,
            ...hostVars(host.color),
            ...(leaving === i && releaseTransform ? { '--deck-start': releaseTransform } : {}),
          };

          return (
            <div
              key={host.handle}
              role="group"
              aria-roledescription="slide"
              aria-label={`${i + 1} of ${n}: ${host.name}`}
              aria-hidden={!front}
              onClick={front ? undefined : () => pick(i)}
              onAnimationEnd={(e) => {
                if (e.target === e.currentTarget) {
                  setLeaving(null);
                  setReleaseTransform(null);
                }
              }}
              className={cx(
                'absolute inset-0 rounded-[30px] bg-surface p-2 shadow-pop ring-1 ring-ink/[0.06] will-change-transform',
                draggingFront ? 'transition-none cursor-grabbing' : 'transition-[transform,filter] duration-700 ease-[cubic-bezier(0.2,0.8,0.2,1)]',
                front && !draggingFront && n > 1 && 'cursor-grab',
                !front && 'cursor-pointer brightness-[0.97] saturate-[0.8] hover:brightness-100',
                leaving === i && 'pointer-events-none animate-[deck-out_0.95s_cubic-bezier(0.3,0.7,0.2,1)_both]',
              )}
              style={cardStyle}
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
                <Link to={`/h/${host.handle}`} viewTransition draggable={false} className="absolute inset-0 rounded-[30px] focus-visible:outline-offset-4">
                  <span className="sr-only">View {host.name}</span>
                </Link>
              )}
            </div>
          );
        })}
      </div>

      {n > 1 && (
        <div className="mt-8 sm:mt-10">
          <div className="flex items-center gap-3">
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
              className="press hidden size-10 place-items-center rounded-full border border-line-strong text-ink-2 hover:border-ink hover:text-ink sm:grid"
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => pick(active + 1)}
              aria-label="Next host"
              className="press hidden size-10 place-items-center rounded-full bg-ink text-paper hover:bg-ink-2 sm:grid"
            >
              <ArrowRight className="size-4" aria-hidden="true" />
            </button>
          </div>
          <p
            aria-hidden="true"
            className={cx(
              'mt-1 text-center text-[11px] font-medium text-ink-3 transition-opacity duration-300 sm:hidden',
              tookOver ? 'opacity-0' : 'opacity-100',
            )}
          >
            Swipe cards to browse hosts
          </p>
        </div>
      )}
      <p className="sr-only" aria-live={autoplay ? 'off' : 'polite'}>
        Showing {hosts[active]?.name}
      </p>
    </section>
  );
}

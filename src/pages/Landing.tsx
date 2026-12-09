import { useQueries } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { HostDeck } from '../components/landing/HostDeck';
import { PublicHeader } from '../components/layout/PublicHeader';
import { ButtonLink } from '../components/ui/Button';
import { Logo } from '../components/ui/Logo';
import { Skeleton } from '../components/ui/Spinner';
import { api, DEMO_MODE } from '../lib/backend';
import { SEED_HOST_HANDLES } from '../lib/backend/seed';
import { cx } from '../lib/cx';
import { useReducedMotion } from '../lib/useReducedMotion';

const JOURNEY = ['Create', 'Discover', 'Book', 'Pay', 'Attend', 'Connect'];

const WORDS = ['classes', 'run clubs', 'workshops', 'events', 'studios'];

/** Headline word that slides through the kinds of things people host. Static under reduced motion. */
function RotatingWord() {
  const reducedMotion = useReducedMotion();
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (reducedMotion) return;
    const id = window.setInterval(() => setIndex((i) => (i + 1) % WORDS.length), 2400);
    return () => window.clearInterval(id);
  }, [reducedMotion]);
  // The slot eases to each word's width, so the rest of the line glides rather than jumps.
  const refs = useRef<Array<HTMLSpanElement | null>>([]);
  const [width, setWidth] = useState<number>();
  // Re-measure whenever the word's own box changes: the display font arriving after first paint,
  // or the clamp()ed font size changing with the window. (fonts.ready alone can resolve before the font is even requested.)
  useLayoutEffect(() => {
    const el = refs.current[index];
    if (!el) return;
    const measure = () => setWidth(el.getBoundingClientRect().width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [index]);
  const prev = (index - 1 + WORDS.length) % WORDS.length;
  return (
    <span
      // Extra room on the right: tight tracking lets the last glyph overhang its measured box.
      className="-mr-[0.12em] -mb-[0.1em] inline-grid justify-items-start overflow-hidden pr-[0.12em] pb-[0.1em] align-bottom text-ember transition-[width] duration-500 ease-[cubic-bezier(0.2,0.8,0.2,1)]"
      style={{ width: width === undefined ? undefined : `calc(${width}px + 0.12em)` }}
      aria-hidden="true"
    >
      {WORDS.map((word, i) => (
        <span
          key={word}
          ref={(el) => {
            refs.current[i] = el;
          }}
          className={cx(
            'col-start-1 row-start-1 whitespace-nowrap',
            i === index
              ? 'animate-[word-in_0.6s_cubic-bezier(0.2,0.8,0.2,1)_both]'
              : i === prev && !reducedMotion
                ? 'animate-[word-out_0.45s_cubic-bezier(0.4,0,1,1)_both]'
                : 'opacity-0',
          )}
        >
          {word}
        </span>
      ))}
    </span>
  );
}

const POINTS = [
  {
    title: 'Join on Monday, host on Saturday',
    body: 'The same login works whether you’re joining a class or running one. Your personal account and the hosts you work with stay separate.',
  },
  {
    title: 'Made for small operators',
    body: 'Solo instructors, studios, run clubs and charities. Set up a host page in a couple of minutes, with events, classes or both under one name.',
  },
  {
    title: 'Your team, on your terms',
    body: 'Invite people by email. They only get access after they accept, and you can suspend or remove it whenever you need to.',
  },
];

export default function Landing() {
  const posters = useQueries({
    queries: SEED_HOST_HANDLES.map((handle) => ({
      queryKey: ['public-host', handle],
      queryFn: () => api.getPublicHost(handle),
      retry: false,
    })),
  });

  return (
    <div className="min-h-dvh overflow-x-clip">
      <PublicHeader />
      <main id="main">
        <section className="mx-auto grid max-w-6xl gap-14 px-4 pt-8 pb-20 sm:px-6 lg:grid-cols-[1.15fr_0.85fr] lg:items-center lg:pt-14 lg:pb-28">
          <div className="animate-rise">
            <p className="eyebrow">Events and classes, one platform</p>
            <h1 className="mt-6 text-[clamp(2.9rem,7.2vw,5.6rem)] leading-[0.94] font-semibold tracking-[-0.045em]">
              <span className="sr-only">Where classes and events find their people.</span>
              <span aria-hidden="true">Where</span>
              <br aria-hidden="true" />
              <RotatingWord />
              <span aria-hidden="true"> find</span>
              <br aria-hidden="true" />
              <span aria-hidden="true">their people.</span>
            </h1>
            <p className="mt-6 max-w-xl text-lg leading-relaxed text-ink-2">
              Joinio gives studios, clubs, charities and independent organisers one tidy place to run their classes and events, and gives
              everyone else one account to join them.
            </p>
            <div className="mt-9 flex flex-wrap gap-3">
              <ButtonLink to="/signup" size="lg">
                Create an account
              </ButtonLink>
              <ButtonLink to={`/signup?next=${encodeURIComponent('/hosts/new')}`} size="lg" variant="secondary">
                Set up a host page
                <ArrowRight className="size-4" aria-hidden="true" />
              </ButtonLink>
            </div>
          </div>

          <div className="animate-[rise_0.7s_cubic-bezier(0.2,0.8,0.2,1)_0.15s_both]">
            {/* A sample host can disappear (e.g. its Owner changes its address), so show whichever loaded
                rather than waiting forever for all of them. */}
            {posters.some((q) => q.isPending) ? (
              <div className="mx-auto w-full max-w-[440px]" aria-hidden="true">
                <Skeleton className="mx-auto aspect-[4/5] w-[80%] !rounded-[30px] sm:w-[86%]" />
                <Skeleton className="mt-10 h-10 w-full" />
              </div>
            ) : posters.some((q) => q.data) ? (
              <HostDeck hosts={posters.flatMap((q) => (q.data ? [q.data] : []))} />
            ) : null}
          </div>
        </section>

        <section className="overflow-hidden bg-ink text-paper">
          <div className="mx-auto max-w-6xl px-4 pt-16 sm:px-6 sm:pt-24">
            <p className="eyebrow !text-paper/55">The whole journey</p>
            <ol className="sr-only">
              {JOURNEY.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </div>
          <div
            aria-hidden="true"
            className="group/marquee mt-2 overflow-hidden [mask-image:linear-gradient(90deg,transparent,black_6%,black_94%,transparent)]"
          >
            <div className="flex w-max animate-[marquee_32s_linear_infinite] font-display text-[clamp(3rem,9vw,7.5rem)] leading-[1.1] font-semibold tracking-[-0.045em] group-hover/marquee:[animation-play-state:paused]">
              {[0, 1].map((copy) => (
                <div key={copy} className="flex shrink-0 items-center">
                  {JOURNEY.map((step, i) => (
                    <span key={step} className="flex items-center">
                      <span className={cx('px-[0.3em]', i % 2 === 1 && 'text-transparent [-webkit-text-stroke:1.5px_var(--color-paper)]')}>{step}</span>
                      <ArrowRight className="size-[0.42em] text-ember" strokeWidth={2.5} />
                    </span>
                  ))}
                </div>
              ))}
            </div>
          </div>
          <div className="mx-auto max-w-6xl px-4 pb-16 sm:px-6 sm:pb-24">
            <p className="mt-4 max-w-xl text-[17px] leading-relaxed text-paper/70">
              That’s the journey Joinio is built around, from setting up an activity to the regulars who keep coming back.
            </p>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 py-20 sm:px-6 sm:py-28">
          <h2 className="reveal max-w-2xl text-4xl sm:text-[52px]">One account. Every side of it.</h2>
          <div className="mt-14 grid gap-12 md:grid-cols-3 md:gap-10">
            {POINTS.map((point, i) => (
              <div key={point.title} className="reveal border-t border-ink pt-5" style={{ animationRangeStart: `entry ${i * 8}%` }}>
                <p className="font-display text-sm font-semibold text-ember-strong tabular-nums">0{i + 1}</p>
                <h3 className="mt-3 text-[22px]">{point.title}</h3>
                <p className="mt-3 text-ink-2">{point.body}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 pb-24 sm:px-6">
          <div className="reveal relative flex flex-col items-start gap-8 overflow-hidden rounded-[32px] bg-ember px-6 py-12 text-white sm:px-12 sm:py-16 md:flex-row md:items-end md:justify-between">
            {/* The logo's two circles, oversized and faint, so the block carries the brand without another image. */}
            <svg viewBox="0 0 34 22" aria-hidden="true" className="pointer-events-none absolute -top-10 -right-16 h-64 w-auto opacity-[0.14] sm:h-80">
              <circle cx="11" cy="11" r="9.5" fill="var(--color-ink)" />
              <circle cx="23" cy="11" r="9.5" fill="white" />
            </svg>
            <h2 className="relative max-w-lg text-4xl sm:text-5xl">Run something? Give it a home.</h2>
            <ButtonLink to={`/signup?next=${encodeURIComponent('/hosts/new')}`} size="lg" variant="primary" className="relative">
              Set up a host page
              <ArrowRight className="size-4" aria-hidden="true" />
            </ButtonLink>
          </div>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-8 text-sm text-ink-3 sm:px-6">
          <Logo />
          <p>
            © 2026 Joinio{DEMO_MODE && <span> · Demo build with sample data</span>}
          </p>
        </div>
      </footer>
    </div>
  );
}

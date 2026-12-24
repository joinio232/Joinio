import { useEffect } from 'react';

const MIN_TOTAL_MS = 1350;
const MIN_POST_MOUNT_MS = 650;
const FONT_MAX_WAIT_MS = 1200;
const EXIT_DURATION_MS = 380;

/**
 * Coordinates the exit of the pre-paint #joinio-splash shell in index.html once React
 * has mounted and webfonts have settled (with strict timeout caps and instant skip on click/key).
 */
export function SplashController() {
  useEffect(() => {
    const el = document.getElementById('joinio-splash');
    if (!el) return;

    let dismissed = false;
    let removeTimer: number | undefined;
    let holdTimer: number | undefined;

    const dismiss = () => {
      if (dismissed) return;
      dismissed = true;
      window.clearTimeout(holdTimer);
      el.setAttribute('aria-hidden', 'true');
      el.classList.add('is-exiting');
      const cleanup = () => el.remove();
      el.addEventListener('transitionend', cleanup, { once: true });
      removeTimer = window.setTimeout(cleanup, EXIT_DURATION_MS + 80);
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter') dismiss();
    };
    el.addEventListener('click', dismiss, { once: true });
    window.addEventListener('keydown', onKey, { once: true });

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const minWait = reducedMotion
      ? 260
      : Math.max(MIN_POST_MOUNT_MS, MIN_TOTAL_MS - performance.now());

    const fontReady =
      document.fonts && typeof document.fonts.ready?.then === 'function'
        ? Promise.race([
            document.fonts.ready.catch(() => undefined),
            new Promise((resolve) => window.setTimeout(resolve, FONT_MAX_WAIT_MS)),
          ])
        : Promise.resolve();

    const minDelay = new Promise((resolve) => {
      holdTimer = window.setTimeout(resolve, minWait);
    });

    void Promise.all([fontReady, minDelay]).then(dismiss);

    return () => {
      window.clearTimeout(holdTimer);
      window.clearTimeout(removeTimer);
      el.removeEventListener('click', dismiss);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  return null;
}

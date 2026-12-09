import { cx } from '../../lib/cx';

/** Loader built from the logo: two circles turning and drifting together. Inherits the text colour. */
export function Spinner({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cx('animate-[spin_1.1s_linear_infinite]', className)} aria-hidden="true">
      <circle cx="7" cy="12" r="4.5" fill="currentColor" className="animate-[join-a_1.1s_ease-in-out_infinite]" />
      <circle cx="17" cy="12" r="4.5" fill="currentColor" opacity="0.45" className="animate-[join-b_1.1s_ease-in-out_infinite]" />
    </svg>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('shimmer rounded-lg', className)} aria-hidden="true" />;
}

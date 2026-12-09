import { Link } from 'react-router';
import { cx } from '../../lib/cx';

/**
 * Two overlapping circles: a person joining something. Brand mark PROPOSAL.
 * Inside a `group` (the Logo link), the circles draw together on hover, the mark's one piece of motion.
 */
export function LogoMark({ className, inverse = false }: { className?: string; inverse?: boolean }) {
  return (
    <svg viewBox="0 0 34 22" className={cx('overflow-visible', className)} aria-hidden="true">
      <circle
        cx="11"
        cy="11"
        r="9.5"
        fill={inverse ? 'var(--color-paper)' : 'var(--color-ink)'}
        className="transition-[translate] duration-500 ease-spring group-hover:translate-x-[1.5px]"
      />
      <circle
        cx="23"
        cy="11"
        r="9.5"
        fill="var(--color-ember)"
        stroke={inverse ? 'var(--color-ink)' : 'var(--color-paper)'}
        strokeWidth="2.5"
        className="transition-[translate] duration-500 ease-spring group-hover:-translate-x-[3px]"
      />
    </svg>
  );
}

export function Logo({ to = '/', inverse = false, className }: { to?: string; inverse?: boolean; className?: string }) {
  return (
    <Link to={to} className={cx('group inline-flex shrink-0 items-center gap-2 rounded-lg', inverse ? 'text-paper' : 'text-ink', className)} aria-label="Joinio home">
      <LogoMark className="h-[22px] w-auto" inverse={inverse} />
      <span className="font-display text-[23px] leading-none font-bold tracking-[-0.045em]">joinio</span>
    </Link>
  );
}

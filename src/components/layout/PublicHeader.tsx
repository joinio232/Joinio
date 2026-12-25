import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router';
import { useAuth } from '../../auth/AuthProvider';
import { cx } from '../../lib/cx';
import { useScrolled } from '../../lib/useScrolled';
import { ButtonLink } from '../ui/Button';
import { Logo } from '../ui/Logo';
import { AppHeader, SkipLink } from './AppShell';

/**
 * Header for public pages (landing, explore, host pages, invitations, 404).
 * Signed in: the same header as the app, so the active context never disappears.
 * Signed out: a full-width bar at the top of the page that draws in to a floating pill once content
 * scrolls under it, so the page (and the photos on it) stays visible around the navigation.
 * The header's own height never changes, so nothing below it shifts while it morphs.
 */
export function PublicHeader({ next }: { next?: string }) {
  const { user } = useAuth();
  const scrolled = useScrolled();

  if (user) {
    return (
      <>
        <SkipLink />
        <AppHeader />
      </>
    );
  }

  const nextParam = next ? `?next=${encodeURIComponent(next)}` : '';
  return (
    <>
      <SkipLink />
      <header className="vt-header pointer-events-none sticky top-0 z-40 flex h-[72px] items-center px-2 sm:px-4 print:hidden">
        {/* Content softens as it passes under the header (a blur that eases off downwards), so nothing collides
            with the pill. Blur rather than a paper-coloured fade, so it suits light and dark sections alike. */}
        <div
          aria-hidden="true"
          className={cx(
            'absolute inset-x-0 top-0 h-20 backdrop-blur-md transition-opacity duration-500 [mask-image:linear-gradient(to_bottom,black_45%,transparent)]',
            scrolled ? 'opacity-100' : 'opacity-0',
          )}
        />
        <div
          className={cx(
            // 70rem + the outer padding lines the logo up with the page's max-w-6xl content at rest.
            'pointer-events-auto relative mx-auto flex w-full items-center gap-3 rounded-[28px] border',
            'transition-[max-width,height,padding,background-color,border-color,box-shadow] duration-500 ease-settle',
            scrolled ? 'h-14 max-w-3xl border-line bg-surface pr-2.5 pl-4 shadow-lift' : 'h-[72px] max-w-[70rem] border-transparent px-2',
          )}
        >
          <Logo to="/" />
          <nav aria-label="Main" className="ml-auto flex items-center gap-1 sm:gap-2">
            <Link
              to="/explore"
              viewTransition
              className="press rounded-full px-3 py-2 text-sm font-medium text-ink-2 hover:bg-ink/[0.06] hover:text-ink"
            >
              Explore
            </Link>
            <Link
              to={`/signup?next=${encodeURIComponent('/hosts/new')}`}
              className="press rounded-full px-3 py-2 text-sm font-medium text-ink-2 hover:bg-ink/[0.06] hover:text-ink max-sm:hidden"
            >
              Start hosting
            </Link>
            <span className="mx-1 h-5 w-px bg-line max-sm:hidden" aria-hidden="true" />
            <ButtonLink to={`/signin${nextParam}`} variant="ghost" size="sm">
              Sign in
            </ButtonLink>
            <ButtonLink to={`/signup${nextParam}`} variant="primary" size="sm" className="group/cta">
              Create account
              <ArrowRight
                className="-mr-1 hidden size-3.5 transition-[translate] duration-300 ease-spring group-hover/cta:translate-x-0.5 sm:block"
                aria-hidden="true"
              />
            </ButtonLink>
          </nav>
        </div>
      </header>
    </>
  );
}

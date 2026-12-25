import { Compass, Mail } from 'lucide-react';
import { Link, Outlet, useMatch } from 'react-router';
import { useDisplayedHostColor } from '../../lib/colorPreview';
import { cx } from '../../lib/cx';
import { hostVars } from '../../lib/hostColors';
import { useMyHosts, useMyInvitations } from '../../lib/queries';
import { useScrolled } from '../../lib/useScrolled';
import { Logo } from '../ui/Logo';
import { ContextSwitcher } from './ContextSwitcher';
import { NotificationsBell } from './NotificationsBell';
import { UserMenu } from './UserMenu';

export function SkipLink() {
  return (
    <a
      href="#main"
      className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[70] focus:rounded-full focus:bg-ink focus:px-4 focus:py-2 focus:text-sm focus:text-paper"
    >
      Skip to content
    </a>
  );
}

/** Lifts a sticky header off the page once content scrolls under it. */
export const HEADER_SCROLLED_SHADOW = 'shadow-[0_10px_30px_-18px_rgba(23,21,15,0.35)]';

/** The host whose workspace is open (/manage/:handle), if the user is an active member of it. */
function useActiveHost() {
  const match = useMatch('/manage/:handle/*');
  const { data: hosts } = useMyHosts();
  return match ? hosts?.find((h) => h.status === 'active' && h.host.handle === match.params.handle)?.host : undefined;
}

/**
 * Signed-in header, used on every page a signed-in person sees (app and public pages alike), so
 * who they are acting as is always visible. A host-coloured rule runs across the top while acting for a host.
 */
export function AppHeader() {
  const { data: invitations = [] } = useMyInvitations();
  const activeHost = useActiveHost();
  const color = useDisplayedHostColor(activeHost?.id, activeHost?.color);
  const scrolled = useScrolled();

  return (
    <header
      className={cx('vt-header sticky top-0 z-40 border-b border-line bg-paper transition-shadow duration-300 print:hidden', scrolled && HEADER_SCROLLED_SHADOW)}
      style={color ? hostVars(color) : undefined}
    >
      {/* Entering a host's workspace draws its colour across the top, so the change of context is felt as well as read. */}
      <div className="h-[3px]" aria-hidden="true">
        {activeHost && (
          <div key={activeHost.id} className="h-full origin-left animate-[progress_0.7s_var(--ease-settle)_both] bg-[var(--host)] transition-colors duration-500" />
        )}
      </div>
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4 sm:gap-4 sm:px-6">
        <Logo to="/home" className="max-sm:[&>span]:hidden" />
        <span className="hidden h-6 w-px bg-line sm:block" aria-hidden="true" />
        <ContextSwitcher />
        <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
          <Link
            to="/explore"
            viewTransition
            className="press flex h-10 items-center gap-1.5 rounded-full px-3 text-sm font-medium text-ink-2 hover:bg-ink/[0.06] hover:text-ink"
          >
            <Compass className="size-[18px]" aria-hidden="true" />
            <span className="sr-only sm:not-sr-only">Explore</span>
          </Link>
          {invitations.length > 0 && (
            <Link
              to="/home#invitations"
              className="press relative flex h-10 items-center gap-2 rounded-full px-3 text-sm font-medium text-ink-2 hover:bg-ink/[0.06] hover:text-ink"
            >
              <Mail className="size-[18px]" aria-hidden="true" />
              {/* Visible from md up; on phones it still names the link for screen readers. */}
              <span className="sr-only md:not-sr-only">Invitations</span>
              {/* A new count pops in and sends out two rings, then stays still: noticeable, never nagging. */}
              <span key={invitations.length} className="relative grid h-5 min-w-5 animate-check-pop place-items-center rounded-full bg-ember px-1.5 text-[11px] font-semibold text-white">
                <span className="absolute inset-0 animate-[ping-once_1.1s_cubic-bezier(0,0,0.2,1)_0.3s_2_both] rounded-full bg-ember" aria-hidden="true" />
                <span className="relative">{invitations.length}</span>
              </span>
              <span className="sr-only">pending</span>
            </Link>
          )}
          <NotificationsBell />
          <UserMenu />
        </div>
      </div>
    </header>
  );
}

/** Signed-in chrome for the app's own pages. */
export function AppShell() {
  const activeHost = useActiveHost();
  const color = useDisplayedHostColor(activeHost?.id, activeHost?.color);

  return (
    <div className="flex min-h-dvh flex-col" style={color ? hostVars(color) : undefined}>
      <SkipLink />
      <AppHeader />
      <main id="main" className="flex-1">
        <Outlet />
      </main>
    </div>
  );
}

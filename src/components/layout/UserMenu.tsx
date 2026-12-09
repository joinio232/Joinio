import { LogOut, UserRound } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useAuth } from '../../auth/AuthProvider';
import { UserAvatar } from '../ui/Avatar';
import { useToast } from '../ui/Toast';
import { usePopover } from '../ui/usePopover';

export function UserMenu() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const pop = usePopover();
  const panelId = useId();
  const { pathname } = useLocation();
  const [signingOut, setSigningOut] = useState(false);
  const close = pop.close;

  useEffect(() => close(), [pathname, close]);

  if (!user) return null;

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await signOut();
      navigate('/', { replace: true });
      toast.info('You’ve signed out.');
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <div ref={pop.rootRef} className="relative">
      <button
        ref={pop.triggerRef}
        type="button"
        onClick={pop.toggle}
        aria-expanded={pop.open}
        aria-controls={panelId}
        className="press grid size-10 place-items-center rounded-full hover:ring-4 hover:ring-ink/[0.06]"
      >
        <UserAvatar name={user.fullName} avatarUrl={user.avatarUrl} size="md" />
        <span className="sr-only">Account menu</span>
      </button>
      {pop.open && (
        <div id={panelId} className="absolute top-full right-0 z-50 mt-2 w-64 origin-top-right animate-pop rounded-2xl border border-line bg-surface p-2 shadow-pop">
          <div className="px-2.5 pt-1.5 pb-2.5">
            <p className="truncate text-sm font-semibold">{user.fullName}</p>
            <p className="truncate text-xs text-ink-3">{user.email}</p>
          </div>
          <div className="border-t border-line pt-1.5">
            <Link to="/account" className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm hover:bg-paper">
              <UserRound className="size-4 text-ink-3" aria-hidden="true" />
              Account settings
            </Link>
            <button
              type="button"
              onClick={handleSignOut}
              disabled={signingOut}
              className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm hover:bg-paper disabled:opacity-60"
            >
              <LogOut className="size-4 text-ink-3" aria-hidden="true" />
              {signingOut ? 'Signing out…' : 'Sign out'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

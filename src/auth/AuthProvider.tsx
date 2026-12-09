import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { api, type SessionUser } from '../lib/backend';
import type { SignInInput, SignUpInput } from '../lib/backend/mockBackend';

interface AuthContextValue {
  user: SessionUser | null;
  signIn: (input: SignInInput) => Promise<SessionUser>;
  signUp: (input: SignUpInput) => Promise<SessionUser>;
  signOut: () => Promise<void>;
  /** Re-read the session after profile changes or password-reset sign-in. */
  refresh: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<SessionUser | null>(() => api.currentUser());

  const refresh = useCallback(() => setUser(api.currentUser()), []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      refresh,
      signIn: async (input) => {
        const next = await api.signIn(input);
        queryClient.clear();
        setUser(next);
        return next;
      },
      signUp: async (input) => {
        const next = await api.signUp(input);
        queryClient.clear();
        setUser(next);
        return next;
      },
      signOut: async () => {
        await api.signOut();
        queryClient.clear();
        setUser(null);
      },
    }),
    [user, refresh, queryClient],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const location = useLocation();
  if (!user) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/signin?next=${next}`} replace />;
  }
  return <>{children}</>;
}

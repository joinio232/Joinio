import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Outlet } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { appRoutes, ScrollToTop } from './App';
import { AuthProvider } from './auth/AuthProvider';
import { DemoInbox } from './components/DemoInbox';
import { SplashController } from './components/ui/SplashScreen';
import { Spinner } from './components/ui/Spinner';
import { ToastProvider } from './components/ui/Toast';
import { ApiError, isApiError } from './lib/backend';
import './index.css';

/**
 * Permissions can change while someone has the app open. When the server refuses a request as forbidden,
 * reload the workspace and host list, so the screen drops the controls that no longer apply.
 */
function refreshAccessAfter(error: unknown, queryKey?: readonly unknown[]) {
  if (!isApiError(error, 'forbidden') || queryKey?.[0] === 'workspace') return;
  void queryClient.invalidateQueries({ queryKey: ['workspace'] });
  void queryClient.invalidateQueries({ queryKey: ['my-hosts'] });
}

const queryClient: QueryClient = new QueryClient({
  queryCache: new QueryCache({ onError: (error, query) => refreshAccessAfter(error, query.queryKey) }),
  mutationCache: new MutationCache({ onError: (error) => refreshAccessAfter(error) }),
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      staleTime: 15_000,
      // Permission and validation errors are final answers; don't retry them.
      retry: (count, error) => !(error instanceof ApiError) && count < 2,
    },
  },
});

function Root() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <ToastProvider>
          <SplashController />
          <ScrollToTop />
          <Outlet />
          <DemoInbox />
        </ToastProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}

/** Shown only on a cold start straight into a page whose code hasn't loaded yet. Fades in late, so a quick load shows nothing. */
function StartupFallback() {
  return (
    <div className="grid min-h-dvh place-items-center text-ink-3" role="status" aria-label="Loading Joinio">
      <span className="animate-[fade_0.2s_ease-out_0.4s_both]">
        <Spinner className="size-8" />
      </span>
    </div>
  );
}

// A data router (rather than <BrowserRouter>) so links can opt into the View Transitions API.
const router = createBrowserRouter([{ element: <Root />, hydrateFallbackElement: <StartupFallback />, children: appRoutes }]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);

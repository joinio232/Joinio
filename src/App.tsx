import { useLayoutEffect, type ComponentType } from 'react';
import { createRoutesFromElements, Route, useLocation } from 'react-router';
import { RequireAuth } from './auth/AuthProvider';
import { AppShell } from './components/layout/AppShell';
import Landing from './pages/Landing';
import NotFound from './pages/NotFound';
import AuthLayout from './pages/auth/AuthLayout';
import SignIn from './pages/auth/SignIn';
import SignUp from './pages/auth/SignUp';

/**
 * Loads a page's code the first time someone goes there, so the landing and sign-in pages don't carry the
 * whole app. The router waits for the code before it navigates, so links (and their view transitions)
 * behave as before.
 */
const page = (load: () => Promise<{ default: ComponentType }>) => async () => ({ Component: (await load()).default });

export function ScrollToTop() {
  const { pathname, hash } = useLocation();
  useLayoutEffect(() => {
    if (hash) {
      document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      window.scrollTo(0, 0);
    }
  }, [pathname, hash]);
  return null;
}

// Registered as data routes (see main.tsx) so links can use the View Transitions API.
export const appRoutes = createRoutesFromElements(
  <>
    <Route path="/" element={<Landing />} />
    <Route element={<AuthLayout />}>
      <Route path="/signin" element={<SignIn />} />
      <Route path="/signup" element={<SignUp />} />
      <Route path="/forgot-password" lazy={page(() => import('./pages/auth/ForgotPassword'))} />
      <Route path="/reset-password" lazy={page(() => import('./pages/auth/ResetPassword'))} />
    </Route>
    <Route path="/explore" lazy={page(() => import('./pages/public/Explore'))} />
    <Route path="/events/:eventId" lazy={page(() => import('./pages/public/EventDetail'))} />
    <Route path="/classes/:seriesId" lazy={page(() => import('./pages/public/ClassDetailPublic'))} />
    <Route path="/external/:listingId" lazy={page(() => import('./pages/public/ExternalEventDetail'))} />
    <Route path="/h/:handle" lazy={page(() => import('./pages/public/HostPublicProfile'))} />
    <Route path="/invite/:token" lazy={page(() => import('./pages/invite/InvitePage'))} />
    <Route
      element={
        <RequireAuth>
          <AppShell />
        </RequireAuth>
      }
    >
      <Route path="/home" lazy={page(() => import('./pages/personal/Home'))} />
      <Route path="/account" lazy={page(() => import('./pages/personal/Account'))} />
      <Route path="/bookings/:bookingId" lazy={page(() => import('./pages/personal/BookingConfirmation'))} />
      <Route path="/hosts/new" lazy={page(() => import('./pages/hosts/CreateHost'))} />
      <Route path="/manage/:handle" lazy={page(() => import('./pages/host/HostWorkspaceLayout'))}>
        <Route index lazy={page(() => import('./pages/host/Overview'))} />
        <Route path="events" lazy={page(() => import('./pages/host/Events'))} />
        <Route path="events/new" lazy={page(() => import('./pages/host/EventEditor'))} />
        <Route path="events/:eventId" lazy={page(() => import('./pages/host/EventEditor'))} />
        <Route path="classes" lazy={page(() => import('./pages/host/Classes'))} />
        <Route path="classes/new" lazy={page(() => import('./pages/host/ClassDetail'))} />
        <Route path="classes/:seriesId" lazy={page(() => import('./pages/host/ClassDetail'))} />
        <Route path="schedule" lazy={page(() => import('./pages/host/Schedule'))} />
        <Route path="bookings" lazy={page(() => import('./pages/host/Bookings'))} />
        <Route path="restrictions" lazy={page(() => import('./pages/host/Restrictions'))} />
        <Route path="reports" lazy={page(() => import('./pages/host/Reports'))} />
        <Route path="payments" lazy={page(() => import('./pages/host/Payments'))} />
        <Route path="discounts" lazy={page(() => import('./pages/host/Discounts'))} />
        <Route path="profile" lazy={page(() => import('./pages/host/ProfileEditor'))} />
        <Route path="team" lazy={page(() => import('./pages/host/Team'))} />
        <Route path="settings" lazy={page(() => import('./pages/host/Settings'))} />
      </Route>
    </Route>
    <Route path="*" element={<NotFound />} />
  </>,
);

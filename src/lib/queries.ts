import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useOutletContext } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { api, type CategoryScope, type DiscoveryFilters, type HostBookingsFilter, type Workspace } from './backend';

export function useMyHosts() {
  const { user } = useAuth();
  return useQuery({ queryKey: ['my-hosts', user?.id], queryFn: () => api.listMyHosts(), enabled: !!user });
}

export function useMyInvitations() {
  const { user } = useAuth();
  return useQuery({ queryKey: ['my-invitations', user?.id], queryFn: () => api.listMyInvitations(), enabled: !!user });
}

export function useCategories(scope?: CategoryScope) {
  return useQuery({ queryKey: ['categories', scope ?? 'all'], queryFn: () => api.listCategories(scope) });
}

export function useHostEvents(hostId: string) {
  return useQuery({ queryKey: ['host-events', hostId], queryFn: () => api.listHostEvents(hostId), enabled: !!hostId });
}

export function useHostEvent(hostId: string, eventId: string | undefined) {
  return useQuery({
    queryKey: ['host-event', hostId, eventId],
    queryFn: () => api.getHostEvent(hostId, eventId!),
    enabled: !!hostId && !!eventId,
  });
}

export function useHostClassSeries(hostId: string) {
  return useQuery({
    queryKey: ['host-class-series', hostId],
    queryFn: () => api.listHostClassSeries(hostId),
    enabled: !!hostId,
  });
}

export function useHostClassSeriesDetail(hostId: string, seriesId: string | undefined) {
  return useQuery({
    queryKey: ['host-class-series-detail', hostId, seriesId],
    queryFn: () => api.getHostClassSeries(hostId, seriesId!),
    enabled: !!hostId && !!seriesId,
  });
}

export function useHostSchedule(hostId: string) {
  return useQuery({
    queryKey: ['host-schedule', hostId],
    queryFn: () => api.listHostSchedule(hostId),
    enabled: !!hostId,
  });
}

export function usePublicHostSchedule(handle: string) {
  return useQuery({
    queryKey: ['public-host-schedule', handle],
    queryFn: () => api.listPublicHostSchedule(handle),
    enabled: !!handle,
  });
}

export function useDiscoveryFacets() {
  return useQuery({
    queryKey: ['discovery-facets'],
    queryFn: () => api.listDiscoveryFacets(),
  });
}

export function usePublicDiscovery(filters: DiscoveryFilters) {
  return useQuery({
    queryKey: ['public-discovery', filters],
    queryFn: () => api.listPublicDiscovery(filters),
  });
}

export function usePublicEvent(eventId: string | undefined) {
  return useQuery({
    queryKey: ['public-event', eventId],
    queryFn: () => api.getPublicEvent(eventId!),
    enabled: !!eventId,
  });
}

export function usePublicClassSeries(seriesId: string | undefined) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['public-class-series', seriesId, user?.id ?? 'anon'],
    queryFn: () => api.getPublicClassSeries(seriesId!),
    enabled: !!seriesId,
  });
}

export function useMyEligibleClassPasses(seriesId: string | undefined, acceptsClassPass: boolean) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['eligible-class-passes', seriesId, user?.id],
    queryFn: () => api.listMyEligibleClassPasses(seriesId!),
    enabled: !!seriesId && !!user && acceptsClassPass,
  });
}

export function usePublicExternalEvent(listingId: string | undefined) {
  return useQuery({
    queryKey: ['public-external-event', listingId],
    queryFn: () => api.getPublicExternalEvent(listingId!),
    enabled: !!listingId,
  });
}

export function useHostFollowStatus(handle: string | undefined) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['host-follow', handle, user?.id ?? 'anon'],
    queryFn: () => api.getHostFollowStatus(handle!),
    enabled: !!handle,
  });
}

export function useMyFollowedHosts() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['my-followed-hosts', user?.id],
    queryFn: () => api.listMyFollowedHosts(),
    enabled: !!user,
  });
}

export function useMyBookings() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['my-bookings', user?.id],
    queryFn: () => api.listMyBookings(),
    enabled: !!user,
  });
}

export function useMyTransactions() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['my-transactions', user?.id],
    queryFn: () => api.listMyTransactions(),
    enabled: !!user,
  });
}

export function useMyBooking(bookingId: string | undefined) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['my-booking', bookingId, user?.id],
    queryFn: () => api.getMyBooking(bookingId!),
    enabled: !!bookingId && !!user,
  });
}

export function useBookingManualInstructions(bookingId: string | undefined, enabled: boolean) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['booking-manual-instructions', bookingId, user?.id],
    queryFn: () => api.getBookingManualPaymentInstructions(bookingId!),
    enabled: !!bookingId && !!user && enabled,
  });
}

export function useHostPaymentAccount(hostId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['host-payment-account', hostId],
    queryFn: () => api.getHostPaymentAccount(hostId),
    enabled: !!hostId && enabled,
  });
}

export function useHostPayments(hostId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['host-payments', hostId],
    queryFn: () => api.listHostPayments(hostId),
    enabled: !!hostId && enabled,
  });
}

export function useHostOfflineFees(hostId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['host-offline-fees', hostId],
    queryFn: () => api.listHostOfflineFees(hostId),
    enabled: !!hostId && enabled,
  });
}

export function useHostFinancialSummary(hostId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['host-financial-summary', hostId],
    queryFn: () => api.getHostFinancialSummary(hostId),
    enabled: !!hostId && enabled,
  });
}

export function useHostRefunds(hostId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['host-refunds', hostId],
    queryFn: () => api.listHostRefunds(hostId),
    enabled: !!hostId && enabled,
  });
}

export function useHostDiscountCodes(hostId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['host-discount-codes', hostId],
    queryFn: () => api.listHostDiscountCodes(hostId),
    enabled: !!hostId && enabled,
  });
}

// ─── Module 5 Host Operations & Notifications ─────────────────────────────────

export function useHostBookings(hostId: string, filters: HostBookingsFilter, enabled: boolean) {
  return useQuery({
    queryKey: ['host-bookings', hostId, filters],
    queryFn: () => api.listHostBookings(hostId, filters),
    enabled: !!hostId && enabled,
  });
}

export function useHostKnownParticipants(hostId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['host-known-participants', hostId],
    queryFn: () => api.listHostKnownParticipants(hostId),
    enabled: !!hostId && enabled,
  });
}

export function useHostRestrictions(hostId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['host-restrictions', hostId],
    queryFn: () => api.listHostRestrictions(hostId),
    enabled: !!hostId && enabled,
  });
}

export function useHostNoShowPolicies(hostId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['host-no-show-policies', hostId],
    queryFn: () => api.listHostNoShowPolicies(hostId),
    enabled: !!hostId && enabled,
  });
}

export function useHostClassPasses(hostId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['host-class-passes', hostId],
    queryFn: () => api.listHostClassPasses(hostId),
    enabled: !!hostId && enabled,
  });
}

export function useHostOperationalReport(hostId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['host-operational-report', hostId],
    queryFn: () => api.getHostOperationalReport(hostId),
    enabled: !!hostId && enabled,
  });
}

export function useMyNotifications() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['my-notifications', user?.id],
    queryFn: () => api.listMyNotifications(),
    enabled: !!user,
  });
}

/** Mutations here touch several views (hosts, events, classes, team, public page), so refresh everything. */
export function useRefreshAll() {
  const queryClient = useQueryClient();
  return useCallback(() => queryClient.invalidateQueries(), [queryClient]);
}

export function useWorkspace() {
  return useOutletContext<Workspace>();
}

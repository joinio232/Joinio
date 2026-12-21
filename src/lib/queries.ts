import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useOutletContext } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { api, type CategoryScope, type Workspace } from './backend';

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

/** Mutations here touch several views (hosts, events, classes, team, public page), so refresh everything. */
export function useRefreshAll() {
  const queryClient = useQueryClient();
  return useCallback(() => queryClient.invalidateQueries(), [queryClient]);
}

export function useWorkspace() {
  return useOutletContext<Workspace>();
}

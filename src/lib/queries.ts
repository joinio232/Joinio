import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useOutletContext } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { api, type Workspace } from './backend';

export function useMyHosts() {
  const { user } = useAuth();
  return useQuery({ queryKey: ['my-hosts', user?.id], queryFn: () => api.listMyHosts(), enabled: !!user });
}

export function useMyInvitations() {
  const { user } = useAuth();
  return useQuery({ queryKey: ['my-invitations', user?.id], queryFn: () => api.listMyInvitations(), enabled: !!user });
}

/** Mutations here touch several views (hosts, team, public page), so refresh everything. */
export function useRefreshAll() {
  const queryClient = useQueryClient();
  return useCallback(() => queryClient.invalidateQueries(), [queryClient]);
}

export function useWorkspace() {
  return useOutletContext<Workspace>();
}

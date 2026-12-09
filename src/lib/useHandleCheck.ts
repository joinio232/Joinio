import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from './backend';

function useDebounced<T>(value: T, ms = 350): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

export type HandleStatus =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'available' }
  | { state: 'unavailable'; reason: string };

/** Live "is this public address free?" check. `currentHandle` is treated as available (editing your own host). */
export function useHandleCheck(handle: string, options: { exceptHostId?: string; currentHandle?: string } = {}): HandleStatus {
  const debounced = useDebounced(handle);
  const unchanged = options.currentHandle !== undefined && handle === options.currentHandle;
  const query = useQuery({
    queryKey: ['handle-check', debounced, options.exceptHostId],
    queryFn: () => api.isHandleAvailable(debounced, options.exceptHostId),
    enabled: debounced.length > 0 && !unchanged,
    staleTime: 5_000,
  });
  if (!handle || unchanged) return { state: 'idle' };
  if (debounced !== handle || query.isFetching || !query.data) return { state: 'checking' };
  return query.data.available ? { state: 'available' } : { state: 'unavailable', reason: query.data.reason ?? 'Not available.' };
}

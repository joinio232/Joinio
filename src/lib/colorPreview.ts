import { useSyncExternalStore } from 'react';
import type { HostColor, ID } from './backend/types';

/**
 * An unsaved workspace colour being tried out in Settings. While set, the workspace chrome for that
 * host (header rule, workspace band, accents) shows it, so the Owner sees the result before saving.
 * Purely visual and local to this browser tab: nothing is stored until Settings saves.
 */
type Preview = { hostId: ID; color: HostColor } | null;

let current: Preview = null;
const listeners = new Set<() => void>();

export function setColorPreview(next: Preview) {
  if (next?.hostId === current?.hostId && next?.color === current?.color) return;
  current = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The colour to paint a host's chrome in: the preview if one is active for it, otherwise its saved colour. */
export function useDisplayedHostColor<C extends HostColor | undefined>(hostId: ID | undefined, saved: C): HostColor | C {
  const preview = useSyncExternalStore(subscribe, () => current);
  return hostId && preview?.hostId === hostId ? preview.color : saved;
}

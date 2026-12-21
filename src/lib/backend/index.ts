import { MockBackend, memoryStore, type KeyValueStore } from './mockBackend';

function browserStore(): KeyValueStore {
  try {
    const probe = '__joinio_probe__';
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    return window.localStorage;
  } catch {
    // Private browsing or blocked storage: keep the demo working in memory.
    return memoryStore();
  }
}

/** Single backend instance for the app. Replace with a Supabase-backed client later. */
export const api = new MockBackend({ store: browserStore(), latencyMs: [160, 380] });

/** Demo affordances (sample accounts, demo inbox). Set VITE_DEMO_MODE=false to hide. */
export const DEMO_MODE = import.meta.env.VITE_DEMO_MODE !== 'false';

export * from './errors';
export * from './mockBackend';
export * from './permissions';
export * from './types';

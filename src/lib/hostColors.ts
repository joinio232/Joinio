import type { CSSProperties } from 'react';
import type { HostColor } from './backend/types';

/** Workspace colours. Each `strong` value passes 4.5:1 against white text. */
export const HOST_COLOR_TOKENS: Record<HostColor, { label: string; strong: string; soft: string }> = {
  ember: { label: 'Ember', strong: '#c9401d', soft: '#fbe5dc' },
  lagoon: { label: 'Lagoon', strong: '#0e7490', soft: '#d8eef2' },
  moss: { label: 'Moss', strong: '#4d7c0f', soft: '#e6efd6' },
  plum: { label: 'Plum', strong: '#8a2f7c', soft: '#f4e1f0' },
  cobalt: { label: 'Cobalt', strong: '#2b4acb', soft: '#e1e7fb' },
  saffron: { label: 'Saffron', strong: '#9a5800', soft: '#f8eacb' },
};

/** CSS variables so any child can use `var(--host)` and `var(--host-soft)`. */
export function hostVars(color: HostColor): CSSProperties {
  const tone = HOST_COLOR_TOKENS[color] ?? HOST_COLOR_TOKENS.ember;
  return { '--host': tone.strong, '--host-soft': tone.soft } as CSSProperties;
}

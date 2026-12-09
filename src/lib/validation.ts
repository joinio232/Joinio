export const PASSWORD_MIN = 8;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function normaliseEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function isValidEmail(value: string): boolean {
  return EMAIL_RE.test(normaliseEmail(value));
}

const HANDLE_RE = /^[a-z0-9](?:[a-z0-9-]{1,28})[a-z0-9]$/;

const RESERVED_HANDLES = new Set([
  'account', 'admin', 'api', 'app', 'help', 'home', 'host', 'hosts', 'invite', 'joinio',
  'manage', 'new', 'reset-password', 'settings', 'signin', 'signup', 'support',
]);

export function validateHandle(handle: string): string | null {
  if (handle.length < 3) return 'Use at least 3 characters.';
  if (handle.length > 30) return 'Use 30 characters or fewer.';
  if (!HANDLE_RE.test(handle)) return 'Use lowercase letters, numbers and single hyphens, starting and ending with a letter or number.';
  if (handle.includes('--')) return 'Avoid double hyphens.';
  if (RESERVED_HANDLES.has(handle)) return 'That address is reserved. Try another.';
  return null;
}

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30)
    .replace(/-+$/g, '');
}

/** Returns a normalised https URL, '' for empty input, or null when invalid. */
export function normaliseUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return '';
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!url.hostname.includes('.')) return null;
    return url.toString().replace(/\/$/, '');
  } catch {
    return null;
  }
}

/** Accepts "@name", "name" or an instagram.com URL. Returns '' for empty input, null when invalid. */
export function normaliseInstagram(value: string): string | null {
  let v = value.trim();
  if (!v) return '';
  v = v.replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/^@/, '').replace(/\/.*$/, '');
  return /^[a-z0-9._]{1,30}$/i.test(v) ? v : null;
}

export function displayUrl(url: string): string {
  return url.replace(/^https?:\/\//, '').replace(/^www\./, '');
}

/**
 * Only allow same-origin, path-only redirects after sign-in.
 * Control characters and backslashes are refused anywhere: browsers drop tabs and newlines from URLs
 * and treat "\" like "/", so "/\t/evil.example" would otherwise turn into "//evil.example".
 */
export function safeNextPath(next: string | null | undefined, fallback = '/home'): string {
  // eslint-disable-next-line no-control-regex
  if (next && next.startsWith('/') && !next.startsWith('//') && !/[\u0000-\u001f\u007f\\]/.test(next)) return next;
  return fallback;
}

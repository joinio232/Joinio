/**
 * Shared helpers for Joinio Stripe Standard Connect Supabase Edge Functions (Deno runtime).
 *
 * STATUS: Scaffold only — NOT deployed or executed in this environment because no live
 * Supabase project, Stripe test secret key, or webhook signing secret is configured.
 *
 * Security & product guarantees:
 * - Standard Connect only (`Stripe-Account: acct_...`), never Custom Connect.
 * - Rejects live secret keys (`sk_live_...`) unless STRIPE_TEST_MODE_ONLY is explicitly 'false'.
 * - Never trusts client-supplied totals, fee amounts, or refund statuses.
 */

export const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, stripe-signature',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
};

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

export function requireEnv(name: string): string {
  const val = Deno.env.get(name)?.trim();
  if (!val) throw new Error(`Missing required environment secret: ${name}`);
  return val;
}

export function getStripeSecretKey(): string {
  const key = requireEnv('STRIPE_SECRET_KEY');
  const testOnly = Deno.env.get('STRIPE_TEST_MODE_ONLY') !== 'false';
  if (testOnly && !key.startsWith('sk_test_') && !key.startsWith('rk_test_')) {
    throw new Error('Only Stripe test-mode keys are permitted while STRIPE_TEST_MODE_ONLY is enabled.');
  }
  return key;
}

export function toFormBody(params: Record<string, string | number | boolean | undefined | null>): string {
  const form = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    form.append(k, String(v));
  }
  return form.toString();
}

export async function stripeApiRequest<T = Record<string, unknown>>(options: {
  path: string;
  method?: 'GET' | 'POST';
  body?: Record<string, string | number | boolean | undefined | null>;
  stripeAccountId?: string;
  idempotencyKey?: string;
}): Promise<T> {
  const secretKey = getStripeSecretKey();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${secretKey}`,
    'Stripe-Version': '2024-06-20',
  };
  if (options.stripeAccountId) headers['Stripe-Account'] = options.stripeAccountId;
  if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;

  let bodyStr: string | undefined;
  if (options.method !== 'GET' && options.body) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    bodyStr = toFormBody(options.body);
  }

  const res = await fetch(`https://api.stripe.com${options.path}`, {
    method: options.method ?? 'POST',
    headers,
    body: bodyStr,
  });
  const data = (await res.json()) as T & { error?: { message?: string } };
  if (!res.ok) {
    throw new Error(data.error?.message ?? `Stripe API error (${res.status})`);
  }
  return data;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Verifies Stripe's `Stripe-Signature` header (`t=<ts>,v1=<hex>`) using HMAC-SHA256 via Web Crypto.
 */
export async function verifyStripeSignature(
  rawBody: string,
  signatureHeader: string | null,
  webhookSecret: string,
  toleranceSec = 300,
): Promise<boolean> {
  if (!signatureHeader || !webhookSecret) return false;
  const parts = signatureHeader.split(',').map((p) => p.trim());
  const tsPart = parts.find((p) => p.startsWith('t='))?.slice(2);
  const v1Sigs = parts.filter((p) => p.startsWith('v1=')).map((p) => p.slice(3).toLowerCase());
  if (!tsPart || v1Sigs.length === 0) return false;
  const ts = Number(tsPart);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!Number.isInteger(ts) || Math.abs(nowSec - ts) > toleranceSec) return false;

  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(webhookSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, enc.encode(`${tsPart}.${rawBody}`));
  const expected = bytesToHex(new Uint8Array(mac)).toLowerCase();
  return v1Sigs.some((sig) => constantTimeEqualHex(sig, expected));
}

/**
 * Edge Function scaffold: Verified Stripe webhook receiver (service_role only).
 *
 * - Reads raw request body and verifies `Stripe-Signature` HMAC-SHA256 before parsing.
 * - Rejects live events (`livemode: true`) while `STRIPE_TEST_MODE_ONLY` is not explicitly 'false'.
 * - Delegates atomic, idempotent state changes to `public.apply_stripe_webhook_event`.
 *
 * STATUS: Scaffold only — not deployed or executed without live Supabase/Stripe credentials.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { jsonResponse, requireEnv, verifyStripeSignature } from '../_shared/stripe.ts';

Deno.serve(async (req) => {
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);

  try {
    const webhookSecret = requireEnv('STRIPE_WEBHOOK_SECRET');
    const supabaseUrl = requireEnv('SUPABASE_URL');
    const serviceKey = requireEnv('SUPABASE_SERVICE_ROLE_KEY');
    const testOnly = Deno.env.get('STRIPE_TEST_MODE_ONLY') !== 'false';

    const rawBody = await req.text();
    const sig = req.headers.get('Stripe-Signature');
    const ok = await verifyStripeSignature(rawBody, sig, webhookSecret);
    if (!ok) {
      return jsonResponse({ error: 'Invalid Stripe webhook signature.' }, 401);
    }

    const event = JSON.parse(rawBody) as {
      id: string;
      type: string;
      account?: string | null;
      api_version?: string | null;
      livemode: boolean;
    };
    if (testOnly && event.livemode) {
      return jsonResponse({ error: 'Live Stripe webhook events are rejected in test mode.' }, 403);
    }

    const adminClient = createClient(supabaseUrl, serviceKey);
    const { data, error } = await adminClient.rpc('apply_stripe_webhook_event', {
      p_stripe_event_id: event.id,
      p_event_type: event.type,
      p_stripe_account_id: event.account ?? null,
      p_api_version: event.api_version ?? null,
      p_livemode: event.livemode,
      p_payload: event,
    });
    if (error) {
      return jsonResponse({ error: error.message }, 500);
    }

    return jsonResponse({ received: true, result: data });
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : 'Internal error' }, 400);
  }
});

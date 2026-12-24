/**
 * Edge Function scaffold: Submit a Stripe refund on the Host's connected account.
 *
 * CRITICAL: Never marks `public.refunds.status = 'succeeded'` here. Stores `stripe_refund_id`
 * and transitions to `'pending_provider'`. Only a verified `refund.updated` / `charge.refunded`
 * webhook delivered to `stripe-webhook` marks a Stripe refund as `'succeeded'`.
 *
 * STATUS: Scaffold only — not deployed or executed without live Supabase/Stripe credentials.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { CORS_HEADERS, jsonResponse, requireEnv, stripeApiRequest } from '../_shared/stripe.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });

  try {
    const supabaseUrl = requireEnv('SUPABASE_URL');
    const anonKey = requireEnv('SUPABASE_ANON_KEY');
    const serviceKey = requireEnv('SUPABASE_SERVICE_ROLE_KEY');
    const authHeader = req.headers.get('Authorization') ?? '';

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const adminClient = createClient(supabaseUrl, serviceKey);

    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData.user) return jsonResponse({ error: 'Authentication required.' }, 401);

    const { refundPublicId } = (await req.json()) as { refundPublicId?: string };
    if (!refundPublicId) return jsonResponse({ error: 'refundPublicId is required.' }, 400);

    const { data: refund, error: refErr } = await adminClient
      .from('refunds')
      .select('id, public_id, host_id, payment_id, refund_method, status, amount_cents, platform_fee_refunded_cents, reason')
      .eq('public_id', refundPublicId)
      .single();

    if (refErr || !refund) return jsonResponse({ error: 'Refund record not found.' }, 404);
    const { data: hostRow } = await adminClient.from('hosts').select('id, handle').eq('id', refund.host_id).single();
    if (!hostRow?.handle) return jsonResponse({ error: 'Host not found.' }, 404);

    const { data: wsRows, error: wsErr } = await userClient.rpc('get_host_workspace', {
      p_handle: hostRow.handle,
    });
    const ws = Array.isArray(wsRows) ? wsRows[0] : wsRows;
    const permissions: string[] = Array.isArray(ws?.permissions) ? ws.permissions : [];
    if (wsErr || !permissions.includes('refunds.manage')) return jsonResponse({ error: 'Forbidden.' }, 403);
    if (refund.refund_method !== 'stripe_refund') return jsonResponse({ error: 'Not a Stripe refund.' }, 400);
    if (refund.status !== 'requested') return jsonResponse({ error: `Refund is already ${refund.status}.` }, 409);

    const { data: payment } = await adminClient
      .from('payments')
      .select('stripe_connected_account_id, stripe_payment_intent_id')
      .eq('id', refund.payment_id)
      .single();

    if (!payment?.stripe_connected_account_id || !payment.stripe_payment_intent_id) {
      return jsonResponse({ error: 'Original Stripe payment references are missing.' }, 409);
    }

    const stripeRefund = await stripeApiRequest<{ id: string; status: string }>({
      path: '/v1/refunds',
      stripeAccountId: payment.stripe_connected_account_id,
      idempotencyKey: `refund_${refund.public_id}`,
      body: {
        payment_intent: payment.stripe_payment_intent_id,
        amount: refund.amount_cents,
        refund_application_fee: refund.platform_fee_refunded_cents > 0 ? true : undefined,
        'metadata[joinio_refund_id]': refund.public_id,
      },
    });

    await adminClient
      .from('refunds')
      .update({
        status: 'pending_provider',
        stripe_refund_id: stripeRefund.id,
      })
      .eq('id', refund.id);

    return jsonResponse({ stripeRefundId: stripeRefund.id, status: 'pending_provider', providerStatus: stripeRefund.status });
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : 'Internal error' }, 500);
  }
});

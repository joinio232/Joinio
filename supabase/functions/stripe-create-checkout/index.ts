/**
 * Edge Function scaffold: Create a Stripe Checkout Session on the Host's Standard Connect account.
 *
 * - Reads authoritative `amount_due_cents`, `platform_fee_cents`, and `stripe_connected_account_id`
 *   from PostgreSQL (`public.payments`) — never trusts client totals or fee amounts.
 * - Uses `payment_intent_data[application_fee_amount]` strictly for the confirmed fixed AUD Event fee
 *   ($0 free, $0.15 <= $5.00, $0.50 > $5.00 per ticket). Zero percentage fee, zero card surcharge.
 * - Stripe processing fees are charged directly to the Host's connected account.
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
    const appBaseUrl = requireEnv('APP_BASE_URL').replace(/\/$/, '');
    const authHeader = req.headers.get('Authorization') ?? '';

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const adminClient = createClient(supabaseUrl, serviceKey);

    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData.user) return jsonResponse({ error: 'Authentication required.' }, 401);

    const { paymentPublicId } = (await req.json()) as { paymentPublicId?: string };
    if (!paymentPublicId) return jsonResponse({ error: 'paymentPublicId is required.' }, 400);

    const { data: payment, error: payErr } = await adminClient
      .from('payments')
      .select('id, public_id, host_id, user_id, booking_id, method, status, currency, amount_due_cents, platform_fee_cents, idempotency_key, stripe_connected_account_id')
      .eq('public_id', paymentPublicId)
      .single();

    if (payErr || !payment) return jsonResponse({ error: 'Payment not found.' }, 404);
    if (payment.user_id !== userData.user.id) return jsonResponse({ error: 'Forbidden.' }, 403);
    if (payment.method !== 'stripe_card') return jsonResponse({ error: 'Payment is not a Stripe card checkout.' }, 400);
    if (payment.status !== 'initiated') return jsonResponse({ error: `Payment is ${payment.status}.` }, 409);

    const { data: account } = await adminClient
      .from('host_payment_accounts')
      .select('stripe_account_id, stripe_onboarding_status, charges_enabled')
      .eq('host_id', payment.host_id)
      .single();

    if (!account?.stripe_account_id || account.stripe_onboarding_status !== 'enabled' || !account.charges_enabled) {
      return jsonResponse({ error: 'Host Stripe Standard Connect account is not ready to accept payments.' }, 409);
    }

    const { data: bookingRow } = payment.booking_id
      ? await adminClient.from('bookings').select('public_id').eq('id', payment.booking_id).single()
      : { data: null };
    const returnTarget = bookingRow?.public_id ?? String(payment.booking_id ?? payment.public_id);

    const session = await stripeApiRequest<{ id: string; url: string; payment_intent?: string }>({
      path: '/v1/checkout/sessions',
      stripeAccountId: account.stripe_account_id,
      idempotencyKey: `checkout_${payment.idempotency_key}`,
      body: {
        mode: 'payment',
        'line_items[0][quantity]': 1,
        'line_items[0][price_data][currency]': payment.currency.toLowerCase(),
        'line_items[0][price_data][unit_amount]': payment.amount_due_cents,
        'line_items[0][price_data][product_data][name]': 'Joinio Event Booking',
        'payment_intent_data[application_fee_amount]': payment.platform_fee_cents,
        'payment_intent_data[metadata][joinio_payment_id]': payment.public_id,
        'metadata[joinio_payment_id]': payment.public_id,
        success_url: `${appBaseUrl}/bookings/${returnTarget}?checkout=success`,
        cancel_url: `${appBaseUrl}/bookings/${returnTarget}?checkout=cancelled`,
      },
    });

    await adminClient
      .from('payments')
      .update({
        status: 'pending_customer_action',
        stripe_connected_account_id: account.stripe_account_id,
        stripe_checkout_session_id: session.id,
        stripe_payment_intent_id: typeof session.payment_intent === 'string' ? session.payment_intent : null,
        stripe_application_fee_cents: payment.platform_fee_cents,
      })
      .eq('id', payment.id);

    return jsonResponse({ checkoutSessionId: session.id, checkoutUrl: session.url });
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : 'Internal error' }, 500);
  }
});

/**
 * Edge Function scaffold: Stripe Standard Connect OAuth onboarding & callback.
 *
 * Uses Stripe Standard Connect (`https://connect.stripe.com/oauth/authorize`).
 * Never creates Custom Connect accounts or collects bank/KYC data on Joinio servers.
 *
 * Required secrets:
 * - SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY
 * - STRIPE_SECRET_KEY (sk_test_... in test mode), STRIPE_CONNECT_CLIENT_ID
 * - APP_BASE_URL
 *
 * STATUS: Scaffold only — not deployed or executed without live Supabase/Stripe credentials.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { CORS_HEADERS, getStripeSecretKey, jsonResponse, requireEnv } from '../_shared/stripe.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });

  try {
    const supabaseUrl = requireEnv('SUPABASE_URL');
    const serviceKey = requireEnv('SUPABASE_SERVICE_ROLE_KEY');
    const anonKey = requireEnv('SUPABASE_ANON_KEY');
    const clientId = requireEnv('STRIPE_CONNECT_CLIENT_ID');
    const appBaseUrl = requireEnv('APP_BASE_URL').replace(/\/$/, '');
    const authHeader = req.headers.get('Authorization') ?? '';

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const adminClient = createClient(supabaseUrl, serviceKey);

    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData.user) return jsonResponse({ error: 'Authentication required.' }, 401);

    const body = (await req.json()) as { action: 'start' | 'exchange'; hostId: number; code?: string; state?: string; hostHandle?: string };

    // Resolve host handle and verify caller holds singleton 'payments.settings' via existing public.get_host_workspace RPC.
    const { data: hostRow } = await adminClient.from('hosts').select('id, handle').eq('id', body.hostId).single();
    if (!hostRow?.handle) return jsonResponse({ error: 'Host not found.' }, 404);

    const { data: wsRows, error: wsErr } = await userClient.rpc('get_host_workspace', {
      p_handle: hostRow.handle,
    });
    const ws = Array.isArray(wsRows) ? wsRows[0] : wsRows;
    const permissions: string[] = Array.isArray(ws?.permissions) ? ws.permissions : [];
    if (wsErr || !permissions.includes('payments.settings')) {
      return jsonResponse({ error: 'You do not have Stripe payment settings permission for this host.' }, 403);
    }

    if (body.action === 'start') {
      const state = crypto.randomUUID();
      const redirectUri = `${appBaseUrl}/manage/${encodeURIComponent(body.hostHandle ?? '')}/payments?stripe_oauth=1`;
      const authorizeUrl = new URL('https://connect.stripe.com/oauth/authorize');
      authorizeUrl.searchParams.set('response_type', 'code');
      authorizeUrl.searchParams.set('client_id', clientId);
      authorizeUrl.searchParams.set('scope', 'read_write');
      authorizeUrl.searchParams.set('redirect_uri', redirectUri);
      authorizeUrl.searchParams.set('state', state);
      // Persist `state` -> `(host_id, user_id, expires_at)` in a server table before redirecting in production.
      return jsonResponse({ authorizeUrl: authorizeUrl.toString(), state });
    }

    if (body.action === 'exchange') {
      if (!body.code || !body.state) {
        return jsonResponse({ error: 'Missing OAuth code or state.' }, 400);
      }
      // Verify `body.state` against server-stored CSRF nonce before calling Stripe token exchange.
      const secretKey = getStripeSecretKey();
      const tokenRes = await fetch('https://connect.stripe.com/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_secret: secretKey,
          grant_type: 'authorization_code',
          code: body.code,
        }).toString(),
      });
      const tokenJson = (await tokenRes.json()) as { stripe_user_id?: string; error_description?: string };
      if (!tokenRes.ok || !tokenJson.stripe_user_id) {
        return jsonResponse({ error: tokenJson.error_description ?? 'Stripe OAuth exchange failed.' }, 400);
      }

      const { error: updateErr } = await adminClient
        .from('host_payment_accounts')
        .upsert(
          {
            host_id: body.hostId,
            stripe_account_id: tokenJson.stripe_user_id,
            stripe_onboarding_status: 'pending',
            charges_enabled: false,
            payouts_enabled: false,
            details_submitted: false,
          },
          { onConflict: 'host_id' },
        );
      if (updateErr) return jsonResponse({ error: updateErr.message }, 500);
      return jsonResponse({ stripeAccountId: tokenJson.stripe_user_id, status: 'pending' });
    }

    return jsonResponse({ error: 'Unsupported action.' }, 400);
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : 'Internal error' }, 500);
  }
});

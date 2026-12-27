// @ts-nocheck
// DRAFT — NOT DEPLOYED. Garmin Connect OAuth 2.0 PKCE Step 1 (Authorization Request).
// Gated behind WEARABLES_BACKEND_ENABLED (false) and SYNTHETIC_DATA_ONLY (true).
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { canConnectWearable, sha256Hex } from '../../shared/wearables/consent.js';
import {
  assertWearablesAllowed,
  generateCodeVerifier,
  computeCodeChallenge,
  generateOAuthState,
  buildGarminAuthUrl,
  encryptTokenPair,
  GARMIN_DEFAULT_REDIRECT_URI,
  GARMIN_PKCE_STATE_TTL_MS,
} from '../../shared/wearables/garmin.js';
import { consentFor } from '../../shared/wearablesServer.ts';

Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch(() => null);
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const gate = assertWearablesAllowed({ userEmail: user.email });
    if (!gate.allowed) {
      return Response.json({ error: gate.message, reason: gate.reason }, { status: gate.status });
    }

    const clientId = Deno.env.get('GARMIN_CLIENT_ID');
    const redirectUri = Deno.env.get('GARMIN_REDIRECT_URI') || GARMIN_DEFAULT_REDIRECT_URI;
    const encKey = Deno.env.get('GARMIN_TOKEN_ENC_KEY');
    if (!clientId || !encKey) {
      return Response.json({ error: 'Garmin OAuth is not configured on this environment.' }, { status: 503 });
    }

    const svc = base44.asServiceRole.entities;
    const status = await consentFor(svc, user);
    const eligibility = canConnectWearable({
      ageStatus: status.ageStatus,
      residencyState: user.residency_state,
      ledger: status.ledger,
      email: user.email,
      birthDate: user.birth_date,
    });
    if (!eligibility.allowed) {
      return Response.json({ error: 'Consent and eligibility requirements not met.', reason: eligibility.reason }, { status: 403 });
    }

    const userEmail = String(user.email).toLowerCase();
    const codeVerifier = generateCodeVerifier(64);
    const codeChallenge = await computeCodeChallenge(codeVerifier);
    const state = generateOAuthState(32);
    const stateHash = await sha256Hex(state);
    const expiresAt = new Date(Date.now() + GARMIN_PKCE_STATE_TTL_MS).toISOString();

    // Upsert pending DeviceConnection (holds only state hash + expiry in sync_cursor, never raw verifier)
    const existingConns = await svc.DeviceConnection.filter({ user_email: userEmail, provider: 'garmin' }, '-created_date', 10);
    let conn = existingConns[0];
    const connPatch = {
      user_email: userEmail,
      provider: 'garmin',
      oauth_type: 'garmin_oauth',
      status: conn?.status === 'connected' ? 'connected' : 'pending',
      sync_cursor: `pkce:${stateHash}:${expiresAt}`,
      error_message: null,
    };
    conn = conn ? await svc.DeviceConnection.update(conn.id, connPatch) : await svc.DeviceConnection.create(connPatch);

    // Store encrypted PKCE code_verifier in admin-only DeviceCredential until callback consumes it
    const encryptedVerifier = await encryptTokenPair({ accessToken: `pkce:${codeVerifier}`, refreshToken: '', keyBase64: encKey });
    const existingCreds = await svc.DeviceCredential.filter({ user_email: userEmail, provider: 'garmin' }, '-created_date', 10);
    const credPatch = {
      user_email: userEmail,
      provider: 'garmin',
      device_connection_id: conn.id,
      ...encryptedVerifier,
      expires_at: expiresAt,
    };
    if (existingCreds[0]) {
      await svc.DeviceCredential.update(existingCreds[0].id, credPatch);
    } else {
      await svc.DeviceCredential.create(credPatch);
    }

    const authUrl = buildGarminAuthUrl({ clientId, redirectUri, state, codeChallenge });
    return Response.json({ ok: true, authUrl, state });
  } catch (error) {
    console.error('[garminOAuthStart] error:', error.message);
    return Response.json({ error: 'Could not start Garmin authorization.' }, { status: 500 });
  }
});

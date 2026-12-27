// @ts-nocheck
// DRAFT — NOT DEPLOYED. Garmin Connect OAuth 2.0 PKCE Step 2 (Backend Token Exchange).
// Exchanges authorization code + PKCE verifier at https://diauth.garmin.com/di-oauth2-service/oauth/token,
// fetches persistent Garmin userId & permissions, and stores encrypted tokens in DeviceCredential.
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { canConnectWearable, sha256Hex } from '../../shared/wearables/consent.js';
import {
  assertWearablesAllowed,
  exchangeGarminCode,
  fetchGarminUserId,
  fetchGarminPermissions,
  encryptTokenPair,
  decryptTokenPair,
  GARMIN_DEFAULT_REDIRECT_URI,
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
    const clientSecret = Deno.env.get('GARMIN_CLIENT_SECRET');
    const redirectUri = Deno.env.get('GARMIN_REDIRECT_URI') || GARMIN_DEFAULT_REDIRECT_URI;
    const encKey = Deno.env.get('GARMIN_TOKEN_ENC_KEY');
    if (!clientId || !clientSecret || !encKey) {
      return Response.json({ error: 'Garmin OAuth is not configured on this environment.' }, { status: 503 });
    }

    const { code, state } = await req.json();
    if (!code || !state) {
      return Response.json({ error: 'Missing OAuth code or state.' }, { status: 400 });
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
    const conns = await svc.DeviceConnection.filter({ user_email: userEmail, provider: 'garmin' }, '-created_date', 10);
    const conn = conns[0];
    if (!conn?.sync_cursor || !String(conn.sync_cursor).startsWith('pkce:')) {
      return Response.json({ error: 'No pending Garmin OAuth session found.' }, { status: 400 });
    }

    const [, expectedStateHash, ...expParts] = String(conn.sync_cursor).split(':');
    const pkceExpiresAt = expParts.join(':');
    const incomingStateHash = await sha256Hex(String(state));
    if (incomingStateHash !== expectedStateHash) {
      return Response.json({ error: 'Invalid OAuth state.' }, { status: 400 });
    }
    if (!pkceExpiresAt || Date.parse(pkceExpiresAt) <= Date.now()) {
      await svc.DeviceConnection.update(conn.id, { sync_cursor: null, status: 'disconnected' });
      return Response.json({ error: 'OAuth session expired. Please try connecting again.' }, { status: 400 });
    }

    const creds = await svc.DeviceCredential.filter({ user_email: userEmail, provider: 'garmin' }, '-created_date', 10);
    const cred = creds[0];
    if (!cred) {
      return Response.json({ error: 'Missing PKCE verifier record.' }, { status: 400 });
    }

    // Consume pending state immediately (single-use)
    await svc.DeviceConnection.update(conn.id, { sync_cursor: null });

    const { accessToken: rawVerifier } = await decryptTokenPair({ ...cred, keyBase64: encKey });
    if (!rawVerifier || !rawVerifier.startsWith('pkce:')) {
      return Response.json({ error: 'Invalid PKCE verifier state.' }, { status: 400 });
    }
    const codeVerifier = rawVerifier.slice(5);

    const tokenSet = await exchangeGarminCode({
      code: String(code),
      codeVerifier,
      redirectUri,
      clientId,
      clientSecret,
    });

    const [garminUserId, permissions] = await Promise.all([
      fetchGarminUserId({ accessToken: tokenSet.accessToken }),
      fetchGarminPermissions({ accessToken: tokenSet.accessToken }),
    ]);

    const encrypted = await encryptTokenPair({
      accessToken: tokenSet.accessToken,
      refreshToken: tokenSet.refreshToken,
      keyBase64: encKey,
    });

    await svc.DeviceCredential.update(cred.id, {
      device_connection_id: conn.id,
      ...encrypted,
      expires_at: tokenSet.expiresAt,
    });

    const nowIso = new Date().toISOString();
    await svc.DeviceConnection.update(conn.id, {
      external_user_id: garminUserId,
      oauth_type: 'garmin_oauth',
      status: 'connected',
      sync_enabled: true,
      scopes: permissions.join(','),
      consented_at: nowIso,
      disconnected_at: null,
      error_message: null,
    });

    await svc.SyncEvent.create({
      user_email: userEmail,
      provider: 'garmin',
      event_type: 'oauth_connect',
      external_id: garminUserId,
      received_at: nowIso,
      processed_at: nowIso,
      processing_status: 'success',
      payload_summary: JSON.stringify({ permissionsCount: permissions.length }),
    });

    return Response.json({
      ok: true,
      connected: true,
      externalUserId: garminUserId,
      permissions,
    });
  } catch (error) {
    console.error('[garminOAuthCallback] error:', error.message);
    return Response.json({ error: 'Could not complete Garmin connection.' }, { status: 500 });
  }
});

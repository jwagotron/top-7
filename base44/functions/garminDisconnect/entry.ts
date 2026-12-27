// @ts-nocheck
// DRAFT — NOT DEPLOYED. Garmin Connect Disconnect / Deregistration (OAuth spec §6 + Counsel one-tap withdrawal).
// Calls DELETE https://apis.garmin.com/partner-gateway/rest/user/registration and revokes local credentials.
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import {
  assertWearablesAllowed,
  decryptTokenPair,
  isTokenExpiringSoon,
  refreshGarminToken,
  deregisterGarminUser,
} from '../../shared/wearables/garmin.js';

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
    const encKey = Deno.env.get('GARMIN_TOKEN_ENC_KEY');

    const svc = base44.asServiceRole.entities;
    const userEmail = String(user.email).toLowerCase();
    const creds = await svc.DeviceCredential.filter({ user_email: userEmail, provider: 'garmin' }, '-created_date', 10);

    let remoteDeregistered = false;
    for (const cred of creds) {
      try {
        if (encKey && cred.access_token_enc && cred.token_iv) {
          let { accessToken, refreshToken } = await decryptTokenPair({ ...cred, keyBase64: encKey });
          if (accessToken && !accessToken.startsWith('pkce:')) {
            if (isTokenExpiringSoon(cred.expires_at) && refreshToken && clientId && clientSecret) {
              const refreshed = await refreshGarminToken({ refreshToken, clientId, clientSecret });
              accessToken = refreshed.accessToken;
            }
            await deregisterGarminUser({ accessToken });
            remoteDeregistered = true;
          }
        }
      } catch (e) {
        // Never block local withdrawal/disconnect if Garmin returns 401/404. Never log token values.
        console.error('[garminDisconnect] remote deregistration failed:', e.message);
      }
      await svc.DeviceCredential.delete(cred.id);
    }

    const nowIso = new Date().toISOString();
    const conns = await svc.DeviceConnection.filter({ user_email: userEmail, provider: 'garmin' }, '-created_date', 10);
    for (const conn of conns) {
      await svc.DeviceConnection.update(conn.id, {
        status: 'disconnected',
        sync_enabled: false,
        sync_cursor: null,
        disconnected_at: nowIso,
      });
    }

    await svc.SyncEvent.create({
      user_email: userEmail,
      provider: 'garmin',
      event_type: 'oauth_disconnect',
      received_at: nowIso,
      processed_at: nowIso,
      processing_status: 'success',
      payload_summary: JSON.stringify({ remoteDeregistered, credentialsDeleted: creds.length }),
    });

    return Response.json({ ok: true, disconnected: true, remoteDeregistered });
  } catch (error) {
    console.error('[garminDisconnect] error:', error.message);
    return Response.json({ error: 'Could not disconnect Garmin.' }, { status: 500 });
  }
});

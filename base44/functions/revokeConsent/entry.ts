// @ts-nocheck
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { classifyAge } from '../../shared/wearables/age.js';
import { buildLedgerEntry, hashToken, NOTICE_VERSION } from '../../shared/wearables/consent.js';
import { noticeHash } from '../../shared/wearables/consentText.js';
import {
  decryptTokenPair,
  isTokenExpiringSoon,
  refreshGarminToken,
  deregisterGarminUser,
} from '../../shared/wearables/garmin.js';
import { requestMeta, revokeAllProviders, queueDeletion } from '../../shared/wearablesServer.ts';

function buildRevokeFns() {
  const clientId = Deno.env.get('GARMIN_CLIENT_ID');
  const clientSecret = Deno.env.get('GARMIN_CLIENT_SECRET');
  const encKey = Deno.env.get('GARMIN_TOKEN_ENC_KEY');
  if (!encKey) return {};
  return {
    garmin: async (cred) => {
      if (!cred.access_token_enc || !cred.token_iv) return;
      let { accessToken, refreshToken } = await decryptTokenPair({ ...cred, keyBase64: encKey });
      if (!accessToken || accessToken.startsWith('pkce:')) return;
      if (isTokenExpiringSoon(cred.expires_at) && refreshToken && clientId && clientSecret) {
        const refreshed = await refreshGarminToken({ refreshToken, clientId, clientSecret });
        accessToken = refreshed.accessToken;
      }
      await deregisterGarminUser({ accessToken });
    },
  };
}

/**
 * Body: { kind: 'share'|'collect', delete_data?: boolean, token?: string, actor_role?: 'guardian' }
 *  share   -> coach access ends now (filters read the ledger on every request).
 *  collect -> also revokes Garmin/Google tokens, disconnects, stops sync and any exports.
 *  delete_data -> DataDeletionRequest (due in 45 days, backups within 6 months).
 */
Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const body = await req.json();
    const { kind, delete_data, token, actor_role } = body || {};
    if (kind !== 'share' && kind !== 'collect') return Response.json({ error: 'Invalid request.' }, { status: 400 });

    const svc = base44.asServiceRole.entities;
    const meta = requestMeta(req);
    const kinds = kind === 'collect' ? ['share', 'collect'] : ['share'];

    if (actor_role === 'guardian' && token && typeof token === 'string') {
      const rec = (await svc.GuardianRequest.filter({ token_hash: await hashToken(token) }, '-requested_at', 1))[0];
      if (!rec) return Response.json({ error: 'This withdrawal link is not valid.' }, { status: 404 });
      for (const k of kinds) {
        await svc.ConsentLedger.create(buildLedgerEntry({
          athleteUserId: rec.athlete_user_id,
          athleteEmail: rec.athlete_email,
          actorRole: 'guardian',
          actorEmail: rec.guardian_email,
          kind: k,
          action: 'revoke',
          noticeVersion: NOTICE_VERSION,
          noticeHash: await noticeHash(k, 'guardian'),
          guardianVerification: { method: 'one_tap_guardian_withdrawal_link', guardian_email: rec.guardian_email, request_id: rec.id },
          ...meta,
        }));
      }
      let providers = [];
      if (kind === 'collect') {
        providers = await revokeAllProviders(svc, String(rec.athlete_email).toLowerCase(), buildRevokeFns());
      }
      if (delete_data) {
        await queueDeletion(svc, { userEmail: rec.athlete_email, userId: rec.athlete_user_id, reason: 'guardian_withdrawal', requestedBy: 'guardian' });
      }
      return Response.json({ ok: true, status: 'withdrawn', kind, providers, deletionQueued: !!delete_data, coachAccessCut: true });
    }

    const user = await base44.auth.me().catch(() => null);
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
    const role = classifyAge(user.birth_date).status === 'adult' ? 'adult' : 'teen';
    const userEmail = String(user.email || '').toLowerCase();
    for (const k of kinds) {
      await svc.ConsentLedger.create(buildLedgerEntry({
        athleteUserId: user.id, athleteEmail: userEmail, actorRole: role, actorEmail: userEmail,
        kind: k, action: 'revoke', noticeVersion: NOTICE_VERSION, noticeHash: await noticeHash(k, role), ...meta,
      }));
    }
    let providers = [];
    if (kind === 'collect') {
      providers = await revokeAllProviders(svc, userEmail, buildRevokeFns());
    }
    if (delete_data) await queueDeletion(svc, { userEmail, userId: user.id, reason: 'user_withdrawal', requestedBy: role });
    return Response.json({ ok: true, providers, deletionQueued: !!delete_data });
  } catch (error) {
    console.error('[revokeConsent] error:', error.message);
    return Response.json({ error: 'Could not update.' }, { status: 500 });
  }
});

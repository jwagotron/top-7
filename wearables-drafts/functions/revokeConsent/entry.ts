// @ts-nocheck
// DRAFT — NOT DEPLOYED. Withdrawal (memo §2.6). Callable by the athlete. A guardian
// withdraws through a "withdraw" link/token flow or support (to be built with the
// guardian-account decision).
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { classifyAge } from '../../shared/wearables/age.js';
import { buildLedgerEntry, NOTICE_VERSION } from '../../shared/wearables/consent.js';
import { noticeHash } from '../../shared/wearables/consentText.js';
import { requestMeta, revokeAllProviders, queueDeletion } from '../../shared/wearablesServer.ts';

/**
 * Body: { kind: 'share'|'collect', delete_data?: boolean }
 *  share   -> coach access ends now (filters read the ledger on every request).
 *  collect -> also revokes Garmin/Google tokens, disconnects, stops sync and any exports.
 *  delete_data -> DataDeletionRequest (due in 45 days, backups within 6 months).
 */
Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
    const { kind, delete_data } = await req.json();
    if (kind !== 'share' && kind !== 'collect') return Response.json({ error: 'Invalid request.' }, { status: 400 });
    const role = classifyAge(user.birth_date).status === 'adult' ? 'adult' : 'teen';
    const svc = base44.asServiceRole.entities;
    const meta = requestMeta(req);
    const kinds = kind === 'collect' ? ['share', 'collect'] : ['share'];
    for (const k of kinds) {
      await svc.ConsentLedger.create(buildLedgerEntry({
        athleteUserId: user.id, athleteEmail: user.email, actorRole: role, actorEmail: user.email,
        kind: k, action: 'revoke', noticeVersion: NOTICE_VERSION, noticeHash: await noticeHash(k, role), ...meta,
      }));
    }
    let providers = [];
    if (kind === 'collect') {
      // revokeFns are wired per provider at activation (Garmin deregistration, Google oauth2 revoke).
      providers = await revokeAllProviders(svc, user.email, {});
    }
    if (delete_data) await queueDeletion(svc, { userEmail: user.email, userId: user.id, reason: 'user_withdrawal', requestedBy: role });
    return Response.json({ ok: true, providers, deletionQueued: !!delete_data });
  } catch (error) {
    console.error('[revokeConsent] error:', error.message);
    return Response.json({ error: 'Could not update.' }, { status: 500 });
  }
});

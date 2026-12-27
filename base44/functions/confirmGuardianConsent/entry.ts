// @ts-nocheck
// PUBLIC (no login). Token is single use; only its SHA-256 is stored.
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import {
  buildLedgerEntry,
  hashToken,
  verifyGuardianToken,
  validateGuardianVerification,
  NOTICE_VERSION,
} from '../../shared/wearables/consent.js';
import { noticeHash } from '../../shared/wearables/consentText.js';
import { capSharingToCollection, normalizeCategories, CATEGORY_KEYS } from '../../shared/wearables/sharing.js';
import { TERMS_VERSION } from '../../shared/wearables/config.js';
import { requestMeta } from '../../shared/wearablesServer.ts';

/**
 * Body: { token, decision: 'approve'|'decline', guardian_typed_name, collect, share,
 *         collect_notice_hash, share_notice_hash, roster_code, relationship,
 *         authority_confirmed, terms_accepted, terms_version }
 * Writes SEPARATE guardian ledger entries for collect and share. Share is capped to collect.
 */
Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const b = await req.json();
    const svc = base44.asServiceRole.entities;
    if (!b.token || typeof b.token !== 'string') return Response.json({ error: 'This link is not valid.' }, { status: 400 });
    const rec = (await svc.GuardianRequest.filter({ token_hash: await hashToken(b.token) }, '-requested_at', 1))[0];
    const typedName = b.decision === 'decline' ? 'declined' : b.guardian_typed_name;
    const v = await verifyGuardianToken(rec, b.token, { typedName });
    if (!v.ok) {
      return Response.json({
        error: v.error === 'expired' ? 'This link expired.' : v.error === 'signature_required' ? 'Type your full name to sign.' : 'This link is not valid.',
      }, { status: 400 });
    }

    let verificationDetails = null;
    if (b.decision === 'approve') {
      const team = rec.team_id
        ? (await svc.Team.filter({ id: rec.team_id }, '-created_date', 1).catch(() => []))[0]
        : null;
      const ver = validateGuardianVerification({
        rosterCode: b.roster_code,
        expectedRosterCode: team?.invite_code || null,
        relationship: b.relationship,
        authorityConfirmed: !!b.authority_confirmed,
        typedName: b.guardian_typed_name,
        termsAccepted: !!b.terms_accepted,
        termsVersion: b.terms_version || TERMS_VERSION,
      });
      if (!ver.ok) return Response.json({ error: ver.error }, { status: 400 });
      verificationDetails = ver.verification;
    }

    const [hc, hs] = await Promise.all([noticeHash('collect', 'guardian'), noticeHash('share', 'guardian')]);
    if (b.decision !== 'decline' && (b.collect_notice_hash !== hc || b.share_notice_hash !== hs)) {
      return Response.json({ error: 'The notice changed. Reload the page and review it again.' }, { status: 409 });
    }
    const meta = requestMeta(req);
    const gv = {
      ...(verificationDetails || { method: 'email_link_typed_signature' }),
      guardian_email: rec.guardian_email,
      guardian_name: rec.guardian_name,
      signature_name: String(typedName).trim(),
      request_id: rec.id,
    };
    const base = {
      athleteUserId: rec.athlete_user_id,
      athleteEmail: rec.athlete_email,
      actorRole: 'guardian',
      actorEmail: rec.guardian_email,
      guardianVerification: gv,
      noticeVersion: NOTICE_VERSION,
      ...meta,
    };
    const collect = normalizeCategories(b.collect);
    const share = capSharingToCollection(normalizeCategories(b.share), collect);
    const any = (c) => CATEGORY_KEYS.some((k) => c[k]);
    const approve = b.decision === 'approve' && any(collect);

    await svc.ConsentLedger.create(buildLedgerEntry({ ...base, kind: 'collect', action: approve ? 'grant' : 'decline', categories: collect, noticeHash: hc }));
    await svc.ConsentLedger.create(buildLedgerEntry({ ...base, kind: 'share', action: approve && any(share) ? 'grant' : 'decline', categories: share, noticeHash: hs }));
    await svc.GuardianRequest.update(rec.id, approve ? v.completed : { ...v.completed, status: 'declined' });
    return Response.json({ status: approve ? 'completed' : 'declined' });
  } catch (error) {
    console.error('[confirmGuardianConsent] error:', error.message);
    return Response.json({ error: 'Something went wrong.' }, { status: 500 });
  }
});

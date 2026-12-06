// @ts-nocheck
// DRAFT — NOT DEPLOYED. Appends the athlete's OWN consent (teen or adult) to ConsentLedger.
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { classifyAge } from '../../shared/wearables/age.js';
import { buildLedgerEntry, NOTICE_VERSION } from '../../shared/wearables/consent.js';
import { noticeHash } from '../../shared/wearables/consentText.js';
import { requestMeta, revokeAllProviders } from '../../shared/wearablesServer.ts';

/** Body: { kind: 'collect'|'share', action: 'grant'|'decline', categories, sources, notice_version, notice_hash } */
Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
    const body = await req.json();
    const status = user.age_band === 'under_13' ? 'blocked_under_13' : classifyAge(user.birth_date).status;
    if (status !== 'minor_needs_guardian' && status !== 'adult') return Response.json({ error: 'Complete the age step first.' }, { status: 403 });
    const role = status === 'adult' ? 'adult' : 'teen';
    if (body.notice_version !== NOTICE_VERSION) return Response.json({ error: 'The notice changed. Reload and review it again.' }, { status: 409 });
    // The hash must match the notice this server version would show.
    const expected = await noticeHash(body.kind, role);
    if (body.notice_hash !== expected) return Response.json({ error: 'Notice mismatch. Reload and review it again.' }, { status: 409 });

    const svc = base44.asServiceRole.entities;
    const entry = buildLedgerEntry({
      athleteUserId: user.id, athleteEmail: user.email, actorRole: role, actorEmail: user.email,
      kind: body.kind, action: body.action === 'decline' ? 'decline' : 'grant', categories: body.categories,
      sources: Array.isArray(body.sources) ? body.sources : [], recipients: [], noticeVersion: NOTICE_VERSION,
      noticeHash: expected, ...requestMeta(req),
    });
    await svc.ConsentLedger.create(entry);
    // Narrowing collection never needs a token revoke, but a decline of collect does.
    if (body.kind === 'collect' && entry.action === 'decline') await revokeAllProviders(svc, user.email);
    return Response.json({ ok: true });
  } catch (error) {
    console.error('[recordConsent] error:', error.message);
    return Response.json({ error: 'Could not save your choice.' }, { status: 500 });
  }
});

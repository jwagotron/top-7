// @ts-nocheck
// DRAFT — NOT DEPLOYED. Public endpoint (the guardian has no Top 7 account).
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { hashToken, applyConfirmation, declineRecord } from '../../shared/wearables/consent.js';

/**
 * Body: { token, guardian_typed_name, decision: 'approve'|'decline' }
 * Looks the record up by SHA-256(token); the token itself is never stored.
 * Rate-limit by IP at activation (not available in this draft).
 */
Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const { token, guardian_typed_name, decision } = await req.json();
    if (!token || typeof token !== 'string' || token.length < 40) {
      return Response.json({ error: 'This link is not valid.' }, { status: 400 });
    }
    const svc = base44.asServiceRole.entities;
    const hash = await hashToken(token);
    const [record] = await svc.ConsentRecord.filter({ token_hash: hash }, '-requested_at', 1);
    if (!record) return Response.json({ error: 'This link is not valid or was already used.' }, { status: 404 });

    const result = decision === 'decline'
      ? await declineRecord(record, token)
      : await applyConfirmation(record, token, { guardianTypedName: guardian_typed_name });
    if (!result.ok) {
      const msg = { expired: 'This link expired. Ask your athlete to send a new request.', signature_required: 'Type your full name to approve.' }[result.error]
        || 'This link is not valid or was already used.';
      return Response.json({ error: msg }, { status: 400 });
    }
    const { id: _id, ...updates } = result.record;
    await svc.ConsentRecord.update(record.id, updates);
    return Response.json({ status: result.record.status });
  } catch (error) {
    console.error('[confirmGuardianConsent] error:', error.message);
    return Response.json({ error: 'Something went wrong.' }, { status: 500 });
  }
});

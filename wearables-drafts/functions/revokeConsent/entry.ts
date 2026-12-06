// @ts-nocheck
// DRAFT — NOT DEPLOYED.
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { revokeRecord } from '../../shared/wearables/consent.js';

/**
 * Athlete withdraws (or cancels a pending request). Effects:
 *  - latest pending/granted guardian ConsentRecord -> revoked
 *  - every DeviceConnection -> status 'disconnected', coach sharing revoked
 *  - provider tokens in DeviceCredential deleted and revoked upstream (Phase 2+)
 * Guardian-initiated revocation: a signed link in the confirmation email or via
 * Support (admin) — admin path uses by:'admin'. Body: { reason? }
 */
Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
    const { reason = '' } = await req.json().catch(() => ({}));
    const svc = base44.asServiceRole.entities;
    const email = user.email.toLowerCase();

    const open = await svc.ConsentRecord.filter({ athlete_email: email, status: { $in: ['pending', 'granted'] } }, '-requested_at', 20);
    for (const r of open) {
      const { id: _id, ...updates } = revokeRecord(r, { by: 'athlete', reason });
      await svc.ConsentRecord.update(r.id, updates);
    }
    const conns = await svc.DeviceConnection.filter({ user_email: email }, '-updated_date', 20);
    const now = new Date().toISOString();
    for (const c of conns) {
      await svc.DeviceConnection.update(c.id, { status: 'disconnected', disconnected_at: now, coach_sharing_revoked: true });
    }
    // Phase 2+: for each DeviceCredential of this user, call the provider's
    // deregistration/revoke endpoint, then delete the credential row.
    return Response.json({ status: 'revoked', records: open.length, connections: conns.length });
  } catch (error) {
    console.error('[revokeConsent] error:', error.message);
    return Response.json({ error: 'Could not withdraw permission.' }, { status: 500 });
  }
});

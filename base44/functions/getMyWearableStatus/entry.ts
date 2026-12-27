// @ts-nocheck
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { consentFor } from '../../shared/wearablesServer.ts';

/** The caller's own age status, residency, consent ledger, guardian request and connections. */
Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch(() => null);
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
    const svc = base44.asServiceRole.entities;
    const email = String(user.email || '').toLowerCase();
    const c = await consentFor(svc, user);
    const [reqs, conns] = await Promise.all([
      svc.GuardianRequest.filter({ athlete_email: email }, '-requested_at', 1),
      svc.DeviceConnection.filter({ user_email: email }, '-created_date', 20),
    ]);
    const g = reqs[0];
    return Response.json({
      ageStatus: user.age_verified_at ? c.ageStatus : null,
      birthDate: user.birth_date || null,
      residencyState: user.residency_state || null,
      ledger: c.ledger.map(({ ip, user_agent, ...rest }) => rest),
      guardianRequest: g ? { status: g.status, requested_at: g.requested_at, token_expires_at: g.token_expires_at } : null,
      connections: conns.map((k) => ({ provider: k.provider, status: k.status, last_sync_at: k.last_sync_at })),
    });
  } catch (error) {
    console.error('[getMyWearableStatus] error:', error.message);
    return Response.json({ error: 'Could not load your device settings.' }, { status: 500 });
  }
});

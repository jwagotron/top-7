// @ts-nocheck
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { classifyAge } from '../../shared/wearables/age.js';
import { buildGuardianRequest } from '../../shared/wearables/consent.js';

/**
 * Body: { guardian_name, guardian_email, roster_code? }. Max 3 requests per 24 h per athlete.
 * Returns the single-use review URL (https://top-7.app/guardian-consent?token=...) directly so
 * the athlete can copy and share it with their parent/guardian without requiring a paid email sender.
 * All security checks (SHA-256 token hashing, 7-day expiry, superseding prior pending tokens,
 * and roster invite code + guardian attestation verification on confirm) remain enforced.
 */
Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch(() => null);
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
    if (classifyAge(user.birth_date).status !== 'minor_needs_guardian') {
      return Response.json({ error: 'Not needed for this account.' }, { status: 400 });
    }
    const { guardian_name, guardian_email } = await req.json();
    const svc = base44.asServiceRole.entities;
    const email = String(user.email || '').toLowerCase();
    const recent = await svc.GuardianRequest.filter({ athlete_email: email }, '-requested_at', 5);
    const dayAgo = Date.now() - 86400000;
    if (recent.filter((r) => new Date(r.requested_at).getTime() > dayAgo).length >= 3) {
      return Response.json({ error: 'Too many requests today. Try again tomorrow.' }, { status: 429 });
    }
    for (const r of recent) {
      if (r.status === 'pending') await svc.GuardianRequest.update(r.id, { status: 'superseded', token_hash: null });
    }
    const membership = (await svc.TeamMembership.filter({ athlete_email: user.email, status: 'active' }, '-created_date', 1))[0]
      || (await svc.TeamMembership.filter({ athlete_email: email, status: 'active' }, '-created_date', 1))[0];
    const { record, token } = await buildGuardianRequest({
      athleteEmail: email,
      athleteUserId: user.id,
      guardianEmail: guardian_email,
      guardianName: guardian_name,
      teamId: membership?.team_id || null,
    });
    await svc.GuardianRequest.create(record);
    const reviewUrl = `https://top-7.app/guardian-consent?token=${encodeURIComponent(token)}`;
    const withdrawUrl = `${reviewUrl}&mode=withdraw`;
    return Response.json({
      status: 'pending',
      reviewUrl,
      withdrawUrl,
      emailSent: false,
      expiresAt: record.token_expires_at,
    });
  } catch (error) {
    console.error('[requestGuardianConsent] error:', error.message);
    return Response.json({ error: error.message || 'Could not create the guardian review link.' }, { status: 400 });
  }
});

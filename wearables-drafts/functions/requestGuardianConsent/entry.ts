// @ts-nocheck
// DRAFT — NOT DEPLOYED. EMAIL SENDING IS NOT WIRED: sendGuardianEmail() throws until a
// sender is chosen (see README "Guardian email"). No email is ever sent from this draft.
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { classifyAge } from '../../shared/wearables/age.js';
import { buildGuardianRequest } from '../../shared/wearables/consent.js';
import { buildGuardianEmail } from '../../shared/wearables/guardianEmail.js';

async function sendGuardianEmail(_to, _subject, _body) {
  throw new Error('Guardian email sending is not configured.');
}

/** Body: { guardian_name, guardian_email }. Max 3 requests per 24 h per athlete. */
Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
    if (classifyAge(user.birth_date).status !== 'minor_needs_guardian') return Response.json({ error: 'Not needed for this account.' }, { status: 400 });
    const { guardian_name, guardian_email } = await req.json();
    const svc = base44.asServiceRole.entities;
    const recent = await svc.GuardianRequest.filter({ athlete_email: user.email.toLowerCase() }, '-requested_at', 5);
    const dayAgo = Date.now() - 86400000;
    if (recent.filter((r) => new Date(r.requested_at).getTime() > dayAgo).length >= 3) {
      return Response.json({ error: 'Too many requests today. Try again tomorrow.' }, { status: 429 });
    }
    for (const r of recent) if (r.status === 'pending') await svc.GuardianRequest.update(r.id, { status: 'superseded', token_hash: null });
    const membership = (await svc.TeamMembership.filter({ athlete_email: user.email, status: 'active' }, '-created_date', 1))[0];
    const { record, token } = await buildGuardianRequest({
      athleteEmail: user.email, athleteUserId: user.id, guardianEmail: guardian_email, guardianName: guardian_name, teamId: membership?.team_id || null,
    });
    const saved = await svc.GuardianRequest.create(record);
    const url = `https://top-7.app/guardian-consent?token=${encodeURIComponent(token)}`;
    const { subject, body } = buildGuardianEmail({ guardianName: record.guardian_name, athleteName: (user.full_name || '').split(' ')[0], confirmUrl: url });
    try {
      await sendGuardianEmail(record.guardian_email, subject, body);
    } catch (e) {
      await svc.GuardianRequest.update(saved.id, { status: 'send_failed', token_hash: null });
      return Response.json({ error: 'Guardian email is not available yet.' }, { status: 503 });
    }
    return Response.json({ status: 'pending' });
  } catch (error) {
    console.error('[requestGuardianConsent] error:', error.message);
    return Response.json({ error: 'Could not send the request.' }, { status: 400 });
  }
});

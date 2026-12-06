// @ts-nocheck
// DRAFT — NOT DEPLOYED. Email sending is intentionally NOT wired (see README).
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { buildGuardianRequest } from '../../shared/wearables/consent.js';
import { classifyAge } from '../../shared/wearables/age.js';
import { buildGuardianEmail } from '../../shared/wearables/guardianEmail.js';

const APP_URL = 'https://top-7.app';
const MAX_REQUESTS_PER_DAY = 3;

/**
 * Athlete (13-17) asks a guardian to approve. Creates a pending ConsentRecord that
 * stores only the token hash, then hands the email to sendGuardianEmail().
 * Body: { guardian_name, guardian_email, sharing }
 */
Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
    const { guardian_name, guardian_email, sharing } = await req.json();

    const age = classifyAge(user.birth_date || '');
    if (age.status !== 'minor_needs_guardian') {
      return Response.json({ error: 'Guardian approval is only needed for athletes aged 13 to 17.' }, { status: 400 });
    }

    const svc = base44.asServiceRole.entities;
    const since = new Date(Date.now() - 86400000).toISOString();
    const recent = await svc.ConsentRecord.filter({ athlete_email: user.email.toLowerCase(), requested_at: { $gte: since } }, '-requested_at', 10);
    if (recent.length >= MAX_REQUESTS_PER_DAY) {
      return Response.json({ error: 'Too many requests today. Try again tomorrow.' }, { status: 429 });
    }
    // Supersede any open request so only one link works at a time.
    for (const r of recent.filter((x) => x.status === 'pending')) {
      await svc.ConsentRecord.update(r.id, { status: 'revoked', revoked_by: 'athlete', revoke_reason: 'superseded', revoked_at: new Date().toISOString(), token_hash: null });
    }

    const { record, token } = await buildGuardianRequest({
      athleteEmail: user.email, guardianEmail: guardian_email, guardianName: guardian_name, sharing,
    });
    const created = await svc.ConsentRecord.create({ ...record, athlete_user_id: user.id });

    const email = buildGuardianEmail({
      guardianName: guardian_name, athleteName: user.full_name,
      confirmUrl: `${APP_URL}/guardian-confirm?token=${encodeURIComponent(token)}`, sharing,
    });
    await sendGuardianEmail({ to: record.guardian_email, ...email });

    return Response.json({ status: 'pending', consent_id: created.id, token_expires_at: record.token_expires_at });
  } catch (error) {
    console.error('[requestGuardianConsent] error:', error.message);
    return Response.json({ error: error.message || 'Could not create the request.' }, { status: 400 });
  }
});

/**
 * NOT WIRED. Options (decision for Overlord/Daniel):
 *  1. Base44 Core SendEmail from this function (no extra vendor; check sender
 *     domain, deliverability and whether it may email non-users).
 *  2. A transactional provider (Postmark, SendGrid, Resend) with an API key in
 *     Base44 Secrets — may cost money; needs Daniel's yes.
 * Never log the token or the full email body.
 */
async function sendGuardianEmail(_msg: { to: string; subject: string; body: string }) {
  throw new Error('Guardian email sending is not configured yet.');
}

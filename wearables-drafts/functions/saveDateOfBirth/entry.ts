// @ts-nocheck
// DRAFT — NOT DEPLOYED. Requires proposed User fields (birth_date, age_band,
// age_verified_at, residency_state) with field-level update locks (editor only).
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { classifyAge } from '../../shared/wearables/age.js';
import { queueDeletion } from '../../shared/wearablesServer.ts';

const US = new Set('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' '));

/**
 * Body: { dob: 'YYYY-MM-DD', residency_state: 'SC' }. Neutral age screen, ONE
 * submission: once age_verified_at is set, any change is refused (support corrects
 * genuine mistakes). Under-13: store only age_band, never the DOB, block wearables
 * and queue deletion of any wearable data already held (COPPA, memo §2.1).
 */
Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
    if (user.user_type === 'coach') return Response.json({ error: 'Not needed for coach accounts.' }, { status: 400 });
    const { dob, residency_state } = await req.json();
    const r = classifyAge(dob);
    if (r.status === 'invalid' || r.status === 'future') return Response.json({ error: 'Enter a valid date of birth.' }, { status: 400 });
    const state = String(residency_state || '').toUpperCase();
    if (!US.has(state)) return Response.json({ error: 'Choose your state.' }, { status: 400 });
    if (user.age_verified_at) return Response.json({ error: 'Already on file. Contact support to correct it.' }, { status: 409 });

    const svc = base44.asServiceRole.entities;
    const now = new Date().toISOString();
    if (r.status === 'blocked_under_13') {
      await svc.User.update(user.id, { age_band: 'under_13', age_verified_at: now, residency_state: state });
      await queueDeletion(svc, { userEmail: user.email, userId: user.id, reason: 'under_13', requestedBy: 'system' });
      // Open question for counsel: whether the whole account must be closed.
      return Response.json({ status: 'blocked_under_13' });
    }
    await svc.User.update(user.id, {
      birth_date: dob, age_band: r.status === 'adult' ? 'adult' : 'teen', age_verified_at: now, residency_state: state,
    });
    return Response.json({ status: r.status });
  } catch (error) {
    console.error('[saveDateOfBirth] error:', error.message);
    return Response.json({ error: 'Could not save.' }, { status: 500 });
  }
});

// @ts-nocheck
// PUBLIC (no login): the guardian page loads minimal context by token.
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { hashToken, requestStatus } from '../../shared/wearables/consent.js';

/** Body: { token }. Returns only the athlete's first name, team name, coach names and status. */
Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const { token } = await req.json();
    if (!token || typeof token !== 'string' || token.length > 100) return Response.json({ error: 'This link is not valid.' }, { status: 400 });
    const svc = base44.asServiceRole.entities;
    const rec = (await svc.GuardianRequest.filter({ token_hash: await hashToken(token) }, '-requested_at', 1))[0];
    if (!rec) return Response.json({ error: 'This link is not valid.' }, { status: 404 });
    const status = requestStatus(rec);
    if (status !== 'pending') return Response.json({ error: status === 'expired' ? 'This link expired. Ask your athlete to send a new one.' : 'This link was already used.' }, { status: 410 });
    const athlete = (await svc.User.filter({ email: rec.athlete_email }, '-created_date', 1))[0];
    const team = rec.team_id ? (await svc.Team.filter({ id: rec.team_id }, '-created_date', 1).catch(() => []))[0] : null;
    const coaches = rec.team_id ? await svc.TeamMembership.filter({ team_id: rec.team_id, athlete_email: rec.athlete_email, status: 'active' }, '-created_date', 5) : [];
    const coachUsers = await Promise.all(coaches.map((m) => svc.User.filter({ email: m.coach_email }, '-created_date', 1).then((u) => u[0])));
    return Response.json({
      athleteName: (athlete?.full_name || 'your athlete').split(' ')[0],
      teamName: team?.name || 'Your Cross Country Team',
      coachNames: coachUsers.filter(Boolean).map((u) => u.full_name || 'Coach'),
      status,
    });
  } catch (error) {
    console.error('[getGuardianRequest] error:', error.message);
    return Response.json({ error: 'This link is not valid.' }, { status: 400 });
  }
});

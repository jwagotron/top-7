import { createClientFromRequest } from 'npm:@base44/sdk@0.8.25';

/**
 * Read-only: returns an athlete's race goals to a coach of that athlete.
 * Service-role access is used only after the caller is verified as an admin or an
 * active coach of the athlete (membership coach_email, or owner of the team).
 * Modeled on getTeamCompletions. No device/wearable data is returned.
 */
Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    // auth.me() throws when there is no/invalid token; treat that as 401, not 500.
    let user = null;
    try { user = await base44.auth.me(); } catch (_e) { user = null; }
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const athlete_email = body?.athlete_email;
    if (!athlete_email || typeof athlete_email !== 'string') {
      return Response.json({ error: 'athlete_email is required' }, { status: 400 });
    }

    if (user.role !== 'admin') {
      const memberships = await base44.asServiceRole.entities.TeamMembership.filter(
        { athlete_email, status: 'active' },
        '-created_date',
        100
      );
      let allowed = memberships.some(m => m.coach_email && m.coach_email === user.email);
      if (!allowed) {
        for (const m of memberships) {
          if (!m.team_id) continue;
          const teams = await base44.asServiceRole.entities.Team.filter({ id: m.team_id });
          if (teams[0]?.coach_email === user.email) { allowed = true; break; }
        }
      }
      if (!allowed) {
        return Response.json({ error: 'Forbidden: not an active coach of this athlete' }, { status: 403 });
      }
    }

    const race_goals = await base44.asServiceRole.entities.RaceGoal.filter(
      { athlete_email },
      '-race_date',
      200
    );
    return Response.json({ race_goals });
  } catch (error) {
    console.error('[getAthleteRaceGoals] error:', error.message);
    return Response.json({ error: error.message }, { status: 500 });
  }
});

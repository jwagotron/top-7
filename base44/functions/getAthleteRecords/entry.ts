import { createClientFromRequest } from 'npm:@base44/sdk@0.8.25';

/**
 * Read-only: returns an athlete's performance records to a coach of that athlete:
 * personal records, benchmark efforts, race predictions, streaks, badges and goals.
 * The caller must be an admin or an active coach of the athlete (membership
 * coach_email, or owner of the team). Modeled on getTeamCompletions.
 * Deliberately NOT included: Activity, DailyMetric, DeviceConnection or any other
 * device/wearable data. That data only goes through consent-checked functions.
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

    const e = base44.asServiceRole.entities;
    const [personal_records, benchmark_efforts, race_predictions, streaks, badges] = await Promise.all([
      e.PersonalRecord.filter({ athlete_email }, '-date_set', 200),
      e.BenchmarkEffort.filter({ athlete_email }, '-date', 100),
      e.RacePrediction.filter({ athlete_email }, '-prediction_date', 30),
      e.AthleteStreak.filter({ athlete_email }, '-updated_date', 50),
      e.StreakBadge.filter({ athlete_email }, '-awarded_at', 100),
    ]);

    // Goal has no athlete_email field; it is owned via created_by_id.
    let goals = [];
    try {
      const users = await e.User.filter({ email: athlete_email });
      if (users[0]?.id) goals = await e.Goal.filter({ created_by_id: users[0].id }, '-created_date', 50);
    } catch (err) {
      console.error('[getAthleteRecords] goals lookup failed:', err.message);
    }

    return Response.json({ personal_records, benchmark_efforts, race_predictions, streaks, badges, goals });
  } catch (error) {
    console.error('[getAthleteRecords] error:', error.message);
    return Response.json({ error: error.message }, { status: 500 });
  }
});

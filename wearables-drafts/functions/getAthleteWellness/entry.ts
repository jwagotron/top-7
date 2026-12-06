// @ts-nocheck
// DRAFT — NOT DEPLOYED. See wearables-drafts/README.md.
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { filterDailyMetricForCoach, connectionFieldsToSharing } from '../../shared/wearables/sharing.js';

/**
 * Coach view of ONE athlete's daily wellness (sleep, HRV/resting HR, readiness).
 * Every category is opt-in by the athlete; with nothing shared this returns [].
 * Body: { athlete_email, from: 'YYYY-MM-DD', to: 'YYYY-MM-DD' }
 */
Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
    const { athlete_email, from, to } = await req.json();
    if (!athlete_email) return Response.json({ error: 'athlete_email is required' }, { status: 400 });
    const email = String(athlete_email).toLowerCase();
    const svc = base44.asServiceRole.entities;

    if (user.role !== 'admin') {
      const m = await svc.TeamMembership.filter({ coach_email: user.email, athlete_email: email, status: 'active' }, '-created_date', 1);
      if (!m.length) return Response.json({ error: 'Forbidden' }, { status: 403 });
    }

    const conns = await svc.DeviceConnection.filter({ user_email: email }, '-updated_date', 20);
    const primary = conns.find((c) => c.is_primary) || conns[0];
    if (!primary || primary.coach_sharing_revoked) return Response.json({ metrics: [] });
    const sharing = connectionFieldsToSharing(primary);

    const query: Record<string, unknown> = { user_email: email };
    if (from || to) query.date = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };
    const rows = await svc.DailyMetric.filter(query, '-date', 120);
    const metrics = rows.map((r) => filterDailyMetricForCoach(r, sharing)).filter(Boolean);
    return Response.json({ metrics });
  } catch (error) {
    console.error('[getAthleteWellness] error:', error.message);
    return Response.json({ error: 'Could not load wellness data.' }, { status: 500 });
  }
});

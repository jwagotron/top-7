// @ts-nocheck
// DRAFT — NOT DEPLOYED. See wearables-drafts/README.md.
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { filterDailyMetricForCoach } from '../../shared/wearables/sharing.js';
import { consentFor } from '../../shared/wearablesServer.ts';

/**
 * Coach view of ONE athlete's daily wellness (sleep, HRV/resting HR, readiness).
 * Nothing is shared by default: the effective SHARE consent (teen AND guardian for
 * minors, capped by collection) is read from the ConsentLedger on every request, so a
 * withdrawal takes effect immediately. View only: no export endpoint exists.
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

    const athlete = (await svc.User.filter({ email }, '-created_date', 1))[0];
    if (!athlete) return Response.json({ metrics: [] });
    const { coachVisible } = await consentFor(svc, athlete);
    const sharing = coachVisible;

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

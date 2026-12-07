// @ts-nocheck
// DRAFT — NOT DEPLOYED. Lives outside base44/functions on purpose.
// Activation: approve the proposed entities, copy src/lib/wearables/{sharing,normalize}.js
// into base44/shared/, move this folder to base44/functions/getTeamActivities.
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { filterActivityForCoach } from '../../shared/wearables/sharing.js';
import { consentFor } from '../../shared/wearablesServer.ts';

/**
 * Coach view of athletes' device activities, following the getTeamCompletions pattern:
 * the caller must coach the athlete through an ACTIVE TeamMembership (admins bypass),
 * and each activity is filtered by the athlete's effective SHARE consent from the
 * ConsentLedger (nothing by default; minors need teen AND guardian; capped by
 * collection). Duplicates and anything not shared are dropped. Location is never
 * stored or returned. View only: no bulk export of minors' metrics.
 * Body: { team_id, athlete_emails?: string[], from?: ISO date, to?: ISO date }
 */
Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const { team_id, athlete_emails = [], from, to } = await req.json();
    if (!team_id) return Response.json({ error: 'team_id is required' }, { status: 400 });

    const svc = base44.asServiceRole.entities;
    const memberships = await svc.TeamMembership.filter(
      user.role === 'admin' ? { team_id, status: 'active' } : { team_id, coach_email: user.email, status: 'active' },
      '-created_date',
      500,
    );
    let authorized = new Set(memberships.map((m) => String(m.athlete_email || '').toLowerCase()).filter(Boolean));
    if (athlete_emails.length) {
      const wanted = new Set(athlete_emails.map((e) => String(e).toLowerCase()));
      authorized = new Set([...authorized].filter((e) => wanted.has(e)));
    }
    if (!authorized.size) return Response.json({ activities: [] });

    const results = await Promise.all([...authorized].map(async (email) => {
      const athlete = (await svc.User.filter({ email }, '-created_date', 1))[0];
      if (!athlete) return [];
      const { coachVisible: sharing } = await consentFor(svc, athlete);
      if (!Object.values(sharing).some(Boolean)) return [];
      const query: Record<string, unknown> = { user_email: email, import_status: 'imported' };
      if (from || to) query.started_at = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };
      const acts = await svc.Activity.filter(query, '-started_at', 200);
      return acts.map((a) => filterActivityForCoach(a, sharing)).filter(Boolean);
    }));

    const activities = results.flat();
    console.log(`[getTeamActivities] coach=${user.id} team=${team_id} athletes=${authorized.size} activities=${activities.length}`);
    return Response.json({ activities });
  } catch (error) {
    console.error('[getTeamActivities] error:', error.message);
    return Response.json({ error: 'Could not load team activities.' }, { status: 500 });
  }
});

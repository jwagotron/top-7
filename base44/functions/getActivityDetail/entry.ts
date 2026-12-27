// @ts-nocheck
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import {
  filterActivityForCoach,
  filterActivityDetailForCoach,
  filterDailyMetricForCoach,
  stripForbidden,
} from '../../shared/wearables/sharing.js';
import { computeReadinessSummary } from '../../shared/wearables/weather.js';
import { consentFor } from '../../shared/wearablesServer.ts';

function localDateForActivity(activity) {
  if (!activity?.started_at) return null;
  const ms = Date.parse(activity.started_at);
  if (!Number.isFinite(ms)) return null;
  const offsetSec = Number.isFinite(Number(activity.utc_offset_sec)) ? Number(activity.utc_offset_sec) : 0;
  return new Date(ms + offsetSec * 1000).toISOString().slice(0, 10);
}

function shiftDate(ymd, days) {
  if (!ymd) return null;
  const ms = Date.parse(`${ymd}T12:00:00Z`);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms + days * 86400000).toISOString().slice(0, 10);
}

/**
 * Load one workout's complete detail:
 * - Activity summary (with running dynamics, coarse location_label, weather)
 * - ActivityDetail (non-GPS laps + downsampled samples, when available)
 * - Previous-night DailyMetric (sleep score/duration, HRV, stress, Body Battery, resting HR)
 * - Clearly labeled Top 7 Readiness summary computed from Garmin's native health metrics
 *
 * Access control:
 * - Athlete (own activity) or Admin: full view
 * - Active coach of the athlete's team: filtered by ConsentLedger coachVisible sharing categories
 * - Everyone else: 403 Forbidden
 */
Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch(() => null);
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const activityId = body?.activity_id ? String(body.activity_id).trim() : '';
    if (!activityId) return Response.json({ error: 'activity_id is required' }, { status: 400 });

    const svc = base44.asServiceRole.entities;
    let activity = null;
    try {
      activity = await svc.Activity.get(activityId);
    } catch {
      const rows = await svc.Activity.filter({ id: activityId }, '-created_date', 1);
      activity = rows[0] || null;
    }
    if (!activity) return Response.json({ error: 'Activity not found' }, { status: 404 });

    const athleteEmail = String(activity.user_email || '').toLowerCase();
    const viewerEmail = String(user.email || '').toLowerCase();
    let viewerRole = null;

    if (user.role === 'admin') {
      viewerRole = 'admin';
    } else if (viewerEmail && viewerEmail === athleteEmail) {
      viewerRole = 'athlete';
    } else {
      const memberships = await svc.TeamMembership.filter(
        { coach_email: viewerEmail, athlete_email: athleteEmail, status: 'active' },
        '-created_date',
        1,
      );
      if (memberships.length > 0) viewerRole = 'coach';
    }

    if (!viewerRole) return Response.json({ error: 'Forbidden' }, { status: 403 });

    // Load ActivityDetail (non-GPS laps & samples) if present
    let detail = null;
    const byActId = await svc.ActivityDetail.filter(
      { user_email: athleteEmail, activity_id: activity.id },
      '-created_date',
      1,
    );
    detail = byActId[0] || null;
    if (!detail && activity.external_id) {
      const byExtId = await svc.ActivityDetail.filter(
        { user_email: athleteEmail, external_id: String(activity.external_id) },
        '-created_date',
        1,
      );
      detail = byExtId[0] || null;
    }

    // Load previous-night DailyMetric (matching workout local date, falling back to prior day)
    const localDate = localDateForActivity(activity);
    let previousNightMetric = null;
    if (localDate) {
      const sameDay = await svc.DailyMetric.filter(
        { user_email: athleteEmail, date: localDate },
        '-created_date',
        5,
      );
      previousNightMetric = sameDay[0] || null;
      if (!previousNightMetric) {
        const priorDate = shiftDate(localDate, -1);
        if (priorDate) {
          const priorDay = await svc.DailyMetric.filter(
            { user_email: athleteEmail, date: priorDate },
            '-created_date',
            5,
          );
          previousNightMetric = priorDay[0] || null;
        }
      }
    }

    let sharing = { workouts: true, heart_rate: true, sleep: true, hrv: true, readiness: true };
    let outActivity = stripForbidden(activity);
    let outDetail = detail;
    let outMetric = previousNightMetric;

    if (viewerRole === 'coach') {
      const athlete = (await svc.User.filter({ email: athleteEmail }, '-created_date', 1))[0];
      if (!athlete) return Response.json({ error: 'Athlete not found' }, { status: 404 });
      const { coachVisible } = await consentFor(svc, athlete);
      sharing = coachVisible;
      outActivity = filterActivityForCoach(activity, sharing);
      if (!outActivity) {
        return Response.json({ error: 'Athlete has not shared workout data with coaches.' }, { status: 403 });
      }
      outDetail = filterActivityDetailForCoach(detail, sharing);
      outMetric = filterDailyMetricForCoach(previousNightMetric, sharing);
    }

    const readinessSummary = computeReadinessSummary(outMetric);

    return Response.json({
      activity: outActivity,
      detail: outDetail,
      previousNightMetric: outMetric,
      readinessSummary,
      sharing,
      viewerRole,
    });
  } catch (error) {
    console.error('[getActivityDetail] error:', error.message);
    return Response.json({ error: 'Could not load workout details.' }, { status: 500 });
  }
});

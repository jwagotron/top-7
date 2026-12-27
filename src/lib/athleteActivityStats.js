/**
 * Pure helpers that turn synced wearable Activity records (Garmin, etc.)
 * into the "workout-like" completed-item shape used by useAthleteStats.
 * Kept free of React so they can be unit tested with node --test.
 */

/** Max Activity rows to load for an athlete's stats (covers a full year+). */
export const ACTIVITY_STATS_LIMIT = 1000;

/**
 * Local calendar date (YYYY-MM-DD) of an activity, using its UTC offset when known.
 * Same convention as localDate() in src/lib/wearables/normalize.js.
 * Returns null when started_at is missing or unparseable.
 */
export function activityLocalDate(activity) {
  if (!activity || !activity.started_at) return null;
  const t = new Date(activity.started_at).getTime();
  if (!Number.isFinite(t)) return null;
  const rawOff = Number(activity.utc_offset_sec);
  const off = Number.isFinite(rawOff) ? rawOff : 0;
  return new Date(t + off * 1000).toISOString().slice(0, 10);
}

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Convert one imported Activity into a completed item, or null if it should be skipped
 * (duplicate, not imported, or no usable start time).
 */
export function activityToCompletedItem(act) {
  if (!act || !act.id) return null;
  if (act.import_status && act.import_status !== 'imported') return null;
  const date = activityLocalDate(act);
  if (!date) return null;

  const seconds = num(act.moving_sec) > 0 ? num(act.moving_sec) : num(act.elapsed_sec);
  const sport = act.sport || 'other';
  const provider = act.provider || act.source || 'garmin';

  return {
    id: 'act-' + act.id,
    title: act.title || act.sport || 'Garmin Activity',
    sport,
    date,
    distance_km: num(act.distance_m) / 1000,
    duration_minutes: Math.round((seconds / 60) * 10) / 10,
    avg_hr: act.avg_hr ?? null,
    avg_pace_sec_per_km: act.avg_pace_sec_per_km ?? null,
    elevation_gain_m: act.elevation_gain_m ?? null,
    source: provider,
    linked_workout_id: act.linked_workout_id || null,
    _fromActivity: true,
  };
}

/** Convert a list of Activity rows, dropping skipped ones. Never throws. */
export function activitiesToCompletedItems(activities) {
  if (!Array.isArray(activities)) return [];
  return activities.map(activityToCompletedItem).filter(Boolean);
}

/**
 * Merges manual Workout entity records with WorkoutCompletion records and
 * synced Activity records into a unified array of objects shaped like:
 *   { id, title, sport, date, distance_km, duration_minutes, intensity, ... }
 */
export function buildCompletedItems(completions, plannedWorkouts, manualWorkouts, activities = []) {
  const comps = Array.isArray(completions) ? completions : [];
  const planned = Array.isArray(plannedWorkouts) ? plannedWorkouts : [];
  const manual = Array.isArray(manualWorkouts) ? manualWorkouts : [];

  // IDs of planned workouts that already have a manual log
  const manualCoveredIds = new Set(manual.map(w => w.planned_workout_id).filter(Boolean));

  const fromCompletions = comps
    .filter(c => c.status === 'completed')
    .map(c => {
      // Skip if a manual workout already covers this planned workout
      if (manualCoveredIds.has(c.planned_workout_id)) return null;
      const pw = planned.find(p => p.id === c.planned_workout_id);
      if (!pw) return null;
      return {
        id: `comp-${c.id}`,
        title: pw.title,
        sport: pw.sport,
        date: c.scheduled_date || pw.scheduled_date,
        distance_km: pw.target_distance_km || 0,
        duration_minutes: pw.target_duration_minutes || 0,
        intensity: pw.intensity,
        _fromCompletion: true,
      };
    })
    .filter(Boolean);

  // Synced activities: skip any explicitly linked to a manual Workout so it isn't counted twice.
  const manualIds = new Set(manual.map(w => w.id).filter(Boolean));
  const fromActivities = activitiesToCompletedItems(activities)
    .filter(a => !(a.linked_workout_id && manualIds.has(a.linked_workout_id)));

  return [...manual, ...fromCompletions, ...fromActivities];
}

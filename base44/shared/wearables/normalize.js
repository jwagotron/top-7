/**
 * Normalize activities from every source into one canonical shape (the proposed
 * Activity entity fields), then dedupe and match them to planned workouts.
 * Pure functions, no I/O: safe to copy into base44/shared for server functions.
 *
 * Source field names:
 * - Garmin Activity API summaries: based on Garmin's published push-summary format
 *   (summaryId, activityType, startTimeInSeconds, durationInSeconds, ...).
 *   PROVISIONAL: verify against the Garmin Developer Portal docs after approval.
 * - Google Health API Exercise data points: developers.google.com/health/reference
 *   (interval.startTime, metricsSummary.distanceMillimeters, ...).
 * - Native HealthKit / Health Connect workouts: @capgo/capacitor-health `Workout`
 *   (workoutType, duration, totalDistance, startDate, platformId, ...).
 * - Manual .fit import: output of base44/functions/parseFitFile.
 *
 * NO LOCATION: only the whitelisted fields below are ever copied, so GPS coordinates,
 * routes and raw files that a source sends are dropped here (Counsel memo: GPS is not
 * collected at all).
 */

export const PROVIDERS = ['garmin', 'google_health', 'apple_health', 'health_connect', 'fit_import', 'gpx_import', 'manual'];

/** Lower number wins when the same session arrives from more than one source. */
export const SOURCE_PRIORITY = {
  garmin: 1,
  google_health: 2,
  apple_health: 3,
  health_connect: 4,
  fit_import: 5,
  gpx_import: 6,
  manual: 7,
};

const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'string' ? Number(v) : v;
  return Number.isFinite(n) ? n : null;
};
const round = (v, digits = 0) => {
  if (v === null || v === undefined) return null;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};

/** Parse a protobuf Duration string like "3.5s" into seconds. */
export function parseDurationString(value) {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string') return null;
  const m = /^(-?\d+(?:\.\d+)?)s$/.exec(value.trim());
  return m ? Number(m[1]) : null;
}

export function paceSecPerKm(distanceM, seconds) {
  const d = num(distanceM);
  const t = num(seconds);
  if (!d || !t || d <= 0 || t <= 0) return null;
  return round(t / (d / 1000), 1);
}

export function formatPace(secPerKm) {
  if (!secPerKm) return '';
  const m = Math.floor(secPerKm / 60);
  const s = Math.round(secPerKm - m * 60);
  return s === 60 ? `${m + 1}:00` : `${m}:${String(s).padStart(2, '0')}`;
}

function mapSport(raw) {
  const t = String(raw || '').toUpperCase();
  if (/RUN|TRACK|TREADMILL|TRAIL|JOG/.test(t)) return 'run';
  if (/BIK|CYCL|RIDE/.test(t)) return 'bike';
  if (/SWIM/.test(t)) return 'swim';
  if (/STRENGTH|WEIGHT|CROSSFIT|CALISTHENIC|CORE|BODY_WEIGHT/.test(t)) return 'strength';
  return 'other';
}

function base(fields) {
  const a = {
    user_email: fields.user_email ? String(fields.user_email).toLowerCase() : null,
    provider: fields.provider,
    source: fields.provider,
    external_id: fields.external_id ? String(fields.external_id) : null,
    sport: fields.sport || 'other',
    title: fields.title || null,
    started_at: fields.started_at || null,
    utc_offset_sec: num(fields.utc_offset_sec),
    elapsed_sec: round(num(fields.elapsed_sec)),
    moving_sec: round(num(fields.moving_sec)),
    distance_m: round(num(fields.distance_m), 1),
    avg_hr: round(num(fields.avg_hr)),
    max_hr: round(num(fields.max_hr)),
    avg_cadence: round(num(fields.avg_cadence)),
    calories: round(num(fields.calories)),
    elevation_gain_m: round(num(fields.elevation_gain_m), 1),
    device_name: fields.device_name || null,
    splits: Array.isArray(fields.splits) && fields.splits.length ? fields.splits : null,
    hr_zones: fields.hr_zones || null,
    import_status: 'imported',
  };
  a.avg_pace_sec_per_km = num(fields.avg_pace_sec_per_km) ?? paceSecPerKm(a.distance_m, a.moving_sec || a.elapsed_sec);
  const optionalNumerics = [
    ['max_cadence', 0],
    ['best_pace_sec_per_km', 1],
    ['elevation_loss_m', 1],
    ['min_elevation_m', 1],
    ['max_elevation_m', 1],
    ['aerobic_te', 1],
    ['avg_stride_length_m', 2],
    ['avg_vertical_oscillation_cm', 1],
    ['avg_vertical_ratio', 1],
    ['avg_ground_contact_ms', 0],
    ['avg_gap_sec_per_km', 1],
    ['avg_power_w', 0],
    ['max_power_w', 0],
    ['normalized_power_w', 0],
    ['training_stress_score', 1],
    ['steps', 0],
    ['body_battery_drain', 0],
    ['lap_count', 0],
    ['best_lap_sec', 1],
  ];
  for (const [key, digits] of optionalNumerics) {
    const v = num(fields[key]);
    if (v !== null) a[key] = round(v, digits);
  }
  if (fields.detail_level) a.detail_level = fields.detail_level;
  if (!a.title) a.title = `${a.sport === 'run' ? 'Run' : a.sport.charAt(0).toUpperCase() + a.sport.slice(1)}`;
  return a;
}

/** Garmin Activity API summary (push). PROVISIONAL field names. */
export function normalizeGarminActivity(summary, userEmail) {
  if (!summary || summary.startTimeInSeconds == null) throw new Error('Garmin summary missing startTimeInSeconds');
  const maxSpeed = num(summary.maxSpeedInMetersPerSecond);
  const bestPace = num(summary.bestPaceInSecondsPerKilometer)
    ?? (summary.maxPaceInMinutesPerKilometer ? num(summary.maxPaceInMinutesPerKilometer) * 60 : null)
    ?? (maxSpeed && maxSpeed > 0.3 ? 1000 / maxSpeed : null);
  const rawStride = num(summary.averageStrideLength);
  const strideM = rawStride != null ? (rawStride > 5 ? rawStride / 100 : rawStride) : null;
  return base({
    user_email: userEmail,
    provider: 'garmin',
    external_id: summary.summaryId ?? summary.activityId,
    sport: mapSport(summary.activityType),
    title: summary.activityName || null,
    started_at: new Date(Number(summary.startTimeInSeconds) * 1000).toISOString(),
    utc_offset_sec: summary.startTimeOffsetInSeconds,
    elapsed_sec: summary.durationInSeconds,
    moving_sec: summary.movingDurationInSeconds,
    distance_m: summary.distanceInMeters,
    avg_hr: summary.averageHeartRateInBeatsPerMinute,
    max_hr: summary.maxHeartRateInBeatsPerMinute,
    avg_cadence: summary.averageRunCadenceInStepsPerMinute ?? summary.averageBikeCadenceInRoundsPerMinute,
    max_cadence: summary.maxRunCadenceInStepsPerMinute ?? summary.maxBikeCadenceInRoundsPerMinute,
    calories: summary.activeKilocalories,
    elevation_gain_m: summary.totalElevationGainInMeters,
    elevation_loss_m: summary.totalElevationLossInMeters,
    min_elevation_m: summary.minElevationInMeters,
    max_elevation_m: summary.maxElevationInMeters,
    aerobic_te: summary.aerobicTrainingEffect,
    avg_stride_length_m: strideM,
    avg_vertical_oscillation_cm: summary.averageVerticalOscillation,
    avg_vertical_ratio: summary.averageVerticalRatio,
    avg_ground_contact_ms: summary.averageGroundContactTime,
    avg_gap_sec_per_km: summary.averageGradeAdjustedPaceInSecondsPerKilometer,
    avg_power_w: summary.averagePowerInWatts,
    max_power_w: summary.maxPowerInWatts,
    normalized_power_w: summary.normalizedPowerInWatts,
    training_stress_score: summary.trainingStressScore,
    steps: summary.steps,
    body_battery_drain: summary.bodyBatteryDrain,
    lap_count: summary.numberOfLaps,
    best_lap_sec: summary.bestLapDurationInSeconds,
    device_name: summary.deviceName,
    avg_pace_sec_per_km: summary.averagePaceInMinutesPerKilometer ? summary.averagePaceInMinutesPerKilometer * 60 : null,
    best_pace_sec_per_km: bestPace,
  });
}

/** Google Health API DataPoint with an `exercise` payload. */
export function normalizeGoogleHealthExercise(dataPoint, userEmail) {
  const ex = dataPoint && dataPoint.exercise;
  if (!ex || !ex.interval || !ex.interval.startTime) throw new Error('Google Health data point has no exercise interval');
  const start = new Date(ex.interval.startTime);
  const end = ex.interval.endTime ? new Date(ex.interval.endTime) : null;
  const ms = ex.metricsSummary || {};
  const zones = ms.heartRateZoneDurations;
  return base({
    user_email: userEmail,
    provider: 'google_health',
    external_id: dataPoint.name,
    sport: mapSport(ex.exerciseType),
    title: ex.displayName,
    started_at: start.toISOString(),
    utc_offset_sec: parseDurationString(ex.interval.startUtcOffset),
    elapsed_sec: end ? (end - start) / 1000 : null,
    moving_sec: parseDurationString(ex.activeDuration),
    distance_m: ms.distanceMillimeters != null ? num(ms.distanceMillimeters) / 1000 : null,
    avg_hr: ms.averageHeartRateBeatsPerMinute,
    calories: ms.caloriesKcal,
    elevation_gain_m: ms.elevationGainMillimeters != null ? num(ms.elevationGainMillimeters) / 1000 : null,
    avg_pace_sec_per_km: ms.averagePaceSecondsPerMeter ? num(ms.averagePaceSecondsPerMeter) * 1000 : null,
    hr_zones: zones
      ? {
          light_sec: parseDurationString(zones.lightTime),
          moderate_sec: parseDurationString(zones.moderateTime),
          vigorous_sec: parseDurationString(zones.vigorousTime),
          peak_sec: parseDurationString(zones.peakTime),
        }
      : null,
  });
}

/** Native workout from @capgo/capacitor-health (HealthKit on iOS, Health Connect on Android). */
export function normalizeNativeWorkout(workout, userEmail, platform) {
  if (!workout || !workout.startDate) throw new Error('Native workout missing startDate');
  if (!['apple_health', 'health_connect'].includes(platform)) throw new Error('platform must be apple_health or health_connect');
  const start = new Date(workout.startDate);
  const end = workout.endDate ? new Date(workout.endDate) : null;
  return base({
    user_email: userEmail,
    provider: platform,
    external_id: workout.platformId,
    sport: mapSport(workout.workoutType),
    started_at: start.toISOString(),
    elapsed_sec: workout.duration ?? (end ? (end - start) / 1000 : null),
    distance_m: workout.totalDistance,
    calories: workout.totalEnergyBurned,
    device_name: workout.sourceName,
  });
}

/**
 * parseFitFile output (date only, no start time). Uses local noon of that date as a
 * stand-in start so dedupe falls back to date + duration matching.
 */
export function normalizeFitImport(parsed, userEmail) {
  if (!parsed || !parsed.date) throw new Error('FIT import missing date');
  const started = new Date(`${parsed.date}T12:00:00Z`);
  return {
    ...base({
      user_email: userEmail,
      provider: 'fit_import',
      sport: parsed.sport || 'run',
      title: parsed.title,
      started_at: started.toISOString(),
      elapsed_sec: parsed.duration_minutes != null ? parsed.duration_minutes * 60 : null,
      distance_m: parsed.distance_km != null ? parsed.distance_km * 1000 : null,
      avg_hr: parsed.avg_heart_rate,
      max_hr: parsed.max_heart_rate,
      avg_cadence: parsed.cadence,
      calories: parsed.calories,
      elevation_gain_m: parsed.elevation_gain,
      splits: parsed.splits,
    }),
    start_time_approximate: true,
  };
}

/** Local calendar date (YYYY-MM-DD) of an activity, using its UTC offset when known. */
export function localDate(activity, fallbackOffsetSec = 0) {
  const t = new Date(activity.started_at).getTime();
  const off = activity.utc_offset_sec ?? fallbackOffsetSec;
  return new Date(t + off * 1000).toISOString().slice(0, 10);
}

/**
 * Do two activities describe the same session?
 * Exact start: within startTolSec and durations within durTolPct.
 * Approximate start (FIT import): same local date, same sport, duration within
 * durTolPct and distance within distTolPct.
 */
export function isSameSession(a, b, { startTolSec = 120, durTolPct = 0.05, distTolPct = 0.05 } = {}) {
  if (!a || !b || a.user_email !== b.user_email) return false;
  if (a.provider === b.provider && a.external_id && a.external_id === b.external_id) return true;
  const within = (x, y, pct) => {
    if (x == null || y == null) return true; // unknown does not block a match
    const big = Math.max(x, y);
    return big === 0 ? true : Math.abs(x - y) / big <= pct;
  };
  const durOk = within(a.elapsed_sec, b.elapsed_sec, durTolPct);
  const distOk = within(a.distance_m, b.distance_m, distTolPct);
  if (a.start_time_approximate || b.start_time_approximate) {
    if (a.elapsed_sec == null || b.elapsed_sec == null) return false;
    return localDate(a) === localDate(b) && a.sport === b.sport && durOk && distOk;
  }
  const dt = Math.abs(new Date(a.started_at) - new Date(b.started_at)) / 1000;
  return dt <= startTolSec && durOk && distOk;
}

function rank(activity, primaryProvider) {
  if (primaryProvider && activity.provider === primaryProvider) return 0;
  return SOURCE_PRIORITY[activity.provider] ?? 99;
}

/**
 * Group duplicates and choose one primary per session.
 * Duplicates are linked (duplicate_of), never deleted.
 * @returns {{primary: object[], duplicates: object[]}}
 */
export function dedupeActivities(activities = [], { primaryProvider } = {}) {
  const sorted = [...activities].sort(
    (x, y) => rank(x, primaryProvider) - rank(y, primaryProvider) || String(x.started_at).localeCompare(String(y.started_at)) || String(x.external_id).localeCompare(String(y.external_id)),
  );
  const primary = [];
  const duplicates = [];
  for (const act of sorted) {
    const keeper = primary.find((p) => isSameSession(p, act));
    if (keeper) {
      duplicates.push({ ...act, import_status: 'duplicate', duplicate_of: keeper.external_id || keeper.id || null, duplicate_of_provider: keeper.provider });
    } else {
      primary.push({ ...act, duplicate_of: null });
    }
  }
  primary.sort((x, y) => String(x.started_at).localeCompare(String(y.started_at)));
  return { primary, duplicates };
}

/**
 * Pick the planned workout this activity fulfils: same athlete, same local date,
 * compatible sport, closest planned distance (or duration). Returns the id or null.
 * planned: PlannedWorkout records [{id, assigned_to, scheduled_date, sport?, target_distance_km?, target_duration_minutes?}]
 */
export function matchActivityToPlan(activity, planned = []) {
  if (!activity) return null;
  const day = localDate(activity);
  const candidates = planned.filter(
    (p) => p && (p.scheduled_date || p.date) === day && (!p.assigned_to || String(p.assigned_to).toLowerCase() === activity.user_email) && (!p.sport || p.sport === activity.sport),
  );
  if (!candidates.length) return null;
  const score = (p) => {
    const km = p.target_distance_km ?? p.distance_km;
    const mins = p.target_duration_minutes ?? p.duration_minutes;
    if (km != null && activity.distance_m != null) return Math.abs(km * 1000 - activity.distance_m) / Math.max(km * 1000, 1);
    if (mins != null && activity.elapsed_sec != null) return Math.abs(mins * 60 - activity.elapsed_sec) / Math.max(mins * 60, 1);
    return 0.5;
  };
  return candidates.map((p) => ({ p, s: score(p) })).sort((a, b) => a.s - b.s || String(a.p.id).localeCompare(String(b.p.id)))[0].p.id;
}

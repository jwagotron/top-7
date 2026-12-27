/**
 * Data categories, collection scope and coach sharing.
 *
 * Counsel memo (Dec 6 2026), adopted by Overlord:
 * - NOTHING is shared with coaches by default, activity summaries included. Every
 *   coach-visible category is an explicit opt-in. Presets are offered, none pre-selected.
 * - GPS / routes / location are NOT collected at all (not just hidden).
 * - Sharing can never exceed what was consented for collection.
 */

export const DATA_CATEGORIES = [
  {
    key: 'workouts',
    label: 'Workouts',
    description: 'Date, type, distance, time, pace, cadence, elevation gain, calories and splits.',
    activityFields: [
      'started_at', 'utc_offset_sec', 'sport', 'title', 'distance_m', 'elapsed_sec', 'moving_sec',
      'avg_pace_sec_per_km', 'best_pace_sec_per_km', 'avg_cadence', 'max_cadence',
      'elevation_gain_m', 'elevation_loss_m', 'min_elevation_m', 'max_elevation_m',
      'calories', 'aerobic_te', 'avg_stride_length_m', 'avg_vertical_oscillation_cm',
      'avg_vertical_ratio', 'avg_ground_contact_ms', 'avg_gap_sec_per_km',
      'avg_power_w', 'max_power_w', 'normalized_power_w', 'training_stress_score',
      'steps', 'body_battery_drain', 'lap_count', 'best_lap_sec', 'detail_level',
      'location_label', 'weather', 'device_name',
      'splits', 'provider', 'linked_workout_id', 'linked_planned_workout_id',
    ],
    dailyFields: ['steps'],
  },
  {
    key: 'heart_rate',
    label: 'Heart rate during workouts',
    description: 'Average and maximum heart rate and time in heart-rate zones.',
    activityFields: ['avg_hr', 'max_hr', 'hr_zones'],
    dailyFields: [],
  },
  {
    key: 'sleep',
    label: 'Sleep',
    description: 'Nightly sleep duration and sleep score.',
    activityFields: [],
    dailyFields: ['sleep_seconds', 'sleep_score'],
  },
  {
    key: 'hrv',
    label: 'Heart rate variability and resting heart rate',
    description: 'Overnight HRV and resting heart rate.',
    activityFields: [],
    dailyFields: ['hrv_ms', 'resting_hr'],
  },
  {
    key: 'readiness',
    label: 'Readiness and recovery scores',
    description: 'Readiness, stress and body-battery style estimates from the watch.',
    activityFields: [],
    dailyFields: ['readiness_score', 'stress_score', 'body_battery'],
  },
];

/** Never collected. Listed so consent screens can say so explicitly. */
export const NOT_COLLECTED = ['GPS location, routes and maps'];

/** Fields that must never be stored or shown, whatever the source sends. */
export const FORBIDDEN_FIELDS = ['route_polyline', 'start_lat', 'start_lon', 'end_lat', 'end_lon', 'latitude', 'longitude', 'lat', 'lon', 'route', 'route_file_uri', 'polyline', 'samples_gps', 'fit_file_url', 'raw_payload'];

export const CATEGORY_KEYS = DATA_CATEGORIES.map((c) => c.key);
const byKey = Object.fromEntries(DATA_CATEGORIES.map((c) => [c.key, c]));

/** Nothing on by default. */
export const DEFAULT_SHARING = Object.freeze(Object.fromEntries(CATEGORY_KEYS.map((k) => [k, false])));
export const DEFAULT_COLLECTION = DEFAULT_SHARING;

/** One-tap presets. None is pre-selected in the UI. */
export const SHARING_PRESETS = [
  { key: 'workouts_only', label: 'Workouts only', categories: ['workouts'] },
  { key: 'workouts_hr', label: 'Workouts + heart rate', categories: ['workouts', 'heart_rate'] },
  { key: 'workouts_recovery', label: 'Workouts + recovery', categories: ['workouts', 'heart_rate', 'sleep', 'hrv', 'readiness'] },
];

/** Coerce to {category: boolean}; unknown keys dropped; missing = false. */
export function normalizeCategories(partial = {}) {
  const out = {};
  for (const key of CATEGORY_KEYS) out[key] = Boolean(partial && partial[key]);
  return out;
}
// Back-compat alias used by earlier code.
export const normalizeSharing = normalizeCategories;

export function presetToCategories(presetKey) {
  const p = SHARING_PRESETS.find((x) => x.key === presetKey);
  if (!p) throw new Error(`Unknown preset ${presetKey}`);
  return normalizeCategories(Object.fromEntries(p.categories.map((k) => [k, true])));
}

export function revokeAll() {
  return { ...DEFAULT_SHARING };
}
export const revokeAllSharing = revokeAll;

/** Sharing is capped by collection: you can't share what isn't collected. */
export function capSharingToCollection(sharing, collection) {
  const s = normalizeCategories(sharing);
  const c = normalizeCategories(collection);
  return Object.fromEntries(CATEGORY_KEYS.map((k) => [k, s[k] && c[k]]));
}

/** Most protective of two consents (teen vs guardian): a category is on only if both say on. */
export function intersectCategories(a, b) {
  const x = normalizeCategories(a);
  const y = normalizeCategories(b);
  return Object.fromEntries(CATEGORY_KEYS.map((k) => [k, x[k] && y[k]]));
}

function pick(obj, fields) {
  const out = {};
  for (const f of fields) if (obj[f] !== undefined) out[f] = obj[f];
  return out;
}

/** Remove anything location-like or raw. Applied at ingestion AND before display. */
export function stripForbidden(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  const out = { ...obj };
  for (const f of FORBIDDEN_FIELDS) delete out[f];
  return out;
}

/** Activity as a coach may see it, or null when nothing about workouts is shared. */
export function filterActivityForCoach(activity, sharing) {
  if (!activity) return null;
  const s = normalizeCategories(sharing);
  if (!s.workouts && !s.heart_rate) return null;
  const fields = ['id', 'user_email'];
  if (s.workouts) fields.push(...byKey.workouts.activityFields);
  else fields.push('started_at', 'sport'); // minimal context for HR-only sharing
  if (s.heart_rate) fields.push(...byKey.heart_rate.activityFields);
  const out = stripForbidden(pick(activity, fields));
  if (Array.isArray(out.splits)) {
    out.splits = out.splits.map((sp) => {
      const copy = stripForbidden({ ...sp });
      if (!s.heart_rate) delete copy.heart_rate;
      return copy;
    });
  }
  return out;
}

/** ActivityDetail (laps + samples) as a coach may see it, respecting workouts & heart_rate sharing. */
export function filterActivityDetailForCoach(detail, sharing) {
  if (!detail) return null;
  const s = normalizeCategories(sharing);
  if (!s.workouts && !s.heart_rate) return null;
  const filterLap = (lap) => {
    const clean = stripForbidden({ ...lap });
    if (!s.heart_rate) {
      delete clean.avg_hr;
      delete clean.max_hr;
      delete clean.heart_rate;
    }
    if (!s.workouts) {
      const hrOnly = {};
      if (clean.index != null) hrOnly.index = clean.index;
      if (clean.start_sec != null) hrOnly.start_sec = clean.start_sec;
      if (clean.duration_sec != null) hrOnly.duration_sec = clean.duration_sec;
      if (clean.avg_hr != null) hrOnly.avg_hr = clean.avg_hr;
      if (clean.max_hr != null) hrOnly.max_hr = clean.max_hr;
      return hrOnly;
    }
    return clean;
  };
  const filterSample = (pt) => {
    const clean = stripForbidden({ ...pt });
    if (!s.heart_rate) delete clean.hr;
    if (!s.workouts) {
      const hrOnly = {};
      if (clean.t != null) hrOnly.t = clean.t;
      if (clean.d != null) hrOnly.d = clean.d;
      if (clean.hr != null) hrOnly.hr = clean.hr;
      return hrOnly;
    }
    return clean;
  };
  return {
    id: detail.id,
    activity_id: detail.activity_id,
    provider: detail.provider || 'garmin',
    laps: Array.isArray(detail.laps) ? detail.laps.map(filterLap) : [],
    samples: Array.isArray(detail.samples) ? detail.samples.map(filterSample) : [],
  };
}

/** Daily metric as a coach may see it, or null when nothing daily is shared. */
export function filterDailyMetricForCoach(metric, sharing) {
  if (!metric) return null;
  const s = normalizeCategories(sharing);
  const fields = [];
  for (const key of CATEGORY_KEYS) if (s[key]) fields.push(...byKey[key].dailyFields);
  if (!fields.length) return null;
  return pick(metric, ['id', 'user_email', 'date', 'provider', ...fields]);
}

/** Plain-language summary for the "what your coach sees" panel. */
export function describeCategories(categories) {
  const s = normalizeCategories(categories);
  return {
    on: DATA_CATEGORIES.filter((c) => s[c.key]).map((c) => c.label),
    off: DATA_CATEGORIES.filter((c) => !s[c.key]).map((c) => c.label),
  };
}
export function describeSharing(sharing) {
  const d = describeCategories(sharing);
  return { shared: d.on, notShared: d.off };
}

/** Minimal provider scopes for a set of collected categories (no location scopes ever). */
export function requiredScopes(provider, collection) {
  const c = normalizeCategories(collection);
  const any = CATEGORY_KEYS.some((k) => c[k]);
  if (!any) return [];
  if (provider === 'google_health') {
    const base = 'https://www.googleapis.com/auth/googlehealth.';
    const scopes = new Set();
    if (c.workouts || c.heart_rate) scopes.add(`${base}activity_and_fitness.readonly`);
    if (c.heart_rate || c.hrv || c.readiness) scopes.add(`${base}health_metrics_and_measurements.readonly`);
    if (c.sleep) scopes.add(`${base}sleep.readonly`);
    return [...scopes];
  }
  if (provider === 'garmin') {
    // Garmin grants by API/program, not per-field scopes. Use summaries only:
    // Activity API summaries (no activity details/GPS samples, no FIT files);
    // Health API dailies/sleep/HRV only when those categories are collected.
    const apis = new Set();
    if (c.workouts || c.heart_rate) apis.add('activity_summaries');
    if (c.sleep) apis.add('health_sleeps');
    if (c.hrv) apis.add('health_hrv');
    if (c.readiness || c.hrv) apis.add('health_dailies');
    return [...apis];
  }
  return [];
}

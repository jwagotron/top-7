/**
 * What a coach can see. Defaults (Overlord, Dec 6 2026): activity summaries ON;
 * sleep, HRV and readiness opt-in; GPS routes OFF. Athletes and guardians can see
 * exactly what is shared and revoke it at any time.
 */
export const SHARE_CATEGORIES = [
  {
    key: 'activity_summaries',
    label: 'Workout summaries',
    description: 'Date, sport, distance, time, pace, average and max heart rate, cadence, elevation and splits.',
    fields: ['started_at', 'sport', 'title', 'distance_m', 'elapsed_sec', 'moving_sec', 'avg_pace_sec_per_km', 'avg_hr', 'max_hr', 'avg_cadence', 'elevation_gain_m', 'calories', 'splits', 'hr_zones', 'provider', 'linked_workout_id'],
    defaultOn: true,
  },
  {
    key: 'sleep',
    label: 'Sleep',
    description: 'Nightly sleep duration and sleep score.',
    fields: ['sleep_seconds', 'sleep_score'],
    defaultOn: false,
  },
  {
    key: 'hrv',
    label: 'Heart rate variability and resting heart rate',
    description: 'Overnight HRV and resting heart rate.',
    fields: ['hrv_ms', 'resting_hr'],
    defaultOn: false,
  },
  {
    key: 'readiness',
    label: 'Readiness and recovery',
    description: 'Readiness, stress and body-battery style scores from your watch.',
    fields: ['readiness_score', 'stress_score', 'body_battery'],
    defaultOn: false,
  },
  {
    key: 'gps_routes',
    label: 'GPS routes and maps',
    description: 'Where you ran. Off by default to protect your location.',
    fields: ['route_polyline', 'start_lat', 'start_lon'],
    defaultOn: false,
  },
];

const KEYS = SHARE_CATEGORIES.map((c) => c.key);
const ALWAYS_HIDDEN = ['raw_payload', 'fit_file_url', 'external_user_id'];
const ACTIVITY_IDENTITY = ['id', 'user_email'];
const DAILY_IDENTITY = ['id', 'user_email', 'date', 'provider'];

export const DEFAULT_SHARING = Object.freeze(
  Object.fromEntries(SHARE_CATEGORIES.map((c) => [c.key, c.defaultOn])),
);

/** Fill missing keys with defaults; coerce to booleans; drop unknown keys. */
export function normalizeSharing(partial = {}) {
  const out = {};
  for (const key of KEYS) {
    const v = partial ? partial[key] : undefined;
    out[key] = v === undefined || v === null ? DEFAULT_SHARING[key] : Boolean(v);
  }
  return out;
}

export function revokeAllSharing() {
  return Object.fromEntries(KEYS.map((k) => [k, false]));
}

function pick(obj, fields) {
  const out = {};
  for (const f of fields) if (obj[f] !== undefined) out[f] = obj[f];
  return out;
}

/** Activity as a coach may see it, or null when summaries are not shared. */
export function filterActivityForCoach(activity, sharing) {
  if (!activity) return null;
  const s = normalizeSharing(sharing);
  if (!s.activity_summaries) return null;
  const allowed = [...ACTIVITY_IDENTITY, ...SHARE_CATEGORIES.find((c) => c.key === 'activity_summaries').fields];
  if (s.gps_routes) allowed.push(...SHARE_CATEGORIES.find((c) => c.key === 'gps_routes').fields);
  const out = pick(activity, allowed);
  for (const f of ALWAYS_HIDDEN) delete out[f];
  return out;
}

/** Daily wellness metric as a coach may see it, or null when nothing is shared. */
export function filterDailyMetricForCoach(metric, sharing) {
  if (!metric) return null;
  const s = normalizeSharing(sharing);
  const fields = [];
  for (const key of ['sleep', 'hrv', 'readiness']) {
    if (s[key]) fields.push(...SHARE_CATEGORIES.find((c) => c.key === key).fields);
  }
  if (!fields.length) return null;
  return pick(metric, [...DAILY_IDENTITY, ...fields]);
}

/** Plain-language list for the "what your coach sees" panel. */
export function describeSharing(sharing) {
  const s = normalizeSharing(sharing);
  return {
    shared: SHARE_CATEGORIES.filter((c) => s[c.key]).map((c) => c.label),
    notShared: SHARE_CATEGORIES.filter((c) => !s[c.key]).map((c) => c.label),
  };
}

/** Map sharing to the proposed DeviceConnection fields. */
export function sharingToConnectionFields(sharing) {
  const s = normalizeSharing(sharing);
  return {
    share_activity_summaries: s.activity_summaries,
    share_sleep: s.sleep,
    share_hrv: s.hrv,
    share_readiness: s.readiness,
    share_gps_routes: s.gps_routes,
  };
}

export function connectionFieldsToSharing(conn = {}) {
  return normalizeSharing({
    activity_summaries: conn.share_activity_summaries,
    sleep: conn.share_sleep,
    hrv: conn.share_hrv,
    readiness: conn.share_readiness,
    gps_routes: conn.share_gps_routes,
  });
}

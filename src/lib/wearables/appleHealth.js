/**
 * Apple Health / HealthKit normalization helpers for Top 7.
 *
 * Pure ES module: works in Deno backend functions, Node tests, and browser code.
 * Privacy guarantee (Counsel no-GPS rule):
 * - Top 7 never requests HKWorkoutRoute or CoreLocation permissions.
 * - Any GPS, coordinate, route, or polyline fields are recursively stripped before
 *   normalization and again on output.
 */

const GPS_KEY_RE = /(?:^|_)(?:lat|lon|lng|latitude|longitude|gps|route|routes|polyline|coord|coords|coordinate|coordinates|geo|geohash|trackpoint|trackpoints|waypoints|startlat|startlon|endlat|endlon|location_points|workout_route)(?:$|_)/i;

const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'string' ? Number(v) : v;
  return Number.isFinite(n) ? n : null;
};

const roundN = (v, digits = 0) => {
  const n = num(v);
  if (n === null) return null;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
};

/** Recursively strip any GPS/route/coordinate keys from an arbitrary payload. */
export function stripAppleHealthGps(value) {
  if (Array.isArray(value)) {
    return value.map((item) => stripAppleHealthGps(item));
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (GPS_KEY_RE.test(k)) continue;
      out[k] = stripAppleHealthGps(v);
    }
    return out;
  }
  return value;
}

/** Map Apple Health / HKWorkoutActivityType strings to Top 7 canonical sport enum. */
export function mapAppleWorkoutSport(rawType) {
  const t = String(rawType || '').toLowerCase();
  if (/run|jog|track|treadmill|trail/.test(t)) return 'run';
  if (/cycl|bik|ride/.test(t)) return 'bike';
  if (/swim/.test(t)) return 'swim';
  if (/strength|weight|functional|core|cross/.test(t)) return 'strength';
  return 'other';
}

function defaultWorkoutTitle(rawType, sport) {
  const t = String(rawType || '').toLowerCase();
  if (/walk/.test(t)) return 'Apple Watch Walk';
  if (/hik/.test(t)) return 'Apple Watch Hike';
  if (/treadmill/.test(t)) return 'Treadmill Run';
  if (/trail/.test(t)) return 'Trail Run';
  if (sport === 'run') return 'Apple Watch Run';
  if (sport === 'bike') return 'Apple Watch Ride';
  if (sport === 'swim') return 'Apple Watch Swim';
  if (sport === 'strength') return 'Apple Watch Strength';
  return 'Apple Watch Workout';
}

function toIsoTimestamp(v) {
  if (!v) return null;
  if (typeof v === 'number' && Number.isFinite(v)) {
    const ms = v > 1e12 ? v : v * 1000;
    return new Date(ms).toISOString();
  }
  const ms = Date.parse(String(v));
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function sanitizeCoarseLocationLabel(label) {
  if (!label || typeof label !== 'string') return null;
  const cleaned = label.trim().replace(/\s+/g, ' ');
  if (!cleaned || cleaned.length < 2 || cleaned.length > 80) return null;
  // Reject anything that looks like lat/lon coordinates
  if (/[-+]?\d{1,3}\.\d{3,}\s*,\s*[-+]?\d{1,3}\.\d{3,}/.test(cleaned)) return null;
  return cleaned;
}

/**
 * Normalize an Apple Health / HealthKit workout into a canonical Top 7 Activity record.
 * Strictly zero GPS coordinates.
 */
export function normalizeAppleHealthWorkout(raw, userEmail) {
  const safe = stripAppleHealthGps(raw || {});
  const externalId = safe.external_id ?? safe.externalId ?? safe.uuid ?? safe.id;
  if (!externalId) throw new Error('Apple Health workout missing external_id / uuid');

  const startedAt = toIsoTimestamp(safe.started_at ?? safe.startedAt ?? safe.startDate ?? safe.start_date);
  if (!startedAt) throw new Error('Apple Health workout missing valid started_at / startDate');

  const rawType = safe.activity_type ?? safe.activityType ?? safe.workoutType ?? safe.workout_type ?? safe.sport;
  const sport = mapAppleWorkoutSport(rawType);

  const durationSec = roundN(safe.duration_sec ?? safe.durationSec ?? safe.elapsed_sec ?? safe.duration, 0);
  const movingSec = roundN(safe.moving_sec ?? safe.movingSec ?? durationSec, 0);
  const distanceM = roundN(safe.distance_m ?? safe.distanceM ?? safe.distanceMeters ?? safe.totalDistance, 1);

  let avgPace = roundN(safe.avg_pace_sec_per_km ?? safe.avgPaceSecPerKm, 1);
  if (avgPace == null && distanceM != null && distanceM > 0 && durationSec != null && durationSec > 0) {
    avgPace = roundN(durationSec / (distanceM / 1000), 1);
  }

  const avgStrideM = roundN(safe.avg_stride_length_m ?? safe.avgStrideLengthM, 2);
  const avgVoCm = roundN(safe.avg_vertical_oscillation_cm ?? safe.avgVerticalOscillationCm, 1);
  let avgVerticalRatio = roundN(safe.avg_vertical_ratio ?? safe.avgVerticalRatio, 1);
  if (avgVerticalRatio == null && avgVoCm != null && avgStrideM != null && avgStrideM > 0) {
    avgVerticalRatio = roundN((avgVoCm / (avgStrideM * 100)) * 100, 1);
  }

  const laps = Array.isArray(safe.laps) ? safe.laps : [];
  const samples = Array.isArray(safe.samples) ? safe.samples : [];
  const lapCount = roundN(safe.lap_count ?? safe.lapCount ?? (laps.length > 0 ? laps.length : null), 0);
  const detailLevel = safe.detail_level === 'full' || laps.length > 0 || samples.length > 0 ? 'full' : 'summary';

  const title = (typeof safe.title === 'string' && safe.title.trim())
    ? safe.title.trim().slice(0, 120)
    : defaultWorkoutTitle(rawType, sport);

  const locationLabel = sanitizeCoarseLocationLabel(safe.location_label ?? safe.locationLabel);

  const out = {
    user_email: userEmail ? String(userEmail).toLowerCase() : (safe.user_email ? String(safe.user_email).toLowerCase() : null),
    provider: 'apple_health',
    source: 'apple_health',
    external_id: String(externalId),
    title,
    sport,
    started_at: startedAt,
    utc_offset_sec: roundN(safe.utc_offset_sec ?? safe.utcOffsetSec, 0),
    elapsed_sec: durationSec,
    moving_sec: movingSec,
    distance_m: distanceM,
    avg_pace_sec_per_km: avgPace,
    best_pace_sec_per_km: roundN(safe.best_pace_sec_per_km ?? safe.bestPaceSecPerKm, 1),
    avg_hr: roundN(safe.avg_hr ?? safe.avgHr, 0),
    max_hr: roundN(safe.max_hr ?? safe.maxHr, 0),
    calories: roundN(safe.calories ?? safe.activeCalories ?? safe.active_calories, 0),
    elevation_gain_m: roundN(safe.elevation_gain_m ?? safe.elevationGainM ?? safe.elevationGainMeters, 1),
    elevation_loss_m: roundN(safe.elevation_loss_m ?? safe.elevationLossM, 1),
    avg_cadence: roundN(safe.avg_cadence ?? safe.avgCadence, 0),
    max_cadence: roundN(safe.max_cadence ?? safe.maxCadence, 0),
    avg_stride_length_m: avgStrideM,
    avg_ground_contact_ms: roundN(safe.avg_ground_contact_ms ?? safe.avgGroundContactMs, 0),
    avg_vertical_oscillation_cm: avgVoCm,
    avg_vertical_ratio: avgVerticalRatio,
    avg_power_w: roundN(safe.avg_power_w ?? safe.avgPowerW, 0),
    max_power_w: roundN(safe.max_power_w ?? safe.maxPowerW, 0),
    steps: roundN(safe.steps, 0),
    lap_count: lapCount,
    best_lap_sec: roundN(safe.best_lap_sec ?? safe.bestLapSec, 1),
    detail_level: detailLevel,
    device_name: (typeof (safe.device_name ?? safe.deviceName ?? safe.deviceModel) === 'string' && String(safe.device_name ?? safe.deviceName ?? safe.deviceModel).trim())
      ? String(safe.device_name ?? safe.deviceName ?? safe.deviceModel).trim().slice(0, 80)
      : 'Apple Watch',
    import_status: 'imported',
  };

  if (locationLabel) out.location_label = locationLabel;

  // Drop null/undefined optional fields cleanly so entity patches stay tidy
  const clean = {};
  for (const [k, v] of Object.entries(out)) {
    if (v !== null && v !== undefined) clean[k] = v;
  }
  return stripAppleHealthGps(clean);
}

/**
 * Normalize Apple Health workout laps and time-series samples into ActivityDetail.
 * Caps samples at maxSamples (default 400) and strictly strips any GPS fields.
 */
export function normalizeAppleHealthActivityDetail(raw, userEmail, { maxSamples = 400 } = {}) {
  const safe = stripAppleHealthGps(raw || {});
  const externalId = safe.external_id ?? safe.externalId ?? safe.uuid ?? safe.id;
  if (!externalId) throw new Error('Apple Health detail missing external_id / uuid');

  const rawLaps = Array.isArray(safe.laps) ? safe.laps : [];
  const laps = rawLaps.map((lap, idx) => {
    const durSec = roundN(lap?.duration_sec ?? lap?.durationSec, 1);
    const distM = roundN(lap?.distance_m ?? lap?.distanceM ?? lap?.distanceMeters, 1);
    let pace = roundN(lap?.avg_pace_sec_per_km ?? lap?.avgPaceSecPerKm, 1);
    if (pace == null && durSec != null && distM != null && distM > 0) {
      pace = roundN(durSec / (distM / 1000), 1);
    }
    const out = { index: roundN(lap?.index, 0) ?? (idx + 1) };
    const startSec = roundN(lap?.start_sec ?? lap?.startSec, 1);
    if (startSec != null) out.start_sec = startSec;
    if (durSec != null) out.duration_sec = durSec;
    if (distM != null) out.distance_m = distM;
    if (pace != null) out.avg_pace_sec_per_km = pace;
    const avgHr = roundN(lap?.avg_hr ?? lap?.avgHr, 0);
    if (avgHr != null) out.avg_hr = avgHr;
    const maxHr = roundN(lap?.max_hr ?? lap?.maxHr, 0);
    if (maxHr != null) out.max_hr = maxHr;
    const avgCad = roundN(lap?.avg_cadence ?? lap?.avgCadence, 0);
    if (avgCad != null) out.avg_cadence = avgCad;
    const elevGain = roundN(lap?.elevation_gain_m ?? lap?.elevationGainM, 1);
    if (elevGain != null) out.elevation_gain_m = elevGain;
    const avgPow = roundN(lap?.avg_power_w ?? lap?.avgPowerW, 0);
    if (avgPow != null) out.avg_power_w = avgPow;
    const cal = roundN(lap?.calories, 0);
    if (cal != null) out.calories = cal;
    return out;
  });

  const rawSamples = Array.isArray(safe.samples) ? safe.samples : [];
  const cap = Math.max(10, Number(maxSamples) || 400);
  const picked = [];
  if (rawSamples.length <= cap) {
    for (let i = 0; i < rawSamples.length; i += 1) picked.push(rawSamples[i]);
  } else {
    const step = (rawSamples.length - 1) / (cap - 1);
    for (let i = 0; i < cap; i += 1) {
      const idx = i === cap - 1 ? rawSamples.length - 1 : Math.round(i * step);
      picked.push(rawSamples[idx]);
    }
  }

  const samples = [];
  for (const s of picked) {
    if (!s || typeof s !== 'object') continue;
    const pt = {};
    const tVal = roundN(s.t ?? s.elapsed_sec ?? s.elapsedSec, 0);
    if (tVal != null && tVal >= 0) pt.t = tVal;
    const dVal = roundN(s.d ?? s.distance_m ?? s.distanceM, 1);
    if (dVal != null && dVal >= 0) pt.d = dVal;
    const hrVal = roundN(s.hr ?? s.heartRate, 0);
    if (hrVal != null && hrVal > 0) pt.hr = hrVal;
    let paceVal = roundN(s.pace ?? s.pace_sec_per_km, 1);
    if (paceVal == null) {
      const spd = num(s.speed_mps ?? s.speedMps);
      if (spd != null && spd > 0.3) paceVal = roundN(1000 / spd, 1);
    }
    if (paceVal != null && paceVal > 0) pt.pace = paceVal;
    const cadVal = roundN(s.cadence ?? s.cadence_spm, 0);
    if (cadVal != null && cadVal > 0) pt.cadence = cadVal;
    const elevVal = roundN(s.elev ?? s.elevation_m, 1);
    if (elevVal != null) pt.elev = elevVal;
    const powVal = roundN(s.power ?? s.power_w, 0);
    if (powVal != null && powVal >= 0) pt.power = powVal;
    const strideVal = roundN(s.stride_m ?? s.stride ?? s.strideLengthM, 2);
    if (strideVal != null && strideVal > 0) pt.stride_m = strideVal;
    const gctVal = roundN(s.gct_ms ?? s.gct ?? s.groundContactMs, 0);
    if (gctVal != null && gctVal > 0) pt.gct_ms = gctVal;
    const voVal = roundN(s.vo_cm ?? s.vo ?? s.verticalOscillationCm, 1);
    if (voVal != null && voVal > 0) pt.vo_cm = voVal;

    if (Object.keys(pt).length > 0) samples.push(pt);
  }

  return stripAppleHealthGps({
    user_email: userEmail ? String(userEmail).toLowerCase() : (safe.user_email ? String(safe.user_email).toLowerCase() : null),
    external_id: String(externalId),
    provider: 'apple_health',
    laps,
    samples,
  });
}

/**
 * Normalize an Apple Health daily summary into a canonical Top 7 DailyMetric record.
 * Strictly zero GPS. Uses DailyMetric's live schema fields (sleep_seconds, sleep_score,
 * resting_hr, hrv_ms, steps, readiness_score).
 */
export function normalizeAppleHealthDailyMetric(raw, userEmail) {
  const safe = stripAppleHealthGps(raw || {});
  const dateStr = String(safe.date || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    throw new Error('Apple Health daily metric missing valid YYYY-MM-DD date');
  }

  let sleepSeconds = roundN(safe.sleep_seconds ?? safe.sleepSeconds, 0);
  if (sleepSeconds == null) {
    const sleepMin = num(safe.sleep_duration_min ?? safe.sleepDurationMin);
    if (sleepMin != null && sleepMin >= 0) sleepSeconds = Math.round(sleepMin * 60);
  }

  let sleepScore = roundN(safe.sleep_score ?? safe.sleepScore, 0);
  if (sleepScore == null && sleepSeconds != null && sleepSeconds > 0) {
    // Derive a sensible 0-100 sleep score from total sleep duration (8h = 95)
    sleepScore = Math.max(20, Math.min(100, Math.round(((sleepSeconds / 60) / 480) * 95)));
  }

  const out = {
    user_email: userEmail ? String(userEmail).toLowerCase() : (safe.user_email ? String(safe.user_email).toLowerCase() : null),
    date: dateStr,
    provider: 'apple_health',
    external_id: String(safe.external_id ?? safe.externalId ?? ('apple_health:' + dateStr)),
    sleep_seconds: sleepSeconds,
    sleep_score: sleepScore,
    resting_hr: roundN(safe.resting_hr ?? safe.restingHr, 0),
    hrv_ms: roundN(safe.hrv_ms ?? safe.hrvMs, 1),
    steps: roundN(safe.steps, 0),
    readiness_score: roundN(safe.readiness_score ?? safe.readinessScore, 0),
  };

  const clean = {};
  for (const [k, v] of Object.entries(out)) {
    if (v !== null && v !== undefined) clean[k] = v;
  }
  return stripAppleHealthGps(clean);
}

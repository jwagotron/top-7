/**
 * Zero-GPS coarse location extraction, Open-Meteo historical weather lookup,
 * and Top 7 Readiness summary computation.
 *
 * Privacy guarantee:
 * - Coarse place names come ONLY from the Garmin activity title (e.g. "Spartanburg County Running"
 *   -> "Spartanburg County"). Generic titles like "Treadmill Running" return null.
 * - Any geocoder coordinates used transiently to query Open-Meteo are NEVER returned or stored.
 * - Pure ES module: works in both Deno backend functions and Node/browser code.
 */

const SPORT_SUFFIXES = [
  'open water swimming',
  'lap swimming',
  'treadmill running',
  'indoor running',
  'track running',
  'trail running',
  'street running',
  'virtual running',
  'mountain biking',
  'indoor cycling',
  'gravel cycling',
  'road cycling',
  'strength training',
  'cardio training',
  'running',
  'cycling',
  'biking',
  'hiking',
  'walking',
  'swimming',
  'stopwatch',
  'workout',
  'cardio',
  'other',
  'run',
  'ride',
  'bike',
  'hike',
  'walk',
  'swim',
];

const GENERIC_NON_PLACES = new Set([
  'treadmill',
  'indoor',
  'outdoor',
  'virtual',
  'track',
  'trail',
  'road',
  'street',
  'morning',
  'afternoon',
  'evening',
  'lunch',
  'night',
  'easy',
  'recovery',
  'tempo',
  'threshold',
  'long',
  'interval',
  'intervals',
  'speed',
  'fartlek',
  'race',
  'warmup',
  'warm up',
  'cooldown',
  'cool down',
  'shakeout',
  'base',
  'aerobic',
  'anaerobic',
  'untitled',
  'garmin',
  'apple',
  'apple watch',
  'watch',
  'activity',
  'session',
  'training',
  'practice',
  'xc',
  'cross country',
]);

/**
 * Extract a coarse city/county place label from a Garmin activity title.
 * Returns null for generic or non-geographic titles.
 */
export function extractLocationLabelFromTitle(title) {
  if (!title || typeof title !== 'string') return null;
  let cleaned = title.trim().replace(/\s+/g, ' ');
  if (!cleaned) return null;

  const lower = cleaned.toLowerCase();
  if (SPORT_SUFFIXES.includes(lower) || GENERIC_NON_PLACES.has(lower)) return null;

  // Strip a single trailing sport suffix (longest matches first).
  for (const suffix of SPORT_SUFFIXES) {
    if (lower.endsWith(' ' + suffix)) {
      cleaned = cleaned.slice(0, cleaned.length - suffix.length - 1).trim();
      break;
    }
    if (lower.endsWith(' - ' + suffix) || lower.endsWith(' — ' + suffix)) {
      cleaned = cleaned.slice(0, cleaned.length - suffix.length - 3).trim();
      break;
    }
  }

  cleaned = cleaned.replace(/[\s\-—:]+$/, '').trim();
  if (!cleaned || cleaned.length < 2) return null;
  // Reject pure numbers/dates or generic workout words
  if (/^[\d\s/\-:.]+$/.test(cleaned)) return null;
  const cleanedLower = cleaned.toLowerCase();
  if (GENERIC_NON_PLACES.has(cleanedLower) || SPORT_SUFFIXES.includes(cleanedLower)) return null;

  return cleaned;
}

/** Map WMO weather interpretation code to a concise human-readable condition. */
export function wmoWeatherCodeToCondition(code) {
  const c = Number(code);
  if (!Number.isFinite(c)) return null;
  if (c === 0) return 'Clear';
  if (c === 1) return 'Mostly Clear';
  if (c === 2) return 'Partly Cloudy';
  if (c === 3) return 'Overcast';
  if (c === 45 || c === 48) return 'Fog';
  if (c >= 51 && c <= 57) return 'Drizzle';
  if (c >= 61 && c <= 65) return 'Rain';
  if (c === 66 || c === 67) return 'Freezing Rain';
  if (c >= 71 && c <= 77) return 'Snow';
  if (c >= 80 && c <= 82) return 'Rain Showers';
  if (c === 85 || c === 86) return 'Snow Showers';
  if (c >= 95 && c <= 99) return 'Thunderstorm';
  return 'Unknown';
}

const round1 = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v) * 10) / 10 : null);
const round0 = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : null);

/**
 * Resolve a coarse place name to ephemeral coordinates using Open-Meteo Geocoding.
 * Internal helper — coordinates must NEVER be persisted or returned to callers.
 */
async function geocodeCoarsePlace(locationLabel, fetchImpl = fetch) {
  const candidates = [locationLabel];
  if (/\s+county$/i.test(locationLabel)) {
    candidates.push(locationLabel.replace(/\s+county$/i, '').trim());
  }
  for (const name of candidates) {
    if (!name) continue;
    try {
      const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=5&language=en&format=json`;
      const res = await fetchImpl(url);
      if (!res.ok) continue;
      const data = await res.json();
      const results = Array.isArray(data?.results) ? data.results : [];
      if (!results.length) continue;
      // Prefer US results for US county/city names when unambiguous
      const picked = results.find((r) => r.country_code === 'US') || results[0];
      if (Number.isFinite(picked?.latitude) && Number.isFinite(picked?.longitude)) {
        return { lat: picked.latitude, lon: picked.longitude };
      }
    } catch {
      // Fail gracefully
    }
  }
  return null;
}

/**
 * Fetch historical weather for a coarse place and workout start timestamp via Open-Meteo.
 * Coordinates are discarded immediately; only non-geographic weather metrics are returned.
 */
export async function fetchHistoricalWeatherForPlace({
  locationLabel,
  startedAt,
  utcOffsetSec = 0,
  fetchImpl = fetch,
}) {
  if (!locationLabel || !startedAt) return null;
  const startMs = Date.parse(startedAt);
  if (!Number.isFinite(startMs)) return null;

  try {
    const coords = await geocodeCoarsePlace(locationLabel, fetchImpl);
    if (!coords) return null;

    const offsetMs = (Number.isFinite(Number(utcOffsetSec)) ? Number(utcOffsetSec) : 0) * 1000;
    const localDate = new Date(startMs + offsetMs);
    const dateStr = localDate.toISOString().slice(0, 10);
    const targetHour = localDate.getUTCHours();

    const daysAgo = (Date.now() - startMs) / 86400000;
    const hourlyVars = 'temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,precipitation,weather_code';
    const baseUrl = daysAgo > 4
      ? `https://archive-api.open-meteo.com/v1/archive?latitude=${coords.lat}&longitude=${coords.lon}&start_date=${dateStr}&end_date=${dateStr}&hourly=${hourlyVars}&temperature_unit=fahrenheit&wind_speed_unit=mph&timezone=auto`
      : `https://api.open-meteo.com/v1/forecast?latitude=${coords.lat}&longitude=${coords.lon}&past_days=5&forecast_days=1&hourly=${hourlyVars}&temperature_unit=fahrenheit&wind_speed_unit=mph&timezone=auto`;

    const res = await fetchImpl(baseUrl);
    if (!res.ok) return null;
    const data = await res.json();
    const times = data?.hourly?.time;
    if (!Array.isArray(times) || !times.length) return null;

    const targetPrefix = `${dateStr}T${String(targetHour).padStart(2, '0')}`;
    let idx = times.findIndex((t) => String(t).startsWith(targetPrefix));
    if (idx < 0) idx = times.findIndex((t) => String(t).startsWith(dateStr));
    if (idx < 0) return null;

    const h = data.hourly;
    const weatherCode = h.weather_code?.[idx];
    return {
      temp_f: round1(h.temperature_2m?.[idx]),
      feels_like_f: round1(h.apparent_temperature?.[idx]),
      humidity_pct: round0(h.relative_humidity_2m?.[idx]),
      wind_mph: round1(h.wind_speed_10m?.[idx]),
      precip_mm: round1(h.precipitation?.[idx]),
      condition: wmoWeatherCodeToCondition(weatherCode),
      weather_code: Number.isFinite(Number(weatherCode)) ? Number(weatherCode) : null,
      source: 'open-meteo',
      fetched_at: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

/**
 * Compute a clearly labeled "Top 7 Readiness" score (0-100) from previous-night
 * wearable health metrics (sleep score or sleep duration, HRV, resting HR, and
 * when available from Garmin, stress and Body Battery).
 */
export function computeReadinessSummary(metric) {
  if (!metric || typeof metric !== 'object') return null;
  const parts = [];
  const inputsUsed = [];

  if (metric.sleep_score != null && metric.sleep_score !== '' && Number.isFinite(Number(metric.sleep_score))) {
    parts.push({ val: Math.max(0, Math.min(100, Number(metric.sleep_score))), weight: 0.35 });
    inputsUsed.push('sleep_score');
  } else {
    const sleepSec = metric.sleep_seconds != null && Number.isFinite(Number(metric.sleep_seconds))
      ? Number(metric.sleep_seconds)
      : (metric.sleep_duration_min != null && Number.isFinite(Number(metric.sleep_duration_min))
        ? Number(metric.sleep_duration_min) * 60
        : null);
    if (sleepSec != null && sleepSec > 0) {
      const sleepMin = sleepSec / 60;
      const sleepNorm = Math.max(20, Math.min(100, Math.round((sleepMin / 480) * 95)));
      parts.push({ val: sleepNorm, weight: 0.35 });
      inputsUsed.push('sleep_duration');
    }
  }
  if (metric.body_battery != null && metric.body_battery !== '' && Number.isFinite(Number(metric.body_battery))) {
    parts.push({ val: Math.max(0, Math.min(100, Number(metric.body_battery))), weight: 0.25 });
    inputsUsed.push('body_battery');
  }
  if (metric.stress_score != null && metric.stress_score !== '' && Number.isFinite(Number(metric.stress_score))) {
    parts.push({ val: Math.max(0, Math.min(100, 100 - Number(metric.stress_score))), weight: 0.20 });
    inputsUsed.push('stress_score');
  }
  if (Number.isFinite(Number(metric.hrv_ms)) && Number(metric.hrv_ms) > 0) {
    const hrvNorm = Math.max(20, Math.min(100, Math.round((Number(metric.hrv_ms) / 80) * 85)));
    parts.push({ val: hrvNorm, weight: 0.15 });
    inputsUsed.push('hrv_ms');
  }
  if (Number.isFinite(Number(metric.resting_hr)) && Number(metric.resting_hr) > 0) {
    const rhrNorm = Math.max(20, Math.min(100, Math.round(130 - Number(metric.resting_hr))));
    parts.push({ val: rhrNorm, weight: 0.05 });
    inputsUsed.push('resting_hr');
  }

  if (!parts.length) return null;
  const totalWeight = parts.reduce((acc, p) => acc + p.weight, 0);
  const weighted = parts.reduce((acc, p) => acc + p.val * p.weight, 0) / totalWeight;
  return {
    score: Math.round(weighted),
    label: 'Top 7 Readiness',
    inputs_used: inputsUsed,
  };
}

export const computeTop7Readiness = computeReadinessSummary;

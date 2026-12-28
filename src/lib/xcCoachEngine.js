/**
 * AI Coach Assistant — deterministic high-school cross country coaching engine.
 *
 * Pure functions only (no network, no SDK). Everything a coach sees — fitness
 * score (VDOT), training pace zones, race predictions, single workouts and
 * multi-week plans — is computed here, so the feature works reliably even when
 * the optional AI explanation is unavailable.
 *
 * Fitness math: Jack Daniels & Gilbert VDOT formulas.
 *   VO2(v)  = -4.60 + 0.182258 v + 0.000104 v^2      (v = meters / minute)
 *   %VO2(t) = 0.8 + 0.1894393 e^(-0.012778 t) + 0.2989558 e^(-0.1932605 t)  (t = minutes)
 *   VDOT    = VO2 / %VO2
 */

export const KM_PER_MI = 1.609344;

export const PR_DISTANCES = {
  '800m': { meters: 800, label: '800m' },
  '1600m': { meters: 1600, label: '1600m' },
  '1mile': { meters: 1609.344, label: '1 Mile' },
  '3200m': { meters: 3200, label: '3200m' },
  '2mile': { meters: 3218.688, label: '2 Mile' },
  '5k': { meters: 5000, label: '5K' },
  '10k': { meters: 10000, label: '10K' },
};

/** Map stored PersonalRecord.distance_key values to engine keys. */
export function normalizeDistanceKey(key) {
  const k = String(key || '').toLowerCase().replace(/\s+/g, '');
  if (k === '5k' || k === '5000m') return '5k';
  if (k === '10k') return '10k';
  if (k === '3200m' || k === '2mile' || k === '2mi') return '3200m';
  if (k === '1mile' || k === '1mi' || k === 'mile') return '1mile';
  if (k === '1600m') return '1600m';
  if (k === '800m') return '800m';
  return null;
}

/** "19:30" -> 1170, "1:02:15" -> 3735, "5:15.4" -> 315.4. Returns null if invalid. */
export function parseTimeToSeconds(input) {
  if (input == null) return null;
  if (typeof input === 'number') return Number.isFinite(input) && input > 0 ? input : null;
  const s = String(input).trim();
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) {
    const n = Number(s);
    return n > 0 ? n : null;
  }
  const parts = s.split(':');
  if (parts.length < 2 || parts.length > 3) return null;
  if (!parts.every(p => /^\d+(\.\d+)?$/.test(p))) return null;
  const nums = parts.map(Number);
  if (nums.slice(1).some(n => n >= 60)) return null;
  const sec = parts.length === 3 ? nums[0] * 3600 + nums[1] * 60 + nums[2] : nums[0] * 60 + nums[1];
  return sec > 0 ? sec : null;
}

export function formatSeconds(totalSec, { round = true } = {}) {
  if (totalSec == null || !Number.isFinite(Number(totalSec))) return '--';
  let s = round ? Math.round(Number(totalSec)) : Number(totalSec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.round(s % 60);
  if (h > 0) return h + ':' + String(m).padStart(2, '0') + ':' + String(sec).padStart(2, '0');
  return m + ':' + String(sec).padStart(2, '0');
}

const vo2AtVelocity = (v) => -4.60 + 0.182258 * v + 0.000104 * v * v;
const pctVo2AtTime = (t) => 0.8 + 0.1894393 * Math.exp(-0.012778 * t) + 0.2989558 * Math.exp(-0.1932605 * t);

/** Velocity (m/min) that costs a given VO2. */
function velocityAtVo2(vo2) {
  const a = 0.000104, b = 0.182258, c = -(4.60 + vo2);
  const disc = b * b - 4 * a * c;
  if (disc < 0) return 0;
  return (-b + Math.sqrt(disc)) / (2 * a);
}

export function vdotFromRace(distanceKey, timeSec) {
  const d = PR_DISTANCES[normalizeDistanceKey(distanceKey)];
  const t = Number(timeSec);
  if (!d || !Number.isFinite(t) || t <= 0) return null;
  const tMin = t / 60;
  const v = d.meters / tMin;
  const vdot = vo2AtVelocity(v) / pctVo2AtTime(tMin);
  if (!Number.isFinite(vdot) || vdot < 15 || vdot > 90) return null;
  return vdot;
}

/** Predict race time (seconds) for a distance at a given VDOT (binary search). */
export function predictRaceTimeSec(vdot, distanceKey) {
  const d = PR_DISTANCES[normalizeDistanceKey(distanceKey)];
  if (!d || !Number.isFinite(vdot) || vdot <= 0) return null;
  let lo = 60, hi = 4 * 3600;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    const tMin = mid / 60;
    const est = vo2AtVelocity(d.meters / tMin) / pctVo2AtTime(tMin);
    if (est > vdot) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Seconds per km for running at a fraction of VDOT (e.g. 0.88 = threshold). */
export function paceSecPerKmAtIntensity(vdot, fraction) {
  const v = velocityAtVo2(vdot * fraction); // m/min
  if (!v) return null;
  return 60000 / v;
}

export const EXPERIENCE_LEVELS = {
  beginner: { key: 'beginner', label: 'Beginner / First-Year', baseWeeklyMi: 12, hardDays: 1, longRunShare: 0.25 },
  intermediate: { key: 'intermediate', label: 'Intermediate / JV', baseWeeklyMi: 20, hardDays: 2, longRunShare: 0.25 },
  varsity: { key: 'varsity', label: 'Varsity', baseWeeklyMi: 30, hardDays: 2, longRunShare: 0.25 },
};

export function normalizeExperience(level) {
  const k = String(level || '').toLowerCase();
  if (k.startsWith('beg') || k.includes('first')) return 'beginner';
  if (k.startsWith('var') || k.startsWith('adv')) return 'varsity';
  return 'intermediate';
}

export const SEASON_PHASES = {
  summer_base: { key: 'summer_base', label: 'Summer Base', plain: 'Build aerobic fitness and mileage gradually before racing starts.' },
  early_build: { key: 'early_build', label: 'Early Season Build', plain: 'Add one or two quality sessions a week while mileage keeps growing slowly.' },
  mid_season: { key: 'mid_season', label: 'Mid-Season Racing', plain: 'Hold fitness, race most weeks, and keep workouts sharp but not exhausting.' },
  championship_taper: { key: 'championship_taper', label: 'Championship Taper', plain: 'Cut mileage so legs are fresh for the big races, but keep a little speed.' },
};

export function normalizePhase(phase) {
  const k = String(phase || '').toLowerCase();
  if (k.includes('summer') || k.includes('base')) return 'summer_base';
  if (k.includes('early') || k.includes('build')) return 'early_build';
  if (k.includes('taper') || k.includes('champ') || k.includes('peak')) return 'championship_taper';
  if (k.includes('mid') || k.includes('rac')) return 'mid_season';
  return 'early_build';
}

export const ZONE_DEFS = [
  { key: 'easy', name: 'Easy / Recovery', short: 'Easy', fractions: [0.62, 0.70], plain: 'Conversational pace. The athlete should be able to speak in full sentences. Most weekly miles belong here.', color: 'green' },
  { key: 'steady', name: 'Steady / Long Run', short: 'Steady', fractions: [0.70, 0.77], plain: 'Relaxed but with a little purpose. Used for long runs and steady aerobic running. Short sentences are fine.', color: 'teal' },
  { key: 'tempo', name: 'Tempo / Threshold', short: 'Tempo', fractions: [0.83, 0.88], plain: 'Comfortably hard, about a 1-hour race effort. The athlete can say only a few words at a time.', color: 'amber' },
  { key: 'interval', name: 'VO2 Max Intervals', short: 'Intervals', fractions: [0.95, 1.00], plain: 'Hard 3 to 5 minute repeats, about 2-mile race effort. Breathing is heavy; keep form smooth.', color: 'orange' },
  { key: 'rep', name: 'Repetitions / Strides', short: 'Reps', fractions: [1.05, 1.10], plain: 'Fast and relaxed, about 1-mile race effort, with full recovery. Builds form and speed, not fitness.', color: 'red' },
];

function paceRange(vdot, fractions, units) {
  const factor = units === 'km' ? 1 : KM_PER_MI;
  // Faster pace (smaller seconds) comes from the higher intensity fraction.
  const fast = paceSecPerKmAtIntensity(vdot, fractions[1]) * factor;
  const slow = paceSecPerKmAtIntensity(vdot, fractions[0]) * factor;
  return { fastSec: Math.round(fast), slowSec: Math.round(slow) };
}

export function formatPaceRange(range, units) {
  if (!range) return '--';
  const u = units === 'km' ? '/km' : '/mi';
  return formatSeconds(range.fastSec) + '–' + formatSeconds(range.slowSec) + ' ' + u;
}

export function computePaceZones(vdot, units = 'mi') {
  if (!Number.isFinite(vdot)) return [];
  return ZONE_DEFS.map(z => {
    const range = paceRange(vdot, z.fractions, units);
    return { key: z.key, name: z.name, short: z.short, plain: z.plain, color: z.color, ...range, display: formatPaceRange(range, units) };
  });
}

/**
 * Pick the best fitness estimate.
 * Priority: coach-entered/stored PR (performance based) > Garmin VO2 max.
 * If several PRs exist, use the one giving the highest VDOT only if it is a
 * supported distance; otherwise the most recent supported PR.
 */
export function estimateFitness({ prDistance, prTimeSec, vo2Max, records = [] } = {}) {
  const direct = vdotFromRace(prDistance, prTimeSec);
  if (direct) {
    return { vdot: direct, source: 'pr', prDistance: normalizeDistanceKey(prDistance), prTimeSec: Number(prTimeSec) };
  }
  const candidates = (records || [])
    .map(r => ({ key: normalizeDistanceKey(r.distance_key), sec: Number(r.time_seconds), date: r.date_set || '' }))
    .filter(r => r.key && r.sec > 0)
    .map(r => ({ ...r, vdot: vdotFromRace(r.key, r.sec) }))
    .filter(r => r.vdot);
  if (candidates.length) {
    // Prefer 5K/3200m (closest to XC race distance), else most recent.
    const pref = ['5k', '3200m', '2mile', '1mile', '1600m', '800m', '10k'];
    candidates.sort((a, b) => {
      const pa = pref.indexOf(a.key), pb = pref.indexOf(b.key);
      if (pa !== pb) return pa - pb;
      return a.date < b.date ? 1 : -1;
    });
    const best = candidates[0];
    return { vdot: best.vdot, source: 'stored_pr', prDistance: best.key, prTimeSec: best.sec, prDate: best.date || null };
  }
  const v = Number(vo2Max);
  if (Number.isFinite(v) && v >= 20 && v <= 90) {
    return { vdot: v, source: 'vo2max', vo2Max: v };
  }
  return null;
}

export function racePredictions(vdot) {
  if (!Number.isFinite(vdot)) return [];
  return [
    { key: '5k', label: '5K' },
    { key: '3200m', label: '3200m / 2 Mile' },
    { key: '1600m', label: '1600m' },
    { key: '800m', label: '800m' },
  ].map(d => {
    const sec = predictRaceTimeSec(vdot, d.key);
    return { ...d, seconds: sec, display: formatSeconds(sec) };
  });
}

export function fitnessLabel(vdot) {
  if (!Number.isFinite(vdot)) return '';
  if (vdot < 35) return 'Developing';
  if (vdot < 42) return 'Beginner / JV range';
  if (vdot < 50) return 'Solid JV / developing varsity';
  if (vdot < 58) return 'Varsity range';
  return 'Top varsity / elite HS range';
}

// ---------------------------------------------------------------------------
// Dates (local, date-only strings)
// ---------------------------------------------------------------------------
export function toDateStr(d) {
  const dt = d instanceof Date ? d : new Date(d);
  return dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
}
export function addDays(dateStr, n) {
  const [y, m, d] = String(dateStr).slice(0, 10).split('-').map(Number);
  const dt = new Date(y, m - 1, d + n);
  return toDateStr(dt);
}
/** 0 = Monday ... 6 = Sunday */
export function weekdayIndex(dateStr) {
  const [y, m, d] = String(dateStr).slice(0, 10).split('-').map(Number);
  return (new Date(y, m - 1, d).getDay() + 6) % 7;
}
export const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

function activityDate(a) {
  if (!a || !a.started_at) return null;
  const t = new Date(a.started_at).getTime();
  if (!Number.isFinite(t)) return null;
  const off = Number(a.utc_offset_sec);
  return new Date(t + (Number.isFinite(off) ? off : 0) * 1000).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Garmin / wearable context
// ---------------------------------------------------------------------------
/**
 * Summarize the athlete's consented synced runs (last 4 weeks) and latest
 * consented daily wellness. Inputs are whatever the consent-checked coach
 * endpoints returned; missing data simply yields nulls.
 */
export function analyzeWearableContext({ activities = [], metrics = [], today = new Date() } = {}) {
  const todayStr = toDateStr(today);
  const startStr = addDays(todayStr, -27);
  const runs = (activities || []).filter(a => {
    if (!a) return false;
    if (a.sport && a.sport !== 'run') return false;
    if (a.import_status === 'duplicate' || a.duplicate_of) return false;
    const d = activityDate(a);
    return d && d >= startStr && d <= todayStr;
  });
  const weekly = [0, 0, 0, 0];
  let longestKm = 0;
  let totalKm = 0;
  let totalSec = 0;
  for (const a of runs) {
    const d = activityDate(a);
    const km = (Number(a.distance_m) || 0) / 1000;
    if (km <= 0) continue;
    const daysAgo = Math.round((new Date(todayStr + 'T12:00:00Z') - new Date(d + 'T12:00:00Z')) / 86400000);
    const bucket = Math.min(3, Math.max(0, Math.floor(daysAgo / 7)));
    weekly[bucket] += km;
    totalKm += km;
    const secs = Number(a.moving_sec) > 0 ? Number(a.moving_sec) : Number(a.elapsed_sec) || 0;
    totalSec += secs;
    if (km > longestKm) longestKm = km;
  }
  const weeksWithData = weekly.filter(w => w > 0).length;
  const avgWeeklyKm = weeksWithData ? totalKm / 4 : null;
  const last7Km = weekly[0];
  const prev7Km = weekly[1];

  const rows = (metrics || []).filter(m => m && m.date && String(m.date).slice(0, 10) <= todayStr)
    .sort((a, b) => (String(a.date) < String(b.date) ? 1 : -1));
  const latest = rows[0] || null;
  let readiness = null;
  let sleepHours = null;
  if (latest) {
    if (latest.readiness_score != null && Number.isFinite(Number(latest.readiness_score))) readiness = Number(latest.readiness_score);
    if (latest.sleep_seconds != null && Number(latest.sleep_seconds) > 0) sleepHours = Number(latest.sleep_seconds) / 3600;
  }
  return {
    runCount: runs.length,
    hasRuns: runs.length > 0,
    avgWeeklyKm,
    avgWeeklyMi: avgWeeklyKm == null ? null : avgWeeklyKm / KM_PER_MI,
    last7Km,
    prev7Km,
    weeklyKmNewestFirst: weekly,
    longestRunKm: longestKm || null,
    avgPaceSecPerKm: totalKm > 0 && totalSec > 0 ? totalSec / totalKm : null,
    latestMetricDate: latest ? String(latest.date).slice(0, 10) : null,
    readinessScore: readiness,
    sleepHours,
    restingHr: latest && latest.resting_hr != null ? Number(latest.resting_hr) : null,
    hrvMs: latest && latest.hrv_ms != null ? Number(latest.hrv_ms) : null,
  };
}

/**
 * Recovery guardrail. Low readiness (<50) or short sleep (<6h) means a hard
 * session should become an easy/recovery day.
 */
export function recoveryGuardrail(ctx = {}) {
  const reasons = [];
  if (ctx.readinessScore != null && ctx.readinessScore < 50) reasons.push('Top 7 Readiness is ' + Math.round(ctx.readinessScore) + ' (below 50)');
  if (ctx.sleepHours != null && ctx.sleepHours < 6) reasons.push('sleep was ' + ctx.sleepHours.toFixed(1) + ' hours (under 6)');
  return {
    lowRecovery: reasons.length > 0,
    reasons,
    message: reasons.length
      ? 'Recovery is low: ' + reasons.join(' and ') + '. Recommend an Easy/Recovery day instead of hard intervals.'
      : null,
  };
}

// ---------------------------------------------------------------------------
// Workout building blocks
// ---------------------------------------------------------------------------
const HARD_KINDS = new Set(['tempo', 'interval', 'hill_repeats', 'race', 'fartlek']);
export function isHardKind(kind) { return HARD_KINDS.has(kind); }

function zoneOf(zones, key) { return zones.find(z => z.key === key) || null; }

function distLabel(km, units) {
  const v = units === 'km' ? km : km / KM_PER_MI;
  const r = Math.round(v * 10) / 10;
  return r + ' ' + (units === 'km' ? 'km' : 'mi');
}
function roundDist(km, units) {
  // Round to nearest 0.25 of the display unit for clean prescriptions.
  const v = units === 'km' ? km : km / KM_PER_MI;
  const r = Math.round(v * 4) / 4;
  return units === 'km' ? r : r * KM_PER_MI;
}
const mi = (x) => x * KM_PER_MI;

function paceText(zones, key) {
  const z = zoneOf(zones, key);
  return z ? z.display : '';
}

/**
 * Build one structured workout.
 * kind: easy | recovery | long_run | tempo | interval | hill_repeats | fartlek | strides | shakeout | race | rest
 */
export function buildWorkout({ kind, date, zones, units = 'mi', experience = 'intermediate', weeklyKm = null, phase = 'early_build', easyKm = null }) {
  const exp = normalizeExperience(experience);
  const baseEasyKm = easyKm != null ? easyKm : (weeklyKm ? weeklyKm * 0.16 : mi(exp === 'beginner' ? 2.5 : exp === 'varsity' ? 5 : 3.5));
  const easyDist = Math.max(mi(exp === 'beginner' ? 1.5 : 2), roundDist(baseEasyKm, units));
  const w = { date, kind, sport: 'run' };
  const zEasy = paceText(zones, 'easy');
  const zSteady = paceText(zones, 'steady');
  const zTempo = paceText(zones, 'tempo');
  const zInt = paceText(zones, 'interval');
  const zRep = paceText(zones, 'rep');

  switch (kind) {
    case 'rest':
      return { ...w, title: 'Rest Day', run_type: 'recovery', intensity: 'recovery', distanceKm: 0, targetPace: '', warmup: '', mainSet: 'No running today. Light walking, stretching, or mobility is fine.', cooldown: '', note: 'Rest lets the body adapt and get stronger. Skipping rest is the most common beginner mistake.', rest: true };
    case 'recovery':
      return { ...w, title: 'Recovery Run', run_type: 'recovery', intensity: 'recovery', distanceKm: roundDist(easyDist * 0.75, units), targetPace: zEasy, warmup: 'Start very slowly for the first 5 minutes.', mainSet: 'Very easy relaxed running at ' + zEasy + ' or slower. Walk breaks are OK.', cooldown: '5 minutes of light stretching.', note: 'This should feel almost too easy. It helps the athlete recover between harder days.' };
    case 'strides':
      return { ...w, title: 'Easy Run + Strides', run_type: 'easy', intensity: 'easy', distanceKm: easyDist, targetPace: zEasy, warmup: 'Easy jog at ' + zEasy + '.', mainSet: 'Easy running, then ' + (exp === 'beginner' ? 4 : 6) + ' × 20-second strides at ' + zRep + ' (fast but relaxed), walking back to recover fully.', cooldown: '5 minutes easy jog and light stretching.', note: 'Strides are short, smooth accelerations, not sprints. They keep legs quick without adding fatigue.' };
    case 'long_run': {
      const cap = weeklyKm ? weeklyKm * 0.25 : mi(exp === 'beginner' ? 4 : exp === 'varsity' ? 9 : 6);
      const target = weeklyKm ? Math.min(weeklyKm * 0.25, weeklyKm * (exp === 'beginner' ? 0.25 : 0.28)) : cap;
      const d = Math.max(easyDist, roundDist(Math.min(target, cap), units));
      return { ...w, title: 'Long Run', run_type: 'long_run', intensity: 'easy', distanceKm: d, targetPace: zEasy, warmup: 'First mile very easy.', mainSet: 'Steady easy running at ' + zEasy + ' to ' + zSteady + '. Keep it conversational the whole way.', cooldown: '5–10 minutes of stretching and water.', note: 'The long run builds endurance. It should be the longest run of the week but no more than about a quarter of weekly mileage.' };
    }
    case 'tempo': {
      const tempoMi = exp === 'beginner' ? 1.5 : exp === 'varsity' ? 3 : 2;
      const warm = mi(exp === 'beginner' ? 1 : 1.5);
      return { ...w, title: 'Tempo Run', run_type: 'tempo', intensity: 'moderate', distanceKm: roundDist(warm * 2 + mi(tempoMi), units), targetPace: zTempo, warmup: distLabel(warm, units) + ' easy jog at ' + zEasy + ', plus dynamic drills and 4 strides.', mainSet: (exp === 'beginner' ? '2 × ' + distLabel(mi(0.75), units) : distLabel(mi(tempoMi), units)) + ' at tempo pace ' + zTempo + ' (comfortably hard)' + (exp === 'beginner' ? ' with 2 minutes easy jog between.' : '.'), cooldown: distLabel(warm, units) + ' easy jog at ' + zEasy + '.', note: 'Tempo teaches the athlete to hold a strong, controlled effort. If they cannot speak a few words, they are going too fast.' };
    }
    case 'interval': {
      const reps = exp === 'beginner' ? 4 : exp === 'varsity' ? 6 : 5;
      const warm = mi(1.5);
      return { ...w, title: 'VO2 Max Intervals', run_type: 'interval', intensity: 'hard', distanceKm: roundDist(warm * 2 + mi(reps * 0.5) + mi(reps * 0.25), units), targetPace: zInt, warmup: distLabel(warm, units) + ' easy jog, dynamic drills, 4 strides.', mainSet: reps + ' × 800m at interval pace ' + zInt + ' with 400m easy jog recovery between reps.', cooldown: distLabel(warm, units) + ' easy jog.', note: 'Hard but controlled repeats. Every rep should be about the same speed; if the last rep is much slower, the first reps were too fast.' };
    }
    case 'hill_repeats': {
      const reps = exp === 'beginner' ? 6 : exp === 'varsity' ? 10 : 8;
      const warm = mi(1.5);
      return { ...w, title: 'Hill Repeats', run_type: 'hill_repeats', intensity: 'hard', distanceKm: roundDist(warm * 2 + mi(2), units), targetPace: 'Hard effort (by feel)', warmup: distLabel(warm, units) + ' easy jog to the hill, dynamic drills.', mainSet: reps + ' × 45–60 seconds up a moderate hill at strong effort, jog or walk back down to recover.', cooldown: distLabel(warm, units) + ' easy jog.', note: 'Hills build strength and power with less pounding than flat speed work. Focus on tall posture and driving the knees.' };
    }
    case 'fartlek': {
      const warm = mi(1);
      return { ...w, title: 'Fartlek (Speed Play)', run_type: 'fartlek', intensity: 'moderate', distanceKm: roundDist(easyDist + mi(0.5), units), targetPace: zTempo + ' surges', warmup: distLabel(warm, units) + ' easy jog.', mainSet: (exp === 'beginner' ? 6 : 8) + ' × 1 minute at tempo pace ' + zTempo + ', with 2 minutes easy jogging between.', cooldown: distLabel(warm, units) + ' easy jog.', note: 'A gentle introduction to faster running. Great for newer runners because it is less intimidating than timed intervals.' };
    }
    case 'shakeout':
      return { ...w, title: 'Pre-Race Shakeout', run_type: 'easy', intensity: 'easy', distanceKm: roundDist(mi(exp === 'beginner' ? 1.5 : 2.5), units), targetPace: zEasy, warmup: 'Easy jog.', mainSet: 'Short easy run at ' + zEasy + ', then 4 × 20-second strides and 2 × 1-minute pickups at race effort.', cooldown: 'Light stretching.', note: 'The day before a race: loosen the legs, stay relaxed, and finish feeling like you could do more.' };
    case 'race':
      return { ...w, title: 'Race Day', run_type: 'race', intensity: 'race_pace', distanceKm: mi(3.10686), targetPace: 'Race effort', warmup: '15–20 minutes easy jog, drills, 4 strides.', mainSet: 'Race the 5K. Start controlled for the first mile, push the middle, and give everything in the last 800m.', cooldown: '10–15 minutes easy jog.', note: 'Racing replaces the hard workout this week. Keep the other days easy.' };
    case 'easy':
    default:
      return { ...w, title: 'Easy Run', run_type: 'easy', intensity: 'easy', distanceKm: easyDist, targetPace: zEasy, warmup: 'Start slowly for the first 5 minutes.', mainSet: 'Easy conversational running at ' + zEasy + '. Full sentences should be possible.', cooldown: '5 minutes of light stretching.', note: 'Easy running builds the aerobic base that everything else depends on.' };
  }
}

export const WORKOUT_FOCUSES = [
  { key: 'auto', label: 'Auto-Recommend' },
  { key: 'easy', label: 'Easy Aerobic' },
  { key: 'tempo', label: 'Tempo / Threshold' },
  { key: 'interval', label: 'VO2 Max Intervals' },
  { key: 'hill_repeats', label: 'Hill Repeats / Strength' },
  { key: 'long_run', label: 'Long Run' },
  { key: 'shakeout', label: 'Pre-Race Shakeout' },
];

// ---------------------------------------------------------------------------
// Coach filters (days off, skipped workout types)
// ---------------------------------------------------------------------------
/** excludedDays use JavaScript weekday numbers: 0 = Sunday, 1 = Monday ... 6 = Saturday. */
const JS_DAY_NAMES_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const JS_DAY_LOOKUP = {
  sunday: 0, sun: 0, monday: 1, mon: 1, tuesday: 2, tue: 2, tues: 2, wednesday: 3, wed: 3,
  thursday: 4, thu: 4, thur: 4, thurs: 4, friday: 5, fri: 5, saturday: 6, sat: 6,
};
export function normalizeExcludedDays(list) {
  const out = new Set();
  for (const x of Array.isArray(list) ? list : []) {
    if (typeof x === 'string' && JS_DAY_LOOKUP[x.trim().toLowerCase()] != null) { out.add(JS_DAY_LOOKUP[x.trim().toLowerCase()]); continue; }
    const n = Number(x);
    if (x !== '' && x != null && Number.isInteger(n) && n >= 0 && n <= 6) out.add(n);
  }
  return [...out].sort((a, b) => a - b);
}
/** Engine weekday index (0 = Monday ... 6 = Sunday) -> JS weekday (0 = Sunday). */
function engineToJsDay(e) { return (e + 1) % 7; }

const EXCLUDED_TYPE_LOOKUP = {
  tempo: 'tempo',
  intervals: 'interval', interval: 'interval', vo2: 'interval', vo2max: 'interval',
  long: 'long_run', long_run: 'long_run', longrun: 'long_run',
  strides: 'strides', reps: 'strides', repetitions: 'strides',
};
export function normalizeExcludedTypes(list) {
  const out = new Set();
  for (const x of Array.isArray(list) ? list : []) {
    const k = EXCLUDED_TYPE_LOOKUP[String(x ?? '').trim().toLowerCase().replace(/[\s/-]+/g, '_')];
    if (k) out.add(k);
  }
  return [...out];
}
const TYPE_BADGE = { tempo: 'No Tempo', interval: 'No VO2 Max Intervals', long_run: 'No Long Run', strides: 'No Reps / Strides' };

export function filterBadges(excludedDays, excludedTypes) {
  const days = normalizeExcludedDays(excludedDays).map(d => 'No ' + JS_DAY_NAMES_FULL[d] + 's');
  const types = normalizeExcludedTypes(excludedTypes).map(t => TYPE_BADGE[t]);
  return [...days, ...types];
}

/** Pick which engine weekdays are running days, honoring days off and clamping days/week. */
function chooseRunningDays(dpw, excludedJs) {
  const allowed = [];
  for (let e = 0; e < 7; e++) if (!excludedJs.has(engineToJsDay(e))) allowed.push(e);
  const requested = [4, 5, 6].includes(Number(dpw)) ? Number(dpw) : 5;
  const target = Math.min(requested, allowed.length);
  const chosen = (DAY_PATTERNS[requested] || DAY_PATTERNS[5]).filter(d => allowed.includes(d));
  // Fill from preferred days: keep a weekend day for the long run, then spread the week.
  const pref = [5, 6, 0, 2, 4, 3, 1];
  for (const d of pref) {
    if (chosen.length >= target) break;
    if (allowed.includes(d) && !chosen.includes(d)) chosen.push(d);
  }
  chosen.sort((a, b) => a - b);
  return { days: chosen.slice(0, target), requested, target, allowedCount: allowed.length };
}

/** Remove HTML tags / entities / markdown bold so explanations always show as clean plain text. */
export function stripMarkup(text) {
  let t = String(text ?? '');
  for (let i = 0; i < 2; i++) {
    t = t.replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&amp;/gi, '&').replace(/&nbsp;/gi, ' ');
  }
  t = t.replace(/<\/?[a-zA-Z][^>]*>/g, '');
  t = t.replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1');
  return t.replace(/[ \t]{2,}/g, ' ').trim();
}

// ---------------------------------------------------------------------------
// Coach volume and intensity adjustments
// ---------------------------------------------------------------------------
function normalizeLevel(value) {
  const v = String(value ?? '').trim().toLowerCase();
  return v === 'lower' || v === 'higher' ? v : 'standard';
}
const LEVEL_NAMES = { lower: 'Lower', standard: 'Standard', higher: 'Higher' };

// Five-level mileage / volume scale. Legacy 'lower'/'higher' map onto 'low'/'high'.
export const MILEAGE_LEVELS = ['very_low', 'low', 'standard', 'high', 'very_high'];
const MILEAGE_NAMES = { very_low: 'Very Low', low: 'Low', standard: 'Standard', high: 'High', very_high: 'Very High' };
function normalizeMileageLevel(value) {
  const v = String(value ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (v === 'lower') return 'low';
  if (v === 'higher') return 'high';
  return MILEAGE_LEVELS.includes(v) ? v : 'standard';
}
const SINGLE_VOLUME_FACTORS = { very_low: 0.65, low: 0.82, standard: 1, high: 1.25, very_high: 1.55 };
const PLAN_MILEAGE_FACTORS = { very_low: 0.62, low: 0.80, standard: 1, high: 1.25, very_high: 1.70 };
// Upper weekly limits for high school runners. High enough that Very High and a
// coach's custom peak target are not choked for experienced varsity runners.
const HS_WEEKLY_CAP_MI = { beginner: 35, intermediate: 52, varsity: 80 };
const CUSTOM_WEEKLY_MIN_MI = 8;
const CUSTOM_WEEKLY_MAX_MI = 80;
const CUSTOM_SINGLE_MIN_MI = 1;
const CUSTOM_SINGLE_MAX_MI = 20;
const SINGLE_DAY_CAP_MI = { beginner: 8, intermediate: 12, varsity: 16 };

function parsePositive(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}
function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
function pctText(factor) {
  const pct = Math.round(Math.abs(factor - 1) * 100);
  return (factor < 1 ? '-' : '+') + pct + '%';
}
function fmtMi(n) { return (Math.round(n * 10) / 10).toString(); }

function adjustedPace(zones, key, intensity, units) {
  const z = zoneOf(zones, key);
  if (!z) return '';
  if (intensity === 'standard') return z.display;
  const mid = Math.round((z.fastSec + z.slowSec) / 2);
  return formatPaceRange(intensity === 'lower'
    ? { fastSec: mid, slowSec: z.slowSec }
    : { fastSec: z.fastSec, slowSec: mid }, units);
}

function fineDist(km) { return Math.round(km * 100) / 100; }

/** Rewrite an adjusted workout so its instructions match its distance and effort. */
function prescribeAdjustedWorkout(base, { distanceKm, intensity = 'standard', zones, units, experience, skipTypes = new Set(), protectedRecovery = false }) {
  if (!base || base.rest || base.kind === 'race' || !(base.distanceKm > 0)) return { ...base };
  const exp = normalizeExperience(experience);
  const w = { ...base, distanceKm: distanceKm === base.distanceKm ? base.distanceKm : fineDist(distanceKm) };
  const level = protectedRecovery ? 'lower' : intensity;
  const p = (key) => adjustedPace(zones, key, level, units);
  const easy = paceText(zones, 'easy');
  const ratio = Math.min(2.2, Math.max(0.4, w.distanceKm / base.distanceKm));
  const lower = level === 'lower';
  const higher = level === 'higher';

  const structured = ['tempo', 'interval', 'hill_repeats', 'fartlek'].includes(w.kind);
  let warm = 0;
  if (structured) {
    warm = mi(w.kind === 'fartlek' ? 1 : w.kind === 'tempo' ? (exp === 'beginner' ? 1 : 1.5) : 1.5);
    // Keep warm-up and cool-down unchanged for modest changes; scale them for much
    // bigger or smaller sessions, and trim them when a short session needs it.
    const originalWarm = warm;
    if (ratio >= 1.2) warm = warm * Math.min(1.5, 1 + (ratio - 1) * 0.6);
    else if (ratio <= 0.85) warm = warm * Math.max(0.7, ratio + 0.1);
    warm = Math.min(warm, w.distanceKm * 0.3);
    warm = roundDist(warm, units);
    if (Math.abs(warm - originalWarm) < 0.01 && !(skipTypes.has('strides') && /strides/.test(base.warmup || ''))) {
      w.warmup = base.warmup;
      w.cooldown = base.cooldown;
    } else {
    const warmText = distLabel(warm, units);
    w.warmup = warmText + ' easy jog at ' + easy + (lower || skipTypes.has('strides') ? ', plus dynamic drills.' : ', plus dynamic drills and 4 relaxed strides.');
    w.cooldown = warmText + ' easy jog at ' + easy + '.';
    }
  }
  const mainKm = Math.max(0, w.distanceKm - warm * 2);

  switch (w.kind) {
    case 'tempo': {
      // Standard intensity keeps the original proportion of tempo work.
      const originalTempo = mi(exp === 'beginner' ? 1.5 : exp === 'varsity' ? 3 : 2);
      let tempoKm = level === 'standard'
        ? originalTempo * ratio
        : Math.min(mainKm, originalTempo * ratio * (lower ? 0.7 : 1.15));
      tempoKm = Math.min(tempoKm, mainKm);
      w.targetPace = p('tempo');
      if (lower) {
        w.mainSet = '2 × ' + distLabel(tempoKm / 2, units) + ' at gentle tempo pace ' + w.targetPace + ' with 2 minutes easy jog between. Fill any remaining distance with easy running.';
      } else if (higher) {
        w.mainSet = (exp === 'beginner' ? '2 × ' + distLabel(tempoKm / 2, units) + ' at tempo pace ' + w.targetPace + ' with 1 minute easy jog between.' : distLabel(tempoKm, units) + ' continuous at the quicker end of tempo pace ' + w.targetPace + '.') + ' Fill any remaining distance with easy running.';
      } else {
        w.mainSet = (exp === 'beginner'
          ? '2 × ' + distLabel(tempoKm / 2, units) + ' at tempo pace ' + w.targetPace + ' with 2 minutes easy jog between.'
          : distLabel(tempoKm, units) + ' at tempo pace ' + w.targetPace + ' (comfortably hard).') + ' Fill any remaining distance with easy running.';
      }
      break;
    }
    case 'interval': {
      const baseReps = exp === 'beginner' ? 4 : exp === 'varsity' ? 6 : 5;
      let reps = Math.max(2, Math.round(baseReps * ratio));
      const repM = lower ? 600 : 800;
      const recoveryM = lower ? 400 : higher ? 300 : 400;
      if (lower) reps = Math.max(1, reps - 2);
      const fits = Math.max(1, Math.floor((mainKm * 1000 + 50) / (repM + recoveryM)));
      if (higher && reps + 1 <= fits) reps += 1;
      reps = Math.min(reps, fits);
      w.targetPace = lower ? p('tempo') : p('interval');
      if (lower) {
        w.intensity = 'moderate';
        w.mainSet = reps + ' × ' + repM + 'm at controlled tempo pace ' + w.targetPace + ' with ' + recoveryM + 'm easy jog recovery between reps. Fill any remaining distance with easy running.';
      } else {
        w.mainSet = reps + ' × ' + repM + 'm at interval pace ' + w.targetPace + ' with ' + recoveryM + 'm easy jog recovery between reps. Fill any remaining distance with easy running.';
      }
      break;
    }
    case 'hill_repeats': {
      const baseReps = exp === 'beginner' ? 6 : exp === 'varsity' ? 10 : 8;
      let reps = Math.max(2, Math.round(baseReps * ratio));
      if (lower) reps = Math.max(1, reps - 2);
      if (higher) reps = Math.min(exp === 'beginner' ? 8 : 12, reps + 1);
      reps = Math.min(reps, Math.max(1, Math.floor(mainKm / mi(0.15))));
      w.targetPace = lower ? 'Moderate effort (by feel)' : higher ? 'Strong but controlled effort (by feel)' : 'Hard effort (by feel)';
      if (lower) w.intensity = 'moderate';
      w.mainSet = reps + ' × ' + (lower ? '30–40' : '45–60') + ' seconds up a moderate hill at ' +
        (lower ? 'moderate effort' : higher ? 'strong but controlled effort' : 'strong effort') +
        (higher ? ', jog back down to recover.' : ', jog or walk back down to recover fully.') +
        ' Fill any remaining distance with easy running.';
      break;
    }
    case 'fartlek': {
      const baseReps = exp === 'beginner' ? 6 : 8;
      let reps = Math.max(2, Math.round(baseReps * ratio));
      if (lower) reps = Math.max(1, reps - 2);
      if (higher) reps = Math.min(exp === 'beginner' ? 8 : 10, reps + 1);
      const easyZone = zoneOf(zones, 'easy');
      const easySecKm = easyZone ? ((easyZone.fastSec + easyZone.slowSec) / 2) / (units === 'km' ? 1 : KM_PER_MI) : 360;
      const recoveryMin = lower ? 3 : higher ? 1 : 2;
      const availableSec = mainKm * easySecKm;
      const fittingReps = Math.max(1, Math.floor((availableSec + recoveryMin * 60) / (60 + recoveryMin * 60)));
      reps = Math.min(reps, fittingReps);
      w.targetPace = (lower ? p('steady') : p('tempo')) + ' surges';
      w.mainSet = reps + ' × 1 minute at ' + (lower ? 'steady' : 'tempo') + ' pace ' + (lower ? p('steady') : p('tempo')) +
        ', with ' + (lower ? '3 minutes' : higher ? '1 minute' : '2 minutes') + ' easy jogging between. Fill any remaining distance with easy running.';
      break;
    }
    case 'strides': {
      const baseReps = exp === 'beginner' ? 4 : 6;
      let reps = Math.max(2, Math.round(baseReps * Math.min(1.25, Math.max(0.8, ratio))));
      if (lower) reps = Math.max(2, Math.min(reps, 4) - (exp === 'beginner' ? 1 : 0));
      if (higher) reps = Math.min(8, reps + 1);
      w.targetPace = p('easy');
      w.mainSet = 'Run ' + distLabel(w.distanceKm, units) + ' easy at ' + w.targetPace + ', including ' + reps + ' × 20-second strides at ' + p('rep') + ' (fast but relaxed), walking back to recover fully.';
      if (lower) w.mainSet = 'Run ' + distLabel(w.distanceKm, units) + ' easy at ' + w.targetPace + ', including ' + reps + ' × 20-second relaxed strides at ' + paceText(zones, 'steady') + ', walking back to recover fully.';
      break;
    }
    case 'shakeout': {
      w.targetPace = p('easy');
      const noStrides = skipTypes.has('strides');
      if (noStrides) w.mainSet = 'Short easy run of ' + distLabel(w.distanceKm, units) + ' at ' + w.targetPace + '. Stay relaxed.';
      else if (lower) w.mainSet = 'Short easy run of ' + distLabel(w.distanceKm, units) + ' at ' + w.targetPace + ', then 3 × 20-second relaxed strides.';
      else if (higher) w.mainSet = 'Short easy run of ' + distLabel(w.distanceKm, units) + ' at ' + w.targetPace + ', then 4 × 20-second strides and 3 × 1-minute pickups at race effort, with full easy recovery.';
      else w.mainSet = 'Short easy run of ' + distLabel(w.distanceKm, units) + ' at ' + w.targetPace + ', then 4 × 20-second strides and 2 × 1-minute pickups at race effort.';
      break;
    }
    case 'recovery':
      w.targetPace = adjustedPace(zones, 'easy', 'lower', units);
      w.mainSet = 'Run ' + distLabel(w.distanceKm, units) + ' very easy at ' + w.targetPace + ' or slower. Walk breaks are OK.';
      break;
    case 'long_run':
      w.targetPace = lower ? p('easy') : higher ? p('steady') : base.targetPace;
      w.mainSet = 'Run ' + distLabel(w.distanceKm, units) + (lower
        ? ' very relaxed at ' + w.targetPace + '. Keep it conversational the whole way.'
        : higher
          ? ' mostly easy, finishing the last part at relaxed steady pace ' + w.targetPace + '. Keep it controlled.'
          : ' steady and easy at ' + w.targetPace + '. Keep it conversational the whole way.');
      break;
    case 'easy':
    default:
      w.targetPace = p('easy');
      w.mainSet = 'Run ' + distLabel(w.distanceKm, units) + (lower
        ? ' very relaxed at ' + w.targetPace + '. Walk breaks are OK.'
        : higher
          ? ' at the quicker end of easy pace ' + w.targetPace + '. Full sentences should still be possible.'
          : ' easy and conversational at ' + w.targetPace + '. Full sentences should be possible.');
  }
  return w;
}


/**
 * Mode A: suggest one workout.
 * recentPlanned: planned workouts for this athlete [{ scheduled_date, run_type }]
 */
export function suggestWorkout({
  fitness, units = 'mi', focus = 'auto', date, experience = 'intermediate', phase = 'early_build',
  context = {}, recentPlanned = [], excludedTypes = [], excludedDays = [],
  volume = 'standard', intensity = 'standard', targetDistance = null,
} = {}) {
  if (!fitness || !Number.isFinite(fitness.vdot)) return null;
  const exp = normalizeExperience(experience);
  const skipTypes = new Set(normalizeExcludedTypes(excludedTypes));
  const offDays = new Set(normalizeExcludedDays(excludedDays));
  const zones = computePaceZones(fitness.vdot, units);
  const day = date || toDateStr(new Date());
  const guard = recoveryGuardrail(context);
  const weeklyKm = context.avgWeeklyKm || null;

  const hardNearby = (recentPlanned || []).filter(p => {
    if (!p || !p.scheduled_date) return false;
    const diff = Math.abs(Math.round((new Date(String(p.scheduled_date).slice(0, 10) + 'T12:00:00Z') - new Date(day + 'T12:00:00Z')) / 86400000));
    return diff > 0 && diff <= 1 && isHardKind(p.run_type);
  });
  const hardLast7 = (recentPlanned || []).filter(p => {
    if (!p || !p.scheduled_date) return false;
    const diff = Math.round((new Date(day + 'T12:00:00Z') - new Date(String(p.scheduled_date).slice(0, 10) + 'T12:00:00Z')) / 86400000);
    return diff >= 0 && diff < 7 && isHardKind(p.run_type);
  }).length;
  const maxHard = EXPERIENCE_LEVELS[exp].hardDays;

  let kind = focus;
  let autoReason = '';
  if (focus === 'auto') {
    const wd = weekdayIndex(day);
    if (wd === 6) { kind = 'long_run'; autoReason = 'Sunday is a natural long-run day.'; }
    else if (hardLast7 >= maxHard) { kind = 'easy'; autoReason = 'This athlete already has ' + hardLast7 + ' hard session' + (hardLast7 === 1 ? '' : 's') + ' in the last 7 days, so today should be easy.'; }
    else if (wd === 1) { kind = exp === 'beginner' ? 'fartlek' : 'interval'; autoReason = 'Tuesday is a good day for the week\'s harder session.'; }
    else if (wd === 3) { kind = 'tempo'; autoReason = 'Thursday works well for a tempo, with easy days around it.'; }
    else if (wd === 4) { kind = 'shakeout'; autoReason = 'Friday is often the day before a Saturday race.'; }
    else { kind = 'strides'; autoReason = 'An easy day with strides keeps legs fresh and quick.'; }
  }

  // Coach filters: Auto-Recommend never picks a skipped workout type.
  const filterNotes = [];
  if (focus === 'auto' && skipTypes.has(kind)) {
    const before = kind;
    if (kind === 'tempo' && !skipTypes.has('interval')) kind = 'interval';
    else if (kind === 'interval' && !skipTypes.has('tempo')) kind = 'tempo';
    else kind = 'easy';
    if (skipTypes.has(kind)) kind = 'easy';
    autoReason = 'your filters skip ' + (TYPE_BADGE[before] || before).replace('No ', '') + ' workouts, so ' + (kind === 'easy' ? 'an easy run' : 'a different quality session') + ' was chosen instead.';
    filterNotes.push('Skipped ' + (TYPE_BADGE[before] || before).replace('No ', '') + ' because of your workout-type filter.');
  }
  if (offDays.has(new Date(day + 'T12:00:00').getDay())) {
    filterNotes.push(JS_DAY_NAMES_FULL[new Date(day + 'T12:00:00').getDay()] + ' is marked as a day off in your filters. Pick another date if the athlete should not run.');
  }

  const watchFor = [];
  let downgraded = false;
  const requestedKind = kind;
  if (guard.lowRecovery && (isHardKind(kind) || kind === 'long_run')) {
    kind = 'recovery';
    downgraded = true;
    watchFor.push(guard.message);
  } else if (guard.lowRecovery) {
    watchFor.push(guard.message);
  }
  if (!downgraded && isHardKind(kind) && hardNearby.length) {
    kind = 'easy';
    downgraded = true;
    watchFor.push('A hard workout is already planned the day before or after. Two hard days in a row raise injury risk, so today is suggested as easy.');
  }
  if (!downgraded && isHardKind(kind) && hardLast7 >= maxHard) {
    watchFor.push('This athlete already has ' + hardLast7 + ' hard sessions planned in the past week. Consider making this one easy.');
  }
  if (context.prev7Km > 0 && context.last7Km > context.prev7Km * 1.10) {
    const pct = Math.round((context.last7Km / context.prev7Km - 1) * 100);
    watchFor.push('Mileage jumped about ' + pct + '% in the last 7 days versus the week before. Keep increases near 10% per week and watch for soreness.');
  }
  if (!context.hasRuns) {
    watchFor.push('No shared watch runs in the last 4 weeks, so distance is based on experience level. Adjust to what the athlete is used to.');
  }
  if (exp === 'beginner' && (kind === 'interval')) {
    watchFor.push('For a first-year runner, keep intervals relaxed and stop a rep early if form breaks down.');
  }

  const vol = normalizeMileageLevel(volume);
  const inten = normalizeLevel(intensity);
  let workout = buildWorkout({ kind, date: day, zones, units, experience: exp, weeklyKm, phase });
  const adjustmentNotes = [];
  const adjustmentBadges = [];
  // Optional exact target distance, entered in the coach's display units.
  const rawTarget = parsePositive(targetDistance);
  let customTargetMi = null;
  let customClamped = false;
  if (rawTarget != null && workout && !workout.rest && workout.kind !== 'race') {
    const targetMi = units === 'km' ? rawTarget / KM_PER_MI : rawTarget;
    customTargetMi = clamp(targetMi, CUSTOM_SINGLE_MIN_MI, CUSTOM_SINGLE_MAX_MI);
    customClamped = Math.abs(customTargetMi - targetMi) > 0.001;
  }
  if ((vol !== 'standard' || inten !== 'standard' || customTargetMi != null) && workout && !workout.rest) {
    const protect = downgraded || guard.lowRecovery;
    const originalKm = workout.distanceKm;
    let factor = SINGLE_VOLUME_FACTORS[vol];
    let distanceKm = originalKm * factor;
    let recoveryLimited = false;
    if (customTargetMi != null) {
      distanceKm = mi(customTargetMi);
      // A recovery day forced by low readiness should not become a big run.
      if (protect && distanceKm > originalKm) {
        distanceKm = originalKm;
        recoveryLimited = true;
      }
      factor = originalKm > 0 ? distanceKm / originalKm : 1;
    } else if (protect && vol !== 'standard' && factor > 1) {
      // Keep recovery-protected days from growing.
      distanceKm = originalKm;
      factor = 1;
      recoveryLimited = vol !== 'standard';
    }
    const dayCapKm = mi(SINGLE_DAY_CAP_MI[exp]);
    let dayCapped = false;
    if (workout.kind !== 'race' && distanceKm > dayCapKm && distanceKm > originalKm) {
      distanceKm = Math.max(originalKm, dayCapKm);
      dayCapped = true;
    }
    workout = prescribeAdjustedWorkout(workout, {
      distanceKm, intensity: inten, zones, units, experience: exp,
      skipTypes, protectedRecovery: protect && inten === 'higher',
    });
    if (customTargetMi != null) {
      const label = 'Target distance: ' + distLabel(mi(customTargetMi), units);
      adjustmentBadges.push(label);
      adjustmentNotes.push(label + ' (custom). Distance changed from ' + distLabel(originalKm, units) + ' to ' + distLabel(workout.distanceKm, units) + ', keeping a sensible warm-up and cool-down. The mileage preset is overridden while a custom target is set.');
      if (customClamped) adjustmentNotes.push('The custom target was kept within ' + distLabel(mi(CUSTOM_SINGLE_MIN_MI), units) + ' to ' + distLabel(mi(CUSTOM_SINGLE_MAX_MI), units) + ' for a single high school workout.');
    } else if (vol !== 'standard') {
      adjustmentBadges.push(MILEAGE_NAMES[vol] + ' volume (' + pctText(SINGLE_VOLUME_FACTORS[vol]) + ')');
      adjustmentNotes.push('Volume: ' + MILEAGE_NAMES[vol] + '. Distance changed from ' + distLabel(originalKm, units) + ' to ' + distLabel(workout.distanceKm, units) + ' (about ' + Math.round(Math.abs(SINGLE_VOLUME_FACTORS[vol] - 1) * 100) + '% ' + (SINGLE_VOLUME_FACTORS[vol] < 1 ? 'less' : 'more') + '), keeping a sensible warm-up and cool-down.');
    }
    if (recoveryLimited) adjustmentNotes.push('Recovery comes first today, so the distance was not increased.');
    if (dayCapped) adjustmentNotes.push('Distance was limited to ' + distLabel(dayCapKm, units) + ' for a single day at this experience level.');
    if (inten !== 'standard') {
      adjustmentBadges.push(LEVEL_NAMES[inten] + ' intensity');
      if (protect && inten === 'higher') {
        adjustmentNotes.push('Intensity: Higher was requested, but this workout stays gentle to protect recovery.');
      } else {
        adjustmentNotes.push(inten === 'lower'
          ? 'Intensity: Lower. The effort is gentler, with slower paces and fewer hard repeats.'
          : 'Intensity: Higher. The effort is a little sharper, staying within safe paces for high school cross country.');
      }
    }
    workout.adjustmentBadges = adjustmentBadges;
    workout.volume = vol;
    workout.intensityLevel = inten;
    if (customTargetMi != null) workout.targetDistance = customTargetMi;
  }
  const why = [...adjustmentNotes];
  if (focus === 'auto') why.push('Auto-Recommend chose this because: ' + autoReason);
  if (downgraded) why.push('The requested ' + (WORKOUT_FOCUSES.find(f => f.key === requestedKind)?.label || requestedKind) + ' session was changed to protect recovery.');
  why.push(workout.note);
  const src = fitness.source === 'vo2max' ? 'Garmin VO2 max of ' + fitness.vo2Max : 'the ' + (PR_DISTANCES[fitness.prDistance]?.label || '') + ' time of ' + formatSeconds(fitness.prTimeSec);
  why.push('Target paces come from ' + src + ', which gives a fitness score (VDOT) of about ' + fitness.vdot.toFixed(1) + '.');

  for (const n of filterNotes) watchFor.push(n);
  return { workout, zones, why, watchFor, downgraded, requestedKind, guardrail: guard, fitness, filterBadges: [...adjustmentBadges, ...filterBadges(excludedDays, excludedTypes)], volume: vol, intensity: inten, targetDistance: customTargetMi };
}

// ---------------------------------------------------------------------------
// Mode B: multi-week plan
// ---------------------------------------------------------------------------
const DAY_PATTERNS = {
  4: [0, 2, 4, 6],
  5: [0, 1, 3, 4, 6],
  6: [0, 1, 2, 3, 4, 6],
};

function phaseWeekKinds(phase, weekIdx, weeks, exp) {
  const hardOk = true;
  const q1 = exp === 'beginner' ? 'fartlek' : 'interval';
  switch (phase) {
    case 'summer_base':
      return { quality1: weekIdx % 2 === 0 ? 'strides' : 'fartlek', quality2: 'strides', long: 'long_run', qualityIsHard: weekIdx % 2 !== 0 };
    case 'early_build':
      return { quality1: q1, quality2: 'tempo', long: 'long_run', qualityIsHard: hardOk };
    case 'mid_season':
      return { quality1: 'tempo', quality2: exp === 'beginner' ? 'strides' : 'interval', long: 'long_run', qualityIsHard: true };
    case 'championship_taper':
    default:
      return { quality1: weekIdx === weeks - 1 ? 'shakeout' : 'tempo', quality2: 'strides', long: 'long_run', qualityIsHard: weekIdx !== weeks - 1 };
  }
}

function weeklyTargetsMi({ startMi, weeks, phase, exp }) {
  const out = [];
  let cur = startMi;
  for (let i = 0; i < weeks; i++) {
    if (i === 0) { out.push(cur); continue; }
    if (phase === 'championship_taper') {
      const cuts = weeks === 1 ? [0.8] : weeks === 2 ? [0.85, 0.7] : [0.9, 0.8, 0.65];
      cur = startMi * (cuts[i] ?? 0.65);
    } else if (phase === 'mid_season') {
      cur = cur * 1.0;
    } else if (weeks === 4 && i === 3 && phase === 'early_build') {
      cur = cur * 0.9; // recovery week
    } else {
      cur = cur * (exp === 'beginner' ? 1.08 : 1.08);
    }
    out.push(cur);
  }
  return out;
}

/**
 * Mode B: build a 1, 2 or 4 week plan starting on the Monday of startDate's week
 * (or startDate if it is a Monday). Returns weeks with day-by-day workouts.
 */
function buildBaseTrainingPlan({
  fitness, units = 'mi', weeks = 4, phase = 'early_build', experience = 'intermediate',
  daysPerWeek = 5, raceDay = null, startDate, context = {}, excludedDays = [], excludedTypes = [],
  workoutIntensity = 'standard',
} = {}) {
  if (!fitness || !Number.isFinite(fitness.vdot)) return null;
  const exp = normalizeExperience(experience);
  const ph = normalizePhase(phase);
  const nWeeks = [1, 2, 4].includes(Number(weeks)) ? Number(weeks) : 4;
  const dpw = [4, 5, 6].includes(Number(daysPerWeek)) ? Number(daysPerWeek) : 5;
  const offDays = new Set(normalizeExcludedDays(excludedDays));
  const skipTypes = new Set(normalizeExcludedTypes(excludedTypes));
  const dayChoice = chooseRunningDays(dpw, offDays);
  const effectiveDpw = dayChoice.target;
  const zones = computePaceZones(fitness.vdot, units);
  const start = startDate || toDateStr(new Date());
  const monday = addDays(start, -weekdayIndex(start));

  const baseMi = context.avgWeeklyMi && context.avgWeeklyMi > 3
    ? context.avgWeeklyMi
    : EXPERIENCE_LEVELS[exp].baseWeeklyMi;
  const startMi = baseMi;
  const targets = weeklyTargetsMi({ startMi, weeks: nWeeks, phase: ph, exp });
  const guard = recoveryGuardrail(context);

  let raceIdx = null;
  if (raceDay != null && raceDay !== '' && raceDay !== 'none') {
    const r = String(raceDay).toLowerCase();
    const map = { monday: 0, tuesday: 1, wednesday: 2, thursday: 3, friday: 4, saturday: 5, sunday: 6 };
    raceIdx = map[r] != null ? map[r] : (Number.isFinite(Number(raceDay)) ? Number(raceDay) : null);
  }

  const pattern = dayChoice.days;
  const planWeeks = [];
  for (let w = 0; w < nWeeks; w++) {
    const weekStart = addDays(monday, w * 7);
    const targetMi = targets[w];
    const weeklyKm = mi(targetMi);
    const kinds = phaseWeekKinds(ph, w, nWeeks, exp);
    const days = [];
    const runningDays = new Set(pattern);

    // Race day for this week, only when the coach picked one and the phase includes racing.
    let raceThisWeek = null;
    if (raceIdx != null && (ph === 'mid_season' || ph === 'championship_taper')) raceThisWeek = raceIdx;

    const slots = {};
    for (let d = 0; d < 7; d++) slots[d] = runningDays.has(d) ? 'easy' : 'rest';
    if (raceThisWeek != null && offDays.has(engineToJsDay(raceThisWeek))) raceThisWeek = null; // race day is a day off
    if (raceThisWeek != null) slots[raceThisWeek] = 'race';

    // Long run: Sunday, unless Sunday is race day or the day after a Saturday race.
    let longIdx = 6;
    if (raceThisWeek === 6) longIdx = 5;
    if (raceThisWeek === 5) longIdx = 0;
    if (slots[longIdx] === 'rest') {
      const alt = [6, 5, 0, 4, 2].find(d => slots[d] === 'easy' && d !== raceThisWeek);
      if (alt != null) longIdx = alt;
    }
    if (slots[longIdx] === 'easy') slots[longIdx] = kinds.long;

    // Day after a race is recovery.
    if (raceThisWeek != null && raceThisWeek < 6 && slots[raceThisWeek + 1] === 'easy') slots[raceThisWeek + 1] = 'recovery';
    // Day before a race is a short shakeout.
    if (raceThisWeek != null && raceThisWeek > 0 && slots[raceThisWeek - 1] !== 'race') {
      if (slots[raceThisWeek - 1] === 'easy' || slots[raceThisWeek - 1] === kinds.long) slots[raceThisWeek - 1] = 'shakeout';
    }

    const isAdjacentHard = (d) => [d - 1, d + 1].some(x => x >= 0 && x < 7 && (slots[x] === 'race' || isHardKind(slots[x])));
    const place = (kind, preferred) => {
      const order = [preferred, ...pattern].filter((v, i, arr) => arr.indexOf(v) === i);
      for (const d of order) {
        if (slots[d] !== 'easy') continue;
        if (isHardKind(kind) && isAdjacentHard(d)) continue;
        slots[d] = kind;
        return true;
      }
      return false;
    };
    place(kinds.quality1, 1);
    const racesThisWeek = raceThisWeek != null;
    if (exp !== 'beginner' && effectiveDpw >= 5) {
      // In a race week, the second quality day becomes strides so the race is the hard effort.
      place(racesThisWeek ? 'strides' : kinds.quality2, 3);
    }
    if (slots[0] === 'easy' && effectiveDpw >= 5) slots[0] = 'strides';

    // Coach filters: never schedule a skipped workout type; substitute easy aerobic running.
    const skippedQualityDays = new Set();
    for (let d = 0; d < 7; d++) {
      if (skipTypes.has(slots[d])) {
        skippedQualityDays.add(d);
        slots[d] = 'easy';
      }
    }
    // Days off are always rest days.
    for (let d = 0; d < 7; d++) {
      if (offDays.has(engineToJsDay(d))) slots[d] = 'rest';
    }

    // Recovery guardrail applies to the first days of week 1 only (today's state).
    if (w === 0 && guard.lowRecovery) {
      const firstRun = pattern[0];
      if (isHardKind(slots[firstRun])) slots[firstRun] = 'recovery';
    }

    // Intensity filter: lower replaces hard training with aerobic running;
    // higher adds or upgrades quality work only where it remains safe.
    if (workoutIntensity === 'lower') {
      let converted = 0;
      for (let d = 0; d < 7; d++) {
        if (isHardKind(slots[d]) && slots[d] !== 'race') {
          slots[d] = !skipTypes.has('strides') && converted % 2 === 0 ? 'strides' : 'easy';
          converted++;
        }
      }
    } else if (workoutIntensity === 'higher') {
      const protectedWeek = w === 0 && guard.lowRecovery;
      const finalTaper = ph === 'championship_taper' && w === nWeeks - 1;
      const previousHard = w > 0 && isHardKind(planWeeks[w - 1].days[6].kind);
      const adjacent = (d) => (d === 0 ? previousHard : isHardKind(slots[d - 1])) || (d < 6 && isHardKind(slots[d + 1]));

      if (!protectedWeek) {
        for (let d = 0; d < 7; d++) {
          if (slots[d] === 'fartlek' && exp !== 'beginner') {
            if (!skipTypes.has('interval')) slots[d] = 'interval';
            else if (!skipTypes.has('tempo')) slots[d] = 'tempo';
          }
        }
      }
      if (!protectedWeek && !finalTaper && raceThisWeek == null) {
        const maxHard = EXPERIENCE_LEVELS[exp].hardDays;
        let choices = exp === 'beginner'
          ? ['fartlek']
          : ['tempo', 'interval'].filter(k => !skipTypes.has(k));
        if (exp === 'beginner' && skipTypes.has('tempo') && skipTypes.has('interval')) choices = [];
        // Do not add replacement hard sessions on days whose workout was skipped.
        const order = [1, 3, 4, 0, 2, 5, 6];
        for (const d of order) {
          const hard = Object.values(slots).filter(k => isHardKind(k)).length;
          if (hard >= maxHard || !choices.length) break;
          if (skippedQualityDays.has(d)) continue;
          if (slots[d] !== 'easy' && slots[d] !== 'strides') continue;
          if (offDays.has(engineToJsDay(d)) || adjacent(d)) continue;
          const choice = choices.find(k => !Object.values(slots).includes(k)) || choices[0];
          slots[d] = choice;
        }
      }
    }

    // Keep adjusted plans separated across week boundaries as well.
    if (workoutIntensity !== 'standard' && w > 0 && isHardKind(planWeeks[w - 1].days[6].kind) &&
        isHardKind(slots[0]) && slots[0] !== 'race') {
      slots[0] = 'easy';
    }

    // Build workouts, then scale distances to weekly target.
    const built = [];
    for (let d = 0; d < 7; d++) {
      const date = addDays(weekStart, d);
      built.push(buildWorkout({ kind: slots[d], date, zones, units, experience: exp, weeklyKm, phase: ph }));
    }
    const sumKm = built.reduce((a, b) => a + (b.distanceKm || 0), 0);
    if (sumKm > 0) {
      const scale = weeklyKm / sumKm;
      for (const b of built) {
        if (b.distanceKm > 0 && b.kind !== 'race') b.distanceKm = Math.max(mi(1), roundDist(b.distanceKm * scale, units));
      }
      // Enforce long-run cap at 25% of weekly volume.
      const total = built.reduce((a, b) => a + (b.distanceKm || 0), 0);
      for (const b of built) {
        if (b.kind === 'long_run' && b.distanceKm > total * 0.25 + 0.01) {
          const excess = b.distanceKm - total * 0.25;
          b.distanceKm = roundDist(total * 0.25, units);
          const easyDays = built.filter(x => x.kind === 'easy' || x.kind === 'strides' || x.kind === 'recovery');
          if (easyDays.length) easyDays[0].distanceKm = roundDist(easyDays[0].distanceKm + excess / easyDays.length * easyDays.length, units);
        }
      }
    }
    for (const b of built) b.weekday = WEEKDAY_NAMES[weekdayIndex(b.date)];

    // Rounding can push a ramp slightly past the target; trim easy running so no
    // week grows more than 10% over the previous week.
    if (w > 0 && ph !== 'championship_taper') {
      const prevTotal = planWeeks[w - 1].totalKm;
      let total = built.reduce((a, b) => a + (b.distanceKm || 0), 0);
      let guardN = 0;
      while (prevTotal > 0 && total > prevTotal * 1.10 && guardN < 40) {
        const adjustable = built.filter(b => b.distanceKm > mi(1) && b.kind !== 'race')
          .sort((a, b) => b.distanceKm - a.distanceKm);
        if (!adjustable.length) break;
        adjustable[0].distanceKm = Math.max(mi(1), adjustable[0].distanceKm - mi(0.25));
        total = built.reduce((a, b) => a + (b.distanceKm || 0), 0);
        guardN++;
      }
    }

    const totalKm = built.reduce((a, b) => a + (b.distanceKm || 0), 0);
    const hardCount = built.filter(b => isHardKind(b.kind) && b.kind !== 'race').length + built.filter(b => b.kind === 'race').length;
    const prevMi = w === 0 ? null : planWeeks[w - 1].totalKm / KM_PER_MI;
    const changePct = prevMi ? Math.round((totalKm / KM_PER_MI / prevMi - 1) * 100) : null;
    const badges = [];
    if (changePct == null) badges.push(context.avgWeeklyMi ? 'Starts from recent average mileage' : 'Starts from ' + EXPERIENCE_LEVELS[exp].label + ' baseline');
    else if (changePct > 0) badges.push('+' + changePct + '% ' + (changePct <= 10 ? 'safe ramp' : 'check ramp'));
    else if (changePct < 0) badges.push(changePct + '% ' + (ph === 'championship_taper' ? 'taper' : 'easier week'));
    else badges.push('Holds steady');
    badges.push(hardCount + ' quality day' + (hardCount === 1 ? '' : 's') + (built.some(b => b.kind === 'long_run') ? ' + 1 long run' : ''));

    planWeeks.push({
      index: w + 1,
      startDate: weekStart,
      endDate: addDays(weekStart, 6),
      targetMi,
      totalKm,
      changePct,
      badges,
      days: built,
    });
  }

  const notes = [
    SEASON_PHASES[ph].plain,
    'Weekly mileage never increases more than about 10% from one week to the next.',
    'Hard days are separated by easy or rest days, and the long run stays near a quarter of weekly mileage.',
  ];
  if (exp === 'beginner') notes.push('For a first-year runner, only one harder session per week is used, and fartlek replaces harder intervals.');
  if (!context.avgWeeklyMi) notes.push('No recent shared mileage was found, so the plan starts from a typical ' + EXPERIENCE_LEVELS[exp].label + ' weekly volume. Adjust if the athlete runs more or less.');
  if (guard.lowRecovery) notes.push(guard.message + ' The first hard day of week 1 was adjusted if needed.');

  const fBadges = filterBadges(excludedDays, excludedTypes);
  if (dayChoice.target < dayChoice.requested) {
    notes.push('You asked for ' + dayChoice.requested + ' days per week but marked ' + offDays.size + ' day' + (offDays.size === 1 ? '' : 's') + ' off, so the plan runs ' + dayChoice.target + ' day' + (dayChoice.target === 1 ? '' : 's') + ' per week on the allowed days.');
  }
  if (offDays.size) notes.push('No running is scheduled on ' + [...offDays].map(d => JS_DAY_NAMES_FULL[d]).join(', ') + '.');
  if (skipTypes.size) notes.push('Skipped workout types (' + [...skipTypes].map(t => TYPE_BADGE[t].replace('No ', '')).join(', ') + ') are replaced with easy aerobic running.');
  if (raceIdx != null && offDays.has(engineToJsDay(raceIdx)) && (ph === 'mid_season' || ph === 'championship_taper')) notes.push('The chosen race day is marked as a day off, so no race was scheduled.');

  return { weeks: planWeeks, zones, phase: ph, experience: exp, daysPerWeek: effectiveDpw, requestedDaysPerWeek: dayChoice.requested, notes, guardrail: guard, fitness, units, filterBadges: fBadges, excludedDays: [...offDays], excludedTypes: [...skipTypes] };
}


/** Apply independent weekly-mileage and intensity choices to a training plan. */
export function buildTrainingPlan(options = {}) {
  const weeklyMileage = normalizeMileageLevel(options.weeklyMileage);
  const workoutIntensity = normalizeLevel(options.workoutIntensity);
  const rawTarget = parsePositive(options.targetWeeklyMiles);
  let customPeakMi = null;
  let customClamped = false;
  if (rawTarget != null) {
    customPeakMi = clamp(rawTarget, CUSTOM_WEEKLY_MIN_MI, CUSTOM_WEEKLY_MAX_MI);
    customClamped = Math.abs(customPeakMi - rawTarget) > 0.001;
  }
  if (weeklyMileage === 'standard' && workoutIntensity === 'standard' && customPeakMi == null) {
    return buildBaseTrainingPlan({ ...options, workoutIntensity: 'standard' });
  }
  const reference = buildBaseTrainingPlan({ ...options, workoutIntensity: 'standard' });
  if (!reference) return null;
  const plan = workoutIntensity === 'standard'
    ? reference
    : buildBaseTrainingPlan({ ...options, workoutIntensity });
  const { zones, units, experience: exp, phase: ph } = plan;
  const skipTypes = new Set(plan.excludedTypes);

  const refTotals = reference.weeks.map(w => w.totalKm);
  const refPeak = Math.max(0, ...refTotals);
  const capMi = HS_WEEKLY_CAP_MI[exp];
  const capKm = mi(capMi);
  let factor = PLAN_MILEAGE_FACTORS[weeklyMileage];
  if (customPeakMi != null && refPeak > 0) factor = mi(customPeakMi) / refPeak;

  // Desired total for each week, following the standard plan's shape.
  let desired = refTotals.map(t => t * factor);
  let capped = false;
  desired = desired.map((d, i) => {
    if (d > capKm && d > refTotals[i]) {
      capped = true;
      return Math.max(refTotals[i], capKm);
    }
    return d;
  });
  // Low readiness or short sleep: do not raise mileage above the standard plan.
  let recoveryLimited = false;
  if (plan.guardrail.lowRecovery) {
    desired = desired.map((d, i) => {
      if (d > refTotals[i] + 0.001) { recoveryLimited = true; return refTotals[i]; }
      return d;
    });
  }

  const dayCapKm = mi(SINGLE_DAY_CAP_MI[exp]);
    let dayCapped = false;
    if (workout.kind !== 'race' && distanceKm > dayCapKm && distanceKm > originalKm) {
      distanceKm = Math.max(originalKm, dayCapKm);
      dayCapped = true;
    }
    workout = prescribeAdjustedWorkout(workout, {
      distanceKm, intensity: inten, zones, units, experience: exp,
      skipTypes, protectedRecovery: protect && inten === 'higher',
    });
    if (customTargetMi != null) {
      const label = 'Target distance: ' + distLabel(mi(customTargetMi), units);
      adjustmentBadges.push(label);
      adjustmentNotes.push(label + ' (custom). Distance changed from ' + distLabel(originalKm, units) + ' to ' + distLabel(workout.distanceKm, units) + ', keeping a sensible warm-up and cool-down. The mileage preset is overridden while a custom target is set.');
      if (customClamped) adjustmentNotes.push('The custom target was kept within ' + distLabel(mi(CUSTOM_SINGLE_MIN_MI), units) + ' to ' + distLabel(mi(CUSTOM_SINGLE_MAX_MI), units) + ' for a single high school workout.');
    } else if (vol !== 'standard') {
      adjustmentBadges.push(MILEAGE_NAMES[vol] + ' volume (' + pctText(SINGLE_VOLUME_FACTORS[vol]) + ')');
      adjustmentNotes.push('Volume: ' + MILEAGE_NAMES[vol] + '. Distance changed from ' + distLabel(originalKm, units) + ' to ' + distLabel(workout.distanceKm, units) + ' (about ' + Math.round(Math.abs(SINGLE_VOLUME_FACTORS[vol] - 1) * 100) + '% ' + (SINGLE_VOLUME_FACTORS[vol] < 1 ? 'less' : 'more') + '), keeping a sensible warm-up and cool-down.');
    }
    if (recoveryLimited) adjustmentNotes.push('Recovery comes first today, so the distance was not increased.');
    if (dayCapped) adjustmentNotes.push('Distance was limited to ' + distLabel(dayCapKm, units) + ' for a single day at this experience level.');
    if (inten !== 'standard') {
      adjustmentBadges.push(LEVEL_NAMES[inten] + ' intensity');
      if (protect && inten === 'higher') {
        adjustmentNotes.push('Intensity: Higher was requested, but this workout stays gentle to protect recovery.');
      } else {
        adjustmentNotes.push(inten === 'lower'
          ? 'Intensity: Lower. The effort is gentler, with slower paces and fewer hard repeats.'
          : 'Intensity: Higher. The effort is a little sharper, staying within safe paces for high school cross country.');
      }
    }
    workout.adjustmentBadges = adjustmentBadges;
    workout.volume = vol;
    workout.intensityLevel = inten;
    if (customTargetMi != null) workout.targetDistance = customTargetMi;
  }
  const why = [...adjustmentNotes];
  if (focus === 'auto') why.push('Auto-Recommend chose this because: ' + autoReason);
  if (downgraded) why.push('The requested ' + (WORKOUT_FOCUSES.find(f => f.key === requestedKind)?.label || requestedKind) + ' session was changed to protect recovery.');
  why.push(workout.note);
  const src = fitness.source === 'vo2max' ? 'Garmin VO2 max of ' + fitness.vo2Max : 'the ' + (PR_DISTANCES[fitness.prDistance]?.label || '') + ' time of ' + formatSeconds(fitness.prTimeSec);
  why.push('Target paces come from ' + src + ', which gives a fitness score (VDOT) of about ' + fitness.vdot.toFixed(1) + '.');

  for (const n of filterNotes) watchFor.push(n);
  return { workout, zones, why, watchFor, downgraded, requestedKind, guardrail: guard, fitness, filterBadges: [...adjustmentBadges, ...filterBadges(excludedDays, excludedTypes)], volume: vol, intensity: inten, targetDistance: customTargetMi };
}

// ---------------------------------------------------------------------------
// Mode B: multi-week plan
// ---------------------------------------------------------------------------
const DAY_PATTERNS = {
  4: [0, 2, 4, 6],
  5: [0, 1, 3, 4, 6],
  6: [0, 1, 2, 3, 4, 6],
};

function phaseWeekKinds(phase, weekIdx, weeks, exp) {
  const hardOk = true;
  const q1 = exp === 'beginner' ? 'fartlek' : 'interval';
  switch (phase) {
    case 'summer_base':
      return { quality1: weekIdx % 2 === 0 ? 'strides' : 'fartlek', quality2: 'strides', long: 'long_run', qualityIsHard: weekIdx % 2 !== 0 };
    case 'early_build':
      return { quality1: q1, quality2: 'tempo', long: 'long_run', qualityIsHard: hardOk };
    case 'mid_season':
      return { quality1: 'tempo', quality2: exp === 'beginner' ? 'strides' : 'interval', long: 'long_run', qualityIsHard: true };
    case 'championship_taper':
    default:
      return { quality1: weekIdx === weeks - 1 ? 'shakeout' : 'tempo', quality2: 'strides', long: 'long_run', qualityIsHard: weekIdx !== weeks - 1 };
  }
}

function weeklyTargetsMi({ startMi, weeks, phase, exp }) {
  const out = [];
  let cur = startMi;
  for (let i = 0; i < weeks; i++) {
    if (i === 0) { out.push(cur); continue; }
    if (phase === 'championship_taper') {
      const cuts = weeks === 1 ? [0.8] : weeks === 2 ? [0.85, 0.7] : [0.9, 0.8, 0.65];
      cur = startMi * (cuts[i] ?? 0.65);
    } else if (phase === 'mid_season') {
      cur = cur * 1.0;
    } else if (weeks === 4 && i === 3 && phase === 'early_build') {
      cur = cur * 0.9; // recovery week
    } else {
      cur = cur * (exp === 'beginner' ? 1.08 : 1.08);
    }
    out.push(cur);
  }
  return out;
}

/**
 * Mode B: build a 1, 2 or 4 week plan starting on the Monday of startDate's week
 * (or startDate if it is a Monday). Returns weeks with day-by-day workouts.
 */
function buildBaseTrainingPlan({
  fitness, units = 'mi', weeks = 4, phase = 'early_build', experience = 'intermediate',
  daysPerWeek = 5, raceDay = null, startDate, context = {}, excludedDays = [], excludedTypes = [],
  workoutIntensity = 'standard',
} = {}) {
  if (!fitness || !Number.isFinite(fitness.vdot)) return null;
  const exp = normalizeExperience(experience);
  const ph = normalizePhase(phase);
  const nWeeks = [1, 2, 4].includes(Number(weeks)) ? Number(weeks) : 4;
  const dpw = [4, 5, 6].includes(Number(daysPerWeek)) ? Number(daysPerWeek) : 5;
  const offDays = new Set(normalizeExcludedDays(excludedDays));
  const skipTypes = new Set(normalizeExcludedTypes(excludedTypes));
  const dayChoice = chooseRunningDays(dpw, offDays);
  const effectiveDpw = dayChoice.target;
  const zones = computePaceZones(fitness.vdot, units);
  const start = startDate || toDateStr(new Date());
  const monday = addDays(start, -weekdayIndex(start));

  const baseMi = context.avgWeeklyMi && context.avgWeeklyMi > 3
    ? context.avgWeeklyMi
    : EXPERIENCE_LEVELS[exp].baseWeeklyMi;
  const startMi = baseMi;
  const targets = weeklyTargetsMi({ startMi, weeks: nWeeks, phase: ph, exp });
  const guard = recoveryGuardrail(context);

  let raceIdx = null;
  if (raceDay != null && raceDay !== '' && raceDay !== 'none') {
    const r = String(raceDay).toLowerCase();
    const map = { monday: 0, tuesday: 1, wednesday: 2, thursday: 3, friday: 4, saturday: 5, sunday: 6 };
    raceIdx = map[r] != null ? map[r] : (Number.isFinite(Number(raceDay)) ? Number(raceDay) : null);
  }

  const pattern = dayChoice.days;
  const planWeeks = [];
  for (let w = 0; w < nWeeks; w++) {
    const weekStart = addDays(monday, w * 7);
    const targetMi = targets[w];
    const weeklyKm = mi(targetMi);
    const kinds = phaseWeekKinds(ph, w, nWeeks, exp);
    const days = [];
    const runningDays = new Set(pattern);

    // Race day for this week, only when the coach picked one and the phase includes racing.
    let raceThisWeek = null;
    if (raceIdx != null && (ph === 'mid_season' || ph === 'championship_taper')) raceThisWeek = raceIdx;

    const slots = {};
    for (let d = 0; d < 7; d++) slots[d] = runningDays.has(d) ? 'easy' : 'rest';
    if (raceThisWeek != null && offDays.has(engineToJsDay(raceThisWeek))) raceThisWeek = null; // race day is a day off
    if (raceThisWeek != null) slots[raceThisWeek] = 'race';

    // Long run: Sunday, unless Sunday is race day or the day after a Saturday race.
    let longIdx = 6;
    if (raceThisWeek === 6) longIdx = 5;
    if (raceThisWeek === 5) longIdx = 0;
    if (slots[longIdx] === 'rest') {
      const alt = [6, 5, 0, 4, 2].find(d => slots[d] === 'easy' && d !== raceThisWeek);
      if (alt != null) longIdx = alt;
    }
    if (slots[longIdx] === 'easy') slots[longIdx] = kinds.long;

    // Day after a race is recovery.
    if (raceThisWeek != null && raceThisWeek < 6 && slots[raceThisWeek + 1] === 'easy') slots[raceThisWeek + 1] = 'recovery';
    // Day before a race is a short shakeout.
    if (raceThisWeek != null && raceThisWeek > 0 && slots[raceThisWeek - 1] !== 'race') {
      if (slots[raceThisWeek - 1] === 'easy' || slots[raceThisWeek - 1] === kinds.long) slots[raceThisWeek - 1] = 'shakeout';
    }

    const isAdjacentHard = (d) => [d - 1, d + 1].some(x => x >= 0 && x < 7 && (slots[x] === 'race' || isHardKind(slots[x])));
    const place = (kind, preferred) => {
      const order = [preferred, ...pattern].filter((v, i, arr) => arr.indexOf(v) === i);
      for (const d of order) {
        if (slots[d] !== 'easy') continue;
        if (isHardKind(kind) && isAdjacentHard(d)) continue;
        slots[d] = kind;
        return true;
      }
      return false;
    };
    place(kinds.quality1, 1);
    const racesThisWeek = raceThisWeek != null;
    if (exp !== 'beginner' && effectiveDpw >= 5) {
      // In a race week, the second quality day becomes strides so the race is the hard effort.
      place(racesThisWeek ? 'strides' : kinds.quality2, 3);
    }
    if (slots[0] === 'easy' && effectiveDpw >= 5) slots[0] = 'strides';

    // Coach filters: never schedule a skipped workout type; substitute easy aerobic running.
    const skippedQualityDays = new Set();
    for (let d = 0; d < 7; d++) {
      if (skipTypes.has(slots[d])) {
        skippedQualityDays.add(d);
        slots[d] = 'easy';
      }
    }
    // Days off are always rest days.
    for (let d = 0; d < 7; d++) {
      if (offDays.has(engineToJsDay(d))) slots[d] = 'rest';
    }

    // Recovery guardrail applies to the first days of week 1 only (today's state).
    if (w === 0 && guard.lowRecovery) {
      const firstRun = pattern[0];
      if (isHardKind(slots[firstRun])) slots[firstRun] = 'recovery';
    }

    // Intensity filter: lower replaces hard training with aerobic running;
    // higher adds or upgrades quality work only where it remains safe.
    if (workoutIntensity === 'lower') {
      let converted = 0;
      for (let d = 0; d < 7; d++) {
        if (isHardKind(slots[d]) && slots[d] !== 'race') {
          slots[d] = !skipTypes.has('strides') && converted % 2 === 0 ? 'strides' : 'easy';
          converted++;
        }
      }
    } else if (workoutIntensity === 'higher') {
      const protectedWeek = w === 0 && guard.lowRecovery;
      const finalTaper = ph === 'championship_taper' && w === nWeeks - 1;
      const previousHard = w > 0 && isHardKind(planWeeks[w - 1].days[6].kind);
      const adjacent = (d) => (d === 0 ? previousHard : isHardKind(slots[d - 1])) || (d < 6 && isHardKind(slots[d + 1]));

      if (!protectedWeek) {
        for (let d = 0; d < 7; d++) {
          if (slots[d] === 'fartlek' && exp !== 'beginner') {
            if (!skipTypes.has('interval')) slots[d] = 'interval';
            else if (!skipTypes.has('tempo')) slots[d] = 'tempo';
          }
        }
      }
      if (!protectedWeek && !finalTaper && raceThisWeek == null) {
        const maxHard = EXPERIENCE_LEVELS[exp].hardDays;
        let choices = exp === 'beginner'
          ? ['fartlek']
          : ['tempo', 'interval'].filter(k => !skipTypes.has(k));
        if (exp === 'beginner' && skipTypes.has('tempo') && skipTypes.has('interval')) choices = [];
        // Do not add replacement hard sessions on days whose workout was skipped.
        const order = [1, 3, 4, 0, 2, 5, 6];
        for (const d of order) {
          const hard = Object.values(slots).filter(k => isHardKind(k)).length;
          if (hard >= maxHard || !choices.length) break;
          if (skippedQualityDays.has(d)) continue;
          if (slots[d] !== 'easy' && slots[d] !== 'strides') continue;
          if (offDays.has(engineToJsDay(d)) || adjacent(d)) continue;
          const choice = choices.find(k => !Object.values(slots).includes(k)) || choices[0];
          slots[d] = choice;
        }
      }
    }

    // Keep adjusted plans separated across week boundaries as well.
    if (workoutIntensity !== 'standard' && w > 0 && isHardKind(planWeeks[w - 1].days[6].kind) &&
        isHardKind(slots[0]) && slots[0] !== 'race') {
      slots[0] = 'easy';
    }

    // Build workouts, then scale distances to weekly target.
    const built = [];
    for (let d = 0; d < 7; d++) {
      const date = addDays(weekStart, d);
      built.push(buildWorkout({ kind: slots[d], date, zones, units, experience: exp, weeklyKm, phase: ph }));
    }
    const sumKm = built.reduce((a, b) => a + (b.distanceKm || 0), 0);
    if (sumKm > 0) {
      const scale = weeklyKm / sumKm;
      for (const b of built) {
        if (b.distanceKm > 0 && b.kind !== 'race') b.distanceKm = Math.max(mi(1), roundDist(b.distanceKm * scale, units));
      }
      // Enforce long-run cap at 25% of weekly volume.
      const total = built.reduce((a, b) => a + (b.distanceKm || 0), 0);
      for (const b of built) {
        if (b.kind === 'long_run' && b.distanceKm > total * 0.25 + 0.01) {
          const excess = b.distanceKm - total * 0.25;
          b.distanceKm = roundDist(total * 0.25, units);
          const easyDays = built.filter(x => x.kind === 'easy' || x.kind === 'strides' || x.kind === 'recovery');
          if (easyDays.length) easyDays[0].distanceKm = roundDist(easyDays[0].distanceKm + excess / easyDays.length * easyDays.length, units);
        }
      }
    }
    for (const b of built) b.weekday = WEEKDAY_NAMES[weekdayIndex(b.date)];

    // Rounding can push a ramp slightly past the target; trim easy running so no
    // week grows more than 10% over the previous week.
    if (w > 0 && ph !== 'championship_taper') {
      const prevTotal = planWeeks[w - 1].totalKm;
      let total = built.reduce((a, b) => a + (b.distanceKm || 0), 0);
      let guardN = 0;
      while (prevTotal > 0 && total > prevTotal * 1.10 && guardN < 40) {
        const adjustable = built.filter(b => b.distanceKm > mi(1) && b.kind !== 'race')
          .sort((a, b) => b.distanceKm - a.distanceKm);
        if (!adjustable.length) break;
        adjustable[0].distanceKm = Math.max(mi(1), adjustable[0].distanceKm - mi(0.25));
        total = built.reduce((a, b) => a + (b.distanceKm || 0), 0);
        guardN++;
      }
    }

    const totalKm = built.reduce((a, b) => a + (b.distanceKm || 0), 0);
    const hardCount = built.filter(b => isHardKind(b.kind) && b.kind !== 'race').length + built.filter(b => b.kind === 'race').length;
    const prevMi = w === 0 ? null : planWeeks[w - 1].totalKm / KM_PER_MI;
    const changePct = prevMi ? Math.round((totalKm / KM_PER_MI / prevMi - 1) * 100) : null;
    const badges = [];
    if (changePct == null) badges.push(context.avgWeeklyMi ? 'Starts from recent average mileage' : 'Starts from ' + EXPERIENCE_LEVELS[exp].label + ' baseline');
    else if (changePct > 0) badges.push('+' + changePct + '% ' + (changePct <= 10 ? 'safe ramp' : 'check ramp'));
    else if (changePct < 0) badges.push(changePct + '% ' + (ph === 'championship_taper' ? 'taper' : 'easier week'));
    else badges.push('Holds steady');
    badges.push(hardCount + ' quality day' + (hardCount === 1 ? '' : 's') + (built.some(b => b.kind === 'long_run') ? ' + 1 long run' : ''));

    planWeeks.push({
      index: w + 1,
      startDate: weekStart,
      endDate: addDays(weekStart, 6),
      targetMi,
      totalKm,
      changePct,
      badges,
      days: built,
    });
  }

  const notes = [
    SEASON_PHASES[ph].plain,
    'Weekly mileage never increases more than about 10% from one week to the next.',
    'Hard days are separated by easy or rest days, and the long run stays near a quarter of weekly mileage.',
  ];
  if (exp === 'beginner') notes.push('For a first-year runner, only one harder session per week is used, and fartlek replaces harder intervals.');
  if (!context.avgWeeklyMi) notes.push('No recent shared mileage was found, so the plan starts from a typical ' + EXPERIENCE_LEVELS[exp].label + ' weekly volume. Adjust if the athlete runs more or less.');
  if (guard.lowRecovery) notes.push(guard.message + ' The first hard day of week 1 was adjusted if needed.');

  const fBadges = filterBadges(excludedDays, excludedTypes);
  if (dayChoice.target < dayChoice.requested) {
    notes.push('You asked for ' + dayChoice.requested + ' days per week but marked ' + offDays.size + ' day' + (offDays.size === 1 ? '' : 's') + ' off, so the plan runs ' + dayChoice.target + ' day' + (dayChoice.target === 1 ? '' : 's') + ' per week on the allowed days.');
  }
  if (offDays.size) notes.push('No running is scheduled on ' + [...offDays].map(d => JS_DAY_NAMES_FULL[d]).join(', ') + '.');
  if (skipTypes.size) notes.push('Skipped workout types (' + [...skipTypes].map(t => TYPE_BADGE[t].replace('No ', '')).join(', ') + ') are replaced with easy aerobic running.');
  if (raceIdx != null && offDays.has(engineToJsDay(raceIdx)) && (ph === 'mid_season' || ph === 'championship_taper')) notes.push('The chosen race day is marked as a day off, so no race was scheduled.');

  return { weeks: planWeeks, zones, phase: ph, experience: exp, daysPerWeek: effectiveDpw, requestedDaysPerWeek: dayChoice.requested, notes, guardrail: guard, fitness, units, filterBadges: fBadges, excludedDays: [...offDays], excludedTypes: [...skipTypes] };
}


/** Apply independent weekly-mileage and intensity choices to a training plan. */
export function buildTrainingPlan(options = {}) {
  const weeklyMileage = normalizeMileageLevel(options.weeklyMileage);
  const workoutIntensity = normalizeLevel(options.workoutIntensity);
  const rawTarget = parsePositive(options.targetWeeklyMiles);
  let customPeakMi = null;
  let customClamped = false;
  if (rawTarget != null) {
    customPeakMi = clamp(rawTarget, CUSTOM_WEEKLY_MIN_MI, CUSTOM_WEEKLY_MAX_MI);
    customClamped = Math.abs(customPeakMi - rawTarget) > 0.001;
  }
  if (weeklyMileage === 'standard' && workoutIntensity === 'standard' && customPeakMi == null) {
    return buildBaseTrainingPlan({ ...options, workoutIntensity: 'standard' });
  }
  const reference = buildBaseTrainingPlan({ ...options, workoutIntensity: 'standard' });
  if (!reference) return null;
  const plan = workoutIntensity === 'standard'
    ? reference
    : buildBaseTrainingPlan({ ...options, workoutIntensity });
  const { zones, units, experience: exp, phase: ph } = plan;
  const skipTypes = new Set(plan.excludedTypes);

  const refTotals = reference.weeks.map(w => w.totalKm);
  const refPeak = Math.max(0, ...refTotals);
  const capMi = HS_WEEKLY_CAP_MI[exp];
  const capKm = mi(capMi);
  let factor = PLAN_MILEAGE_FACTORS[weeklyMileage];
  if (customPeakMi != null && refPeak > 0) factor = mi(customPeakMi) / refPeak;

  // Desired total for each week, following the standard plan's shape.
  let desired = refTotals.map(t => t * factor);
  let capped = false;
  desired = desired.map((d, i) => {
    if (d > capKm && d > refTotals[i]) {
      capped = true;
      return Math.max(refTotals[i], capKm);
    }
    return d;
  });
  // Low readiness or short sleep: do not raise mileage above the standard plan.
  let recoveryLimited = false;
  if (plan.guardrail.lowRecovery) {
    desired = desired.map((d, i) => {
      if (d > refTotals[i] + 0.001) { recoveryLimited = true; return refTotals[i]; }
      return d;
    });
  }

  const increasing = desired.some((d, i) => d > refTotals[i] + 0.001);
  if (increasing) {
    // Build up smoothly: start no more than ~10% above the standard first week,
    // then allow up to ~10% growth per week until the target is reached.
    const first = Math.min(desired[0], Math.max(refTotals[0], refTotals[0] * 1.10));
    desired[0] = first;
    for (let i = 1; i < desired.length; i++) {
      if (ph === 'championship_taper') continue;
      desired[i] = Math.min(desired[i], desired[i - 1] * 1.10);
    }
    // If the ramp could not reach the target peak, let earlier weeks rise a bit
    // (still <= 10% per week) only when the target itself needs it.
    for (let pass = 0; pass < 3 && ph !== 'championship_taper'; pass++) {
      for (let i = desired.length - 1; i > 0; i--) {
        const goal = Math.min(refTotals[i] * factor, capKm);
        if (desired[i] < goal - 0.001 && desired[i - 1] < desired[i] * 1.0) {
          // nothing
        }
        if (desired[i] < goal - 0.001) {
          const needPrev = desired[i] > 0 ? goal / 1.10 : 0;
          if (desired[i - 1] < needPrev) desired[i - 1] = Math.min(needPrev, Math.max(desired[i - 1], capKm));
        }
      }
    }
  }

  const dayCapKm = mi(SINGLE_DAY_CAP_MI[exp]);
  let dayCapped = false;
  let peakShort = false;

  plan.weeks.forEach((week, wi) => {
    const ref = reference.weeks[wi];
    let want = desired[wi];
    const prev = wi > 0 ? plan.weeks[wi - 1].totalKm : 0;
    if (prev > 0 && ph !== 'championship_taper') want = Math.min(want, prev * 1.10);

    const days = week.days;
    const races = days.filter(d => !d.rest && d.kind === 'race');
    const movable = days.filter(d => !d.rest && d.kind !== 'race' && d.distanceKm > 0);
    const fixed = races.reduce((a, d) => a + d.distanceKm, 0);
    const movableKm = movable.reduce((a, d) => a + d.distanceKm, 0);

    if (movableKm > 0) {
      const available = Math.max(0, want - fixed);
      for (const d of movable) d.distanceKm = fineDist(d.distanceKm / movableKm * available);

      // Keep the long run at or below a quarter of the week's mileage.
      for (const d of movable.filter(x => x.kind === 'long_run')) {
        const limit = Math.floor(want * 0.25 * 100) / 100;
        if (d.distanceKm > limit) {
          const excess = d.distanceKm - limit;
          d.distanceKm = limit;
          const others = movable.filter(x => x !== d);
          const preferred = others.filter(x => x.kind === 'easy' || x.kind === 'strides' || x.kind === 'recovery');
          const recipients = preferred.length ? preferred : others;
          if (recipients.length) {
            const share = excess / recipients.length;
            for (const r of recipients) r.distanceKm = fineDist(r.distanceKm + share);
          }
        }
      }

      // Sensible single-day cap; move overflow onto other running days when possible.
      for (let guardN = 0; guardN < 20; guardN++) {
        const over = movable.filter(d => d.distanceKm > dayCapKm + 0.001);
        if (!over.length) break;
        let excess = 0;
        for (const d of over) { excess += d.distanceKm - dayCapKm; d.distanceKm = dayCapKm; }
        dayCapped = true;
        const receivers = movable.filter(d => d.distanceKm < dayCapKm - 0.001 && d.kind !== 'long_run');
        if (!receivers.length) break;
        const share = excess / receivers.length;
        for (const r of receivers) r.distanceKm = fineDist(Math.min(dayCapKm, r.distanceKm + share));
      }

      let total = days.reduce((a, d) => a + (d.distanceKm || 0), 0);
      const diff = fineDist(want - total);
      if (Math.abs(diff) > 0.001) {
        const correction = movable.find(d => d.kind === 'easy' && d.distanceKm + diff <= dayCapKm) ||
          movable.find(d => d.kind !== 'long_run' && d.distanceKm + diff > 0) || movable[0];
        if (correction && correction.distanceKm + diff > 0) {
          if (correction.kind !== 'long_run' || diff < 0) correction.distanceKm = fineDist(correction.distanceKm + diff);
        }
      }
      total = days.reduce((a, d) => a + (d.distanceKm || 0), 0);
      if (prev > 0 && ph !== 'championship_taper' && total > prev * 1.10) {
        let over = total - prev * 1.10;
        const trims = [...movable].sort((a, b) => b.distanceKm - a.distanceKm);
        for (const trim of trims) {
          if (over <= 0.001) break;
          const can = Math.max(0, trim.distanceKm - mi(1));
          const cut = Math.min(can, over);
          trim.distanceKm = fineDist(trim.distanceKm - cut);
          over -= cut;
        }
      }
    }

    week.totalKm = fineDist(days.reduce((a, d) => a + (d.distanceKm || 0), 0));
    week.targetMi = week.totalKm / KM_PER_MI;
    week.changePct = prev ? Math.round((week.totalKm / prev - 1) * 100) : null;

    week.days = days.map(d => {
      if (d.rest || d.kind === 'race') return d;
      const base = buildWorkout({ kind: d.kind, date: d.date, zones, units, experience: exp, weeklyKm: week.totalKm, phase: ph });
      const protect = wi === 0 && plan.guardrail.lowRecovery && workoutIntensity === 'higher' && !isHardKind(d.kind);
      const out = prescribeAdjustedWorkout(base, {
        distanceKm: d.distanceKm,
        intensity: isHardKind(d.kind) || workoutIntensity === 'lower' ? workoutIntensity : 'standard',
        zones, units, experience: exp, skipTypes,
        protectedRecovery: protect,
      });
      out.weekday = d.weekday;
      out.weeklyMileage = weeklyMileage;
      out.intensityLevel = workoutIntensity;
      return out;
    });

    const hardCount = week.days.filter(d => isHardKind(d.kind)).length;
    const badges = [];
    if (week.changePct == null) badges.push(reference.weeks[0].badges[0]);
    else if (week.changePct > 0) badges.push('+' + week.changePct + '% ' + (week.changePct <= 10 ? 'safe ramp' : 'check ramp'));
    else if (week.changePct < 0) badges.push(week.changePct + '% ' + (ph === 'championship_taper' ? 'taper' : 'easier week'));
    else badges.push('Holds steady');
    badges.push(hardCount + ' quality day' + (hardCount === 1 ? '' : 's') + (week.days.some(d => d.kind === 'long_run') ? ' + 1 long run' : ''));
    week.badges = badges;
  });

  const peakMi = Math.max(0, ...plan.weeks.map(w => w.totalKm)) / KM_PER_MI;
  const unitLabel = units === 'km' ? 'km' : 'mi';
  const showDist = (miles) => fmtMi(units === 'km' ? miles * KM_PER_MI : miles) + ' ' + unitLabel + '/wk';
  if (customPeakMi != null && peakMi < customPeakMi * 0.95 && !capped && !recoveryLimited) peakShort = true;

  let mileageBadge;
  let mileageNote;
  if (customPeakMi != null) {
    mileageBadge = 'Target peak: ' + showDist(customPeakMi);
    mileageNote = 'Target peak weekly mileage: ' + showDist(customPeakMi) + ' (custom). The plan builds toward this peak and the highest week is about ' + showDist(peakMi) + '. The mileage preset is overridden while a custom target is set.';
    if (customClamped) mileageNote += ' The custom target was kept within ' + showDist(CUSTOM_WEEKLY_MIN_MI) + ' to ' + showDist(CUSTOM_WEEKLY_MAX_MI) + '.';
  } else {
    mileageBadge = 'Weekly Mileage: ' + MILEAGE_NAMES[weeklyMileage] +
      (weeklyMileage === 'standard' ? '' : ' (' + pctText(PLAN_MILEAGE_FACTORS[weeklyMileage]) + ')');
    mileageNote = weeklyMileage === 'standard'
      ? 'Weekly Mileage: Standard. Uses the usual weekly mileage.'
      : 'Weekly Mileage: ' + MILEAGE_NAMES[weeklyMileage] + '. About ' + Math.round(Math.abs(PLAN_MILEAGE_FACTORS[weeklyMileage] - 1) * 100) + '% ' +
        (PLAN_MILEAGE_FACTORS[weeklyMileage] < 1 ? 'less' : 'more') + ' running than the standard plan. Peak week is about ' + showDist(peakMi) + '.';
  }
  const intensityBadge = 'Workout Intensity: ' + LEVEL_NAMES[workoutIntensity];
  plan.weeklyMileage = weeklyMileage;
  plan.workoutIntensity = workoutIntensity;
  plan.targetWeeklyMiles = customPeakMi;
  plan.peakWeeklyMi = Math.round(peakMi * 10) / 10;
  plan.filterBadges = [mileageBadge, intensityBadge, ...plan.filterBadges];
  plan.notes.unshift(
    mileageNote,
    workoutIntensity === 'lower'
      ? 'Workout Intensity: Lower. Hard training sessions are replaced with easy aerobic running and relaxed strides. Scheduled races stay on the calendar.'
      : workoutIntensity === 'higher'
        ? 'Workout Intensity: Higher. Quality days use sharper, controlled efforts with easy days between them.'
        : 'Workout Intensity: Standard. Uses the usual mix of easy and quality workouts.',
  );
  if (capped) plan.notes.push('Weekly mileage was limited to ' + showDist(capMi) + ' to stay within a safe high school range for the athlete\'s experience level.');
  if (recoveryLimited) plan.notes.push('Recovery is low right now, so weekly mileage was not raised above the standard plan. Increase it once readiness and sleep recover.');
  if (peakShort) plan.notes.push('The peak week is about ' + showDist(peakMi) + ', a little under the target, because weekly mileage increases by no more than about 10% per week. Add weeks or start from a higher recent mileage to get closer.');
  if (dayCapped) plan.notes.push('Single-day runs were limited to ' + fmtMi(units === 'km' ? SINGLE_DAY_CAP_MI[exp] * KM_PER_MI : SINGLE_DAY_CAP_MI[exp]) + ' ' + unitLabel + ' for this experience level.');
  return plan;
}

// ---------------------------------------------------------------------------
// PlannedWorkout payload mapping
// ---------------------------------------------------------------------------
const RUN_TYPES = new Set(['easy', 'long_run', 'tempo', 'interval', 'fartlek', 'hill_repeats', 'race', 'recovery', 'progression']);
const INTENSITIES = new Set(['easy', 'moderate', 'hard', 'race_pace', 'recovery']);

function paceMidpoint(workout) {
  if (!workout.targetPace) return '';
  const m = String(workout.targetPace).match(/(\d+:\d{2})(?:[–-](\d+:\d{2}))?\s*(\/\w+)?/);
  if (!m) return workout.targetPace;
  return m[1] + (m[2] ? '–' + m[2] : '') + (m[3] ? ' ' + m[3] : '');
}

/** Map an engine workout to a PlannedWorkout record (schema fields only). */
export function toPlannedWorkoutPayload(workout, { athleteEmail, teamId, units = 'mi', coachNote = '' } = {}) {
  if (!workout || workout.rest || !(workout.distanceKm > 0)) return null;
  const km = Math.round(workout.distanceKm * 100) / 100;
  const payload = {
    title: workout.title,
    sport: 'run',
    run_type: RUN_TYPES.has(workout.run_type) ? workout.run_type : 'easy',
    scheduled_date: workout.date,
    target_distance_km: km,
    target_pace: paceMidpoint(workout),
    intensity: INTENSITIES.has(workout.intensity) ? workout.intensity : 'easy',
    warmup_description: workout.warmup || '',
    main_set_description: workout.mainSet || '',
    cooldown_description: workout.cooldown || '',
    description: workout.note || '',
    coach_notes: ['Suggested by AI Coach.', coachNote].filter(Boolean).join(' '),
    assigned_to: athleteEmail,
    status: 'upcoming',
  };
  if (teamId) payload.team_id = teamId;
  const dur = Number(workout.durationMinutes);
  if (workout.durationMinutes != null && workout.durationMinutes !== '' && Number.isFinite(dur) && dur > 0) payload.target_duration_minutes = Math.round(dur);
  if (workout.coachNotes) payload.coach_notes = [payload.coach_notes, String(workout.coachNotes).trim()].filter(Boolean).join(' ');
  // Estimated duration from distance and the slow end of the easy pace is not needed; leave unset.
  return payload;
}

// ---------------------------------------------------------------------------
// Optional AI explanation — anonymized numeric input only
// ---------------------------------------------------------------------------
const ALLOWED_LLM_KEYS = ['vdot', 'pr_distance', 'pr_time_sec', 'vo2_max', 'avg_weekly_miles', 'readiness_score', 'sleep_hours', 'season_phase', 'experience_level', 'workout_summary'];
const PR_KEYS = new Set(Object.keys(PR_DISTANCES));
const PHASE_KEYS = new Set(Object.keys(SEASON_PHASES));
const EXP_KEYS = new Set(Object.keys(EXPERIENCE_LEVELS));

const numOrNull = (v, lo, hi) => {
  const n = Number(v);
  return v != null && v !== '' && Number.isFinite(n) && n >= lo && n <= hi ? Math.round(n * 10) / 10 : null;
};

/**
 * Build the anonymized payload for the optional AI explanation.
 * Only allow-listed keys survive, and every value is a bounded number or a
 * fixed enum, except workout_summary which is rebuilt from engine fields.
 */
export function buildAnonymizedCoachData(input = {}) {
  const out = {};
  out.vdot = numOrNull(input.vdot, 15, 90);
  out.pr_distance = PR_KEYS.has(normalizeDistanceKey(input.pr_distance)) ? normalizeDistanceKey(input.pr_distance) : null;
  out.pr_time_sec = numOrNull(input.pr_time_sec, 60, 20000);
  out.vo2_max = numOrNull(input.vo2_max, 20, 90);
  out.avg_weekly_miles = numOrNull(input.avg_weekly_miles, 0, 200);
  out.readiness_score = numOrNull(input.readiness_score, 0, 100);
  out.sleep_hours = numOrNull(input.sleep_hours, 0, 24);
  out.season_phase = PHASE_KEYS.has(input.season_phase) ? input.season_phase : null;
  out.experience_level = EXP_KEYS.has(normalizeExperience(input.experience_level)) ? normalizeExperience(input.experience_level) : null;
  const ws = input.workout && typeof input.workout === 'object' ? input.workout : null;
  out.workout_summary = ws
    ? [String(ws.title || '').replace(/[^A-Za-z0-9 +×x/–-]/g, '').slice(0, 60), ws.run_type && RUN_TYPES.has(ws.run_type) ? ws.run_type : '', ws.distanceKm ? (Math.round((ws.distanceKm / KM_PER_MI) * 10) / 10) + ' mi' : ''].filter(Boolean).join(', ')
    : (typeof input.plan_summary === 'string' ? input.plan_summary.replace(/[^A-Za-z0-9 ,.%+–-]/g, '').slice(0, 160) : null);
  for (const k of Object.keys(out)) if (!ALLOWED_LLM_KEYS.includes(k) || out[k] == null) delete out[k];
  return out;
}

export function buildCoachExplanationPrompt(anon) {
  return [
    'You are helping a brand-new high school cross country coach who has never coached before.',
    'Using ONLY this anonymized training data (JSON), write 3 short, plain-English sentences:',
    '1) what this training is trying to accomplish, 2) one thing the coach should watch for, 3) one encouraging tip.',
    'Do not invent athlete names, medical claims, or numbers that are not given. No markdown.',
    JSON.stringify(anon),
  ].join('\n');
}

/**
 * Final Surge-style interval analysis for workout detail.
 *
 * Pure, dependency-free helpers that split a workout's non-GPS sample stream
 * (ActivityDetail.samples: { t, d, hr, pace, cadence, elev, power, stride_m, gct_ms, vo_cm })
 * or its recorded watch laps (ActivityDetail.laps) into intervals:
 *   - watch_laps            recorded Garmin / Apple Watch laps
 *   - distance intervals    1 mi, 0.5 mi, 1 km, 800m, 400m, custom distance
 *   - time intervals        custom time (e.g. 1, 2, 3, 5 min or any mm:ss)
 *
 * Distance/time boundaries are interpolated between samples so split durations are
 * accurate even when the stored stream is downsampled. Every split carries
 * startSec/endSec and startDistM/endDistM so a tapped row can be highlighted on the chart.
 */

export const METERS_PER_MILE = 1609.344;
export const FEET_PER_METER = 3.28084;

export const INTERVAL_PRESETS = [
  { key: 'watch_laps', label: 'Watch Laps', kind: 'laps' },
  { key: '1mi', label: '1 mi', kind: 'distance', meters: METERS_PER_MILE },
  { key: '0.5mi', label: '0.5 mi', kind: 'distance', meters: METERS_PER_MILE / 2 },
  { key: '1km', label: '1 km', kind: 'distance', meters: 1000 },
  { key: '800m', label: '800m', kind: 'distance', meters: 800 },
  { key: '400m', label: '400m', kind: 'distance', meters: 400 },
  { key: 'custom_distance', label: 'Custom distance', kind: 'custom_distance' },
  { key: 'custom_time', label: 'Custom time', kind: 'custom_time' },
];

const MAX_SPLITS = 1000;
const EPS = 1e-6;

const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const roundN = (v, d = 1) => {
  const n = num(v);
  if (n === null) return null;
  const f = 10 ** d;
  return Math.round(n * f) / f;
};

const pos = (v) => {
  const n = num(v);
  return n !== null && n > 0 ? n : null;
};

/** Convert a user-entered custom distance to meters. unit: 'mi' | 'km' | 'm'. */
export function customDistanceToMeters(value, unit = 'm') {
  const v = num(value);
  if (v === null || v <= 0) return null;
  if (unit === 'mi') return v * METERS_PER_MILE;
  if (unit === 'km') return v * 1000;
  return v;
}

/** Convert custom time minutes + seconds to seconds. */
export function customTimeToSeconds(minutes, seconds = 0) {
  const m = num(minutes) ?? 0;
  const s = num(seconds) ?? 0;
  const total = m * 60 + s;
  return total > 0 ? total : null;
}

/** Clean and sort samples by elapsed time; enforce non-decreasing distance. */
export function prepareSamples(samples) {
  if (!Array.isArray(samples)) return [];
  const pts = [];
  for (const s of samples) {
    if (!s || typeof s !== 'object') continue;
    const t = num(s.t ?? s.elapsed_sec);
    if (t === null || t < 0) continue;
    pts.push({
      t,
      d: num(s.d ?? s.distance_m),
      hr: pos(s.hr),
      pace: pos(s.pace),
      cadence: pos(s.cadence),
      power: num(s.power) !== null && num(s.power) >= 0 ? num(s.power) : null,
      elev: num(s.elev ?? s.elevation_m),
      stride_m: pos(s.stride_m),
      gct_ms: pos(s.gct_ms),
      vo_cm: pos(s.vo_cm),
    });
  }
  pts.sort((a, b) => a.t - b.t);
  // Collapse duplicate timestamps (keep the last) and make distance monotonic.
  const out = [];
  let maxD = null;
  for (const p of pts) {
    if (p.d !== null) {
      if (maxD !== null && p.d < maxD) p.d = maxD;
      maxD = p.d;
    }
    if (out.length && out[out.length - 1].t === p.t) out[out.length - 1] = p;
    else out.push(p);
  }
  // Fill missing distances by carrying forward so interpolation has anchors.
  let lastD = null;
  for (const p of out) {
    if (p.d === null && lastD !== null) p.d = lastD;
    if (p.d !== null) lastD = p.d;
  }
  return out;
}

export function hasDistanceStream(samples) {
  const pts = prepareSamples(samples);
  if (pts.length < 2) return false;
  const ds = pts.filter((p) => p.d !== null);
  return ds.length >= 2 && ds[ds.length - 1].d - ds[0].d > 0;
}

const INTERP_KEYS = ['hr', 'pace', 'cadence', 'power', 'elev', 'stride_m', 'gct_ms', 'vo_cm'];

function lerpPoint(a, b, f) {
  const out = { t: a.t + (b.t - a.t) * f, d: null };
  if (a.d !== null && b.d !== null) out.d = a.d + (b.d - a.d) * f;
  else out.d = a.d ?? b.d;
  for (const k of INTERP_KEYS) {
    if (a[k] !== null && b[k] !== null) out[k] = a[k] + (b[k] - a[k]) * f;
    else out[k] = f < 0.5 ? a[k] ?? b[k] : b[k] ?? a[k];
  }
  return out;
}

/** Points covering [startSec, endSec] with interpolated endpoints. */
function sliceByTime(pts, startSec, endSec) {
  if (!pts.length || endSec <= startSec) return [];
  const at = (target) => {
    if (target <= pts[0].t) return { ...pts[0], t: target };
    const last = pts[pts.length - 1];
    if (target >= last.t) return { ...last, t: target };
    for (let i = 0; i < pts.length - 1; i += 1) {
      const a = pts[i];
      const b = pts[i + 1];
      if (a.t <= target && target <= b.t) {
        const f = b.t > a.t ? (target - a.t) / (b.t - a.t) : 0;
        return lerpPoint(a, b, f);
      }
    }
    return { ...last };
  };
  const slice = [at(startSec)];
  for (const p of pts) if (p.t > startSec + EPS && p.t < endSec - EPS) slice.push(p);
  slice.push(at(endSec));
  return slice;
}

/** Time at which cumulative distance reaches targetD (first crossing). */
function timeAtDistance(pts, targetD) {
  const withD = pts.filter((p) => p.d !== null);
  if (!withD.length) return null;
  if (targetD <= withD[0].d) return withD[0].t;
  for (let i = 0; i < withD.length - 1; i += 1) {
    const a = withD[i];
    const b = withD[i + 1];
    if (a.d <= targetD && targetD <= b.d) {
      if (b.d - a.d <= EPS) continue;
      const f = (targetD - a.d) / (b.d - a.d);
      return a.t + (b.t - a.t) * f;
    }
  }
  return withD[withD.length - 1].t;
}

function weightedAvg(slice, key) {
  let w = 0;
  let sum = 0;
  for (let i = 0; i < slice.length - 1; i += 1) {
    const dt = slice[i + 1].t - slice[i].t;
    if (dt <= 0) continue;
    const a = slice[i][key];
    const b = slice[i + 1][key];
    if (a !== null && b !== null) {
      sum += ((a + b) / 2) * dt;
      w += dt;
    } else if (a !== null || b !== null) {
      sum += (a ?? b) * dt;
      w += dt;
    }
  }
  if (w > 0) return sum / w;
  const vals = slice.map((p) => p[key]).filter((v) => v !== null && v !== undefined);
  return vals.length ? vals.reduce((x, y) => x + y, 0) / vals.length : null;
}

function maxOf(slice, key) {
  const vals = slice.map((p) => p[key]).filter((v) => v !== null && v !== undefined);
  return vals.length ? Math.max(...vals) : null;
}

function elevationStats(slice) {
  let gain = 0;
  let loss = 0;
  let has = false;
  let prev = null;
  for (const p of slice) {
    if (p.elev === null || p.elev === undefined) continue;
    has = true;
    if (prev !== null) {
      const diff = p.elev - prev;
      if (diff > 0) gain += diff;
      else loss += -diff;
    }
    prev = p.elev;
  }
  return has ? { gain, loss } : null;
}

/** Summarize an interpolated slice into a split row. */
function summarizeSlice(slice, { lapIndex, label, startSec, endSec, startDistM, endDistM, partial = false }) {
  const durationSec = Math.max(0, endSec - startSec);
  const distanceM =
    startDistM !== null && endDistM !== null ? Math.max(0, endDistM - startDistM) : null;

  let avgPaceSecPerKm = null;
  if (distanceM !== null && distanceM > 5 && durationSec > 0) {
    avgPaceSecPerKm = durationSec / (distanceM / 1000);
  } else {
    avgPaceSecPerKm = weightedAvg(slice, 'pace');
  }

  const elev = elevationStats(slice);
  const avgHr = weightedAvg(slice, 'hr');
  const maxHr = maxOf(slice, 'hr');
  const avgPower = weightedAvg(slice, 'power');
  const avgCadence = weightedAvg(slice, 'cadence');
  const maxCadence = maxOf(slice, 'cadence');
  const avgStrideM = weightedAvg(slice, 'stride_m');
  const avgGctMs = weightedAvg(slice, 'gct_ms');
  const netElev = elev ? elev.gain - elev.loss : null;

  return {
    lapIndex,
    index: lapIndex,
    label,
    partial,
    startSec: roundN(startSec, 2),
    endSec: roundN(endSec, 2),
    startDistM: roundN(startDistM, 1),
    endDistM: roundN(endDistM, 1),
    distance_m: roundN(distanceM, 1),
    distanceM: roundN(distanceM, 1),
    duration_sec: roundN(durationSec, 1),
    durationSec: roundN(durationSec, 1),
    avgPaceSecPerKm: roundN(avgPaceSecPerKm, 1),
    avgHr: avgHr !== null ? Math.round(avgHr) : null,
    maxHr: maxHr !== null ? Math.round(maxHr) : null,
    avgPower: avgPower !== null ? Math.round(avgPower) : null,
    avgPowerW: avgPower !== null ? Math.round(avgPower) : null,
    avgCadence: avgCadence !== null ? Math.round(avgCadence) : null,
    maxCadence: maxCadence !== null ? Math.round(maxCadence) : null,
    elevGainM: elev ? roundN(elev.gain, 1) : null,
    elevLossM: elev ? roundN(elev.loss, 1) : null,
    elevationGainM: elev ? roundN(elev.gain, 1) : null,
    elevationLossM: elev ? roundN(elev.loss, 1) : null,
    avgGradePct:
      netElev !== null && distanceM !== null && distanceM > 5 ? roundN((netElev / distanceM) * 100, 1) : null,
    avgStrideM: roundN(avgStrideM, 2),
    avgGctMs: avgGctMs !== null ? Math.round(avgGctMs) : null,
  };
}

function distanceAtTime(pts, t) {
  const s = sliceByTime(pts, t, t + EPS * 2);
  return s.length ? s[0].d : null;
}

/** Split samples into equal-distance intervals (meters). Keeps a partial final lap. */
export function splitByDistance(samples, intervalM) {
  const pts = prepareSamples(samples);
  const step = num(intervalM);
  if (pts.length < 2 || step === null || step <= 0) return [];
  const withD = pts.filter((p) => p.d !== null);
  if (withD.length < 2) return [];
  const baseD = withD[0].d;
  const totalD = withD[withD.length - 1].d - baseD;
  if (totalD <= 0) return [];

  const splits = [];
  let lapIndex = 1;
  let startOffset = 0;
  while (startOffset < totalD - 1 && lapIndex <= MAX_SPLITS) {
    const endOffset = Math.min(totalD, lapIndex * step);
    const startDistM = baseD + startOffset;
    const endDistM = baseD + endOffset;
    const startSec = lapIndex === 1 ? pts[0].t : timeAtDistance(pts, startDistM);
    const endSec = endOffset >= totalD - EPS ? pts[pts.length - 1].t : timeAtDistance(pts, endDistM);
    const slice = sliceByTime(pts, startSec, endSec);
    const partial = endOffset - startOffset < step * 0.995;
    splits.push(
      summarizeSlice(slice, {
        lapIndex,
        label: String(lapIndex),
        startSec,
        endSec,
        startDistM,
        endDistM,
        partial,
      }),
    );
    startOffset = endOffset;
    lapIndex += 1;
  }
  return splits;
}

/** Split samples into equal-time intervals (seconds). Keeps a partial final lap. */
export function splitByTime(samples, intervalSec) {
  const pts = prepareSamples(samples);
  const step = num(intervalSec);
  if (pts.length < 2 || step === null || step <= 0) return [];
  const t0 = pts[0].t;
  const tEnd = pts[pts.length - 1].t;
  const total = tEnd - t0;
  if (total <= 0) return [];

  const splits = [];
  let lapIndex = 1;
  let startRel = 0;
  while (startRel < total - 0.5 && lapIndex <= MAX_SPLITS) {
    const endRel = Math.min(total, lapIndex * step);
    const startSec = t0 + startRel;
    const endSec = t0 + endRel;
    const slice = sliceByTime(pts, startSec, endSec);
    splits.push(
      summarizeSlice(slice, {
        lapIndex,
        label: String(lapIndex),
        startSec,
        endSec,
        startDistM: distanceAtTime(pts, startSec),
        endDistM: distanceAtTime(pts, endSec),
        partial: endRel - startRel < step * 0.995,
      }),
    );
    startRel = endRel;
    lapIndex += 1;
  }
  return splits;
}

/**
 * Normalize recorded watch laps (Garmin / Apple Watch) into split rows.
 * When samples exist, max cadence and missing fields are filled from the stream.
 */
export function watchLapsToSplits(laps, samples = []) {
  if (!Array.isArray(laps) || laps.length === 0) return [];
  const pts = prepareSamples(samples);
  let runningSec = 0;
  let runningDist = 0;
  const baseD = pts.length && pts[0].d !== null ? pts[0].d : 0;
  return laps.map((lap, idx) => {
    const durationSec = num(lap.duration_sec) ?? 0;
    const distanceM = num(lap.distance_m);
    const startSec = num(lap.start_sec) ?? runningSec;
    const endSec = startSec + durationSec;
    const startDistM = runningDist;
    const endDistM = distanceM !== null ? runningDist + distanceM : runningDist;
    runningSec = endSec;
    runningDist = endDistM;

    const fromSamples =
      pts.length >= 2 && endSec > startSec
        ? summarizeSlice(sliceByTime(pts, startSec, endSec), {
            lapIndex: idx + 1,
            label: String(idx + 1),
            startSec,
            endSec,
            startDistM: baseD + startDistM,
            endDistM: baseD + endDistM,
          })
        : null;

    const lapIndex = num(lap.index) ?? idx + 1;
    const pace =
      num(lap.avg_pace_sec_per_km) ??
      (distanceM && durationSec && distanceM > 0 && durationSec > 0
        ? durationSec / (distanceM / 1000)
        : fromSamples?.avgPaceSecPerKm ?? null);
    const gain = num(lap.elevation_gain_m) ?? fromSamples?.elevGainM ?? null;
    const loss = num(lap.elevation_loss_m) ?? fromSamples?.elevLossM ?? null;
    const avgPower = num(lap.avg_power_w) ?? fromSamples?.avgPower ?? null;
    return {
      lapIndex,
      index: lapIndex,
      label: String(lapIndex),
      partial: false,
      startSec: roundN(startSec, 2),
      endSec: roundN(endSec, 2),
      startDistM: roundN(baseD + startDistM, 1),
      endDistM: roundN(baseD + endDistM, 1),
      distance_m: roundN(distanceM, 1),
      distanceM: roundN(distanceM, 1),
      duration_sec: roundN(durationSec, 1),
      durationSec: roundN(durationSec, 1),
      avgPaceSecPerKm: roundN(pace, 1),
      avgHr: num(lap.avg_hr) !== null ? Math.round(num(lap.avg_hr)) : fromSamples?.avgHr ?? null,
      maxHr: num(lap.max_hr) !== null ? Math.round(num(lap.max_hr)) : fromSamples?.maxHr ?? null,
      avgPower: avgPower !== null ? Math.round(avgPower) : null,
      avgPowerW: avgPower !== null ? Math.round(avgPower) : null,
      avgCadence:
        num(lap.avg_cadence) !== null ? Math.round(num(lap.avg_cadence)) : fromSamples?.avgCadence ?? null,
      maxCadence: fromSamples?.maxCadence ?? null,
      elevGainM: roundN(gain, 1),
      elevLossM: roundN(loss, 1),
      elevationGainM: roundN(gain, 1),
      elevationLossM: roundN(loss, 1),
      avgGradePct:
        gain !== null && distanceM && distanceM > 5
          ? roundN((((gain ?? 0) - (loss ?? 0)) / distanceM) * 100, 1)
          : fromSamples?.avgGradePct ?? null,
      avgStrideM: num(lap.avg_stride_length_m) ?? fromSamples?.avgStrideM ?? null,
      avgGctMs: num(lap.avg_ground_contact_ms) ?? fromSamples?.avgGctMs ?? null,
    };
  });
}

/**
 * Build splits for an interval mode.
 * mode: one of INTERVAL_PRESETS keys. custom: { distanceM } or { seconds }.
 */
export function buildIntervalSplits({ samples = [], laps = [], mode = '1mi', custom = {} } = {}) {
  const preset = INTERVAL_PRESETS.find((p) => p.key === mode);
  if (!preset) return [];
  if (preset.kind === 'laps') return watchLapsToSplits(laps, samples);
  if (preset.kind === 'distance') return splitByDistance(samples, preset.meters);
  if (preset.kind === 'custom_distance') return splitByDistance(samples, custom.distanceM);
  if (preset.kind === 'custom_time') return splitByTime(samples, custom.seconds);
  return [];
}

/** Total summary row across splits (duration-weighted averages, summed elevation). */
export function computeSplitsTotal(splits) {
  if (!Array.isArray(splits) || splits.length === 0) return null;
  const sum = (key) => {
    let s = 0;
    let any = false;
    for (const sp of splits) {
      const v = num(sp[key]);
      if (v !== null) {
        s += v;
        any = true;
      }
    }
    return any ? s : null;
  };
  const wavg = (key) => {
    let w = 0;
    let s = 0;
    for (const sp of splits) {
      const v = num(sp[key]);
      const dur = num(sp.duration_sec) ?? 0;
      if (v !== null && dur > 0) {
        s += v * dur;
        w += dur;
      }
    }
    return w > 0 ? s / w : null;
  };
  const max = (key) => {
    const vals = splits.map((sp) => num(sp[key])).filter((v) => v !== null);
    return vals.length ? Math.max(...vals) : null;
  };

  const distanceM = sum('distance_m');
  const durationSec = sum('duration_sec');
  const gain = sum('elevGainM');
  const loss = sum('elevLossM');
  const avgHr = wavg('avgHr');
  const avgPower = wavg('avgPower');
  const avgCadence = wavg('avgCadence');
  const maxCadence = max('maxCadence');
  const maxHr = max('maxHr');
  const first = splits[0];
  const last = splits[splits.length - 1];

  return {
    lapIndex: 'Total',
    label: 'Total',
    isTotal: true,
    startSec: first.startSec,
    endSec: last.endSec,
    startDistM: first.startDistM,
    endDistM: last.endDistM,
    distance_m: roundN(distanceM, 1),
    distanceM: roundN(distanceM, 1),
    duration_sec: roundN(durationSec, 1),
    durationSec: roundN(durationSec, 1),
    avgPaceSecPerKm:
      distanceM && durationSec && distanceM > 5 ? roundN(durationSec / (distanceM / 1000), 1) : null,
    avgHr: avgHr !== null ? Math.round(avgHr) : null,
    maxHr: maxHr !== null ? Math.round(maxHr) : null,
    avgPower: avgPower !== null ? Math.round(avgPower) : null,
    avgPowerW: avgPower !== null ? Math.round(avgPower) : null,
    avgCadence: avgCadence !== null ? Math.round(avgCadence) : null,
    maxCadence: maxCadence !== null ? Math.round(maxCadence) : null,
    elevGainM: roundN(gain, 1),
    elevLossM: roundN(loss, 1),
    elevationGainM: roundN(gain, 1),
    elevationLossM: roundN(loss, 1),
    avgGradePct:
      gain !== null && distanceM && distanceM > 5 ? roundN(((gain - (loss ?? 0)) / distanceM) * 100, 1) : null,
  };
}

// ---------- Display formatting (unit aware) ----------

function clockFromSeconds(total) {
  const t = Math.round(total);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** Pace as m:ss (no unit suffix). units: 'mi' | 'km'. */
export function formatPaceClock(secPerKm, units = 'mi') {
  const s = num(secPerKm);
  if (s === null || s <= 0 || s > 3600) return '—';
  return clockFromSeconds(units === 'km' ? s : s * (METERS_PER_MILE / 1000));
}

export function formatClock(seconds) {
  const s = num(seconds);
  if (s === null || s < 0) return '—';
  return clockFromSeconds(s);
}

/** Distance number in the user's units (2 decimals), no suffix. */
export function formatDistanceNumber(meters, units = 'mi') {
  const m = num(meters);
  if (m === null || m < 0) return '—';
  return (units === 'km' ? m / 1000 : m / METERS_PER_MILE).toFixed(2);
}

export function formatElevationNumber(meters, units = 'mi') {
  const m = num(meters);
  if (m === null) return '—';
  return Math.round(units === 'km' ? m : m * FEET_PER_METER).toLocaleString();
}

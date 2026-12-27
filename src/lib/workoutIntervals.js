/**
 * Pure, testable helpers for workout interval splitting, custom range summaries,
 * and athletic metric formatting (pace, cadence, stride, GCT, vertical oscillation, power, weather).
 */

export const METERS_PER_MILE = 1609.344;
export const FEET_PER_METER = 3.28084;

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

function avg(arr) {
  if (!arr.length) return null;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

/**
 * Compute summary metrics for a contiguous slice of non-GPS samples.
 * Sample shape: { t, d, hr, pace, cadence, elev, power, stride_m, gct_ms, vo_cm }
 */
export function summarizeSampleSlice(slice, { index = 1, label = 'Interval' } = {}) {
  if (!Array.isArray(slice) || slice.length === 0) return null;
  const first = slice[0];
  const last = slice[slice.length - 1];

  const startSec = num(first.t) ?? 0;
  const endSec = num(last.t) ?? startSec;
  const durationSec = Math.max(0, roundN(endSec - startSec, 1));

  const startDistM = num(first.d);
  const endDistM = num(last.d);
  const distanceM =
    startDistM !== null && endDistM !== null ? Math.max(0, roundN(endDistM - startDistM, 1)) : null;

  const hrs = slice.map((p) => num(p.hr)).filter((v) => v !== null && v > 0);
  const cads = slice.map((p) => num(p.cadence)).filter((v) => v !== null && v > 0);
  const pows = slice.map((p) => num(p.power)).filter((v) => v !== null && v > 0);
  const paces = slice.map((p) => num(p.pace)).filter((v) => v !== null && v > 0 && v < 1800);
  const strides = slice.map((p) => num(p.stride_m)).filter((v) => v !== null && v > 0);
  const gcts = slice.map((p) => num(p.gct_ms)).filter((v) => v !== null && v > 0);
  const vos = slice.map((p) => num(p.vo_cm)).filter((v) => v !== null && v > 0);

  let elevGainM = 0;
  let elevLossM = 0;
  let hasElev = false;
  let prevElev = null;
  for (const p of slice) {
    const e = num(p.elev);
    if (e === null) continue;
    hasElev = true;
    if (prevElev !== null) {
      const diff = e - prevElev;
      if (diff > 0) elevGainM += diff;
      else if (diff < 0) elevLossM += Math.abs(diff);
    }
    prevElev = e;
  }

  let avgPaceSecPerKm = null;
  if (distanceM !== null && distanceM > 10 && durationSec > 0) {
    avgPaceSecPerKm = roundN(durationSec / (distanceM / 1000), 1);
  } else if (paces.length) {
    avgPaceSecPerKm = roundN(avg(paces), 1);
  }

  return {
    index,
    label,
    startSec,
    endSec,
    startDistM,
    endDistM,
    distanceM,
    durationSec,
    avgPaceSecPerKm,
    avgHr: hrs.length ? Math.round(avg(hrs)) : null,
    maxHr: hrs.length ? Math.round(Math.max(...hrs)) : null,
    avgCadence: cads.length ? Math.round(avg(cads)) : null,
    avgPowerW: pows.length ? Math.round(avg(pows)) : null,
    elevationGainM: hasElev ? roundN(elevGainM, 1) : null,
    elevationLossM: hasElev ? roundN(elevLossM, 1) : null,
    avgStrideM: strides.length ? roundN(avg(strides), 2) : null,
    avgGctMs: gcts.length ? Math.round(avg(gcts)) : null,
    avgVoCm: vos.length ? roundN(avg(vos), 1) : null,
  };
}

/**
 * Summarize an arbitrary custom interval from samples by time [startSec, endSec]
 * or by distance [startDistM, endDistM].
 */
export function summarizeSampleRange(samples, { startSec, endSec, startDistM, endDistM } = {}) {
  if (!Array.isArray(samples) || samples.length === 0) return null;
  let filtered = samples;
  if (num(startDistM) !== null && num(endDistM) !== null) {
    const lo = Math.min(Number(startDistM), Number(endDistM));
    const hi = Math.max(Number(startDistM), Number(endDistM));
    filtered = samples.filter((p) => {
      const d = num(p.d);
      return d !== null && d >= lo && d <= hi;
    });
  } else if (num(startSec) !== null && num(endSec) !== null) {
    const lo = Math.min(Number(startSec), Number(endSec));
    const hi = Math.max(Number(startSec), Number(endSec));
    filtered = samples.filter((p) => {
      const t = num(p.t);
      return t !== null && t >= lo && t <= hi;
    });
  }
  if (!filtered.length) return null;
  return summarizeSampleSlice(filtered, { index: 1, label: 'Custom Interval' });
}

/**
 * Compute distance-based splits ('mile', 'km', '400m') or a 'custom' range from samples.
 */
export function computeSplitsFromSamples(samples, mode = 'mile', customRange = null) {
  if (!Array.isArray(samples) || samples.length < 2) return [];
  if (mode === 'custom') {
    const summary = summarizeSampleRange(samples, customRange || {});
    return summary ? [summary] : [];
  }

  const bucketMeters =
    mode === 'mile' ? METERS_PER_MILE : mode === 'km' ? 1000 : mode === '400m' ? 400 : METERS_PER_MILE;
  const unitLabel = mode === 'mile' ? 'Mile' : mode === 'km' ? 'km' : '400m';

  const withDist = samples.filter((p) => num(p.d) !== null);
  if (withDist.length < 2) return [];

  const totalDist = num(withDist[withDist.length - 1].d) ?? 0;
  if (totalDist <= 0) return [];

  const splits = [];
  let bucketIdx = 1;
  let bucketStart = 0;

  while (bucketStart < totalDist - 1) {
    const bucketEnd = Math.min(totalDist, bucketIdx * bucketMeters);
    const slice = withDist.filter((p) => {
      const d = Number(p.d);
      return d >= bucketStart && d <= bucketEnd;
    });
    if (slice.length >= 2) {
      const isPartial = bucketEnd - bucketStart < bucketMeters * 0.92;
      const lbl = isPartial
        ? `${unitLabel} ${bucketIdx} (partial)`
        : mode === '400m'
          ? `Rep ${bucketIdx} (400m)`
          : `${unitLabel} ${bucketIdx}`;
      const summary = summarizeSampleSlice(slice, { index: bucketIdx, label: lbl });
      if (summary) splits.push(summary);
    }
    bucketStart = bucketEnd;
    bucketIdx += 1;
    if (bucketIdx > 200) break;
  }

  return splits;
}

/**
 * Normalize Garmin laps into the same split display shape used by computeSplitsFromSamples.
 */
export function normalizeGarminLapsForDisplay(laps = []) {
  if (!Array.isArray(laps) || laps.length === 0) return [];
  let runningSec = 0;
  let runningDist = 0;
  return laps.map((lap, idx) => {
    const durationSec = num(lap.duration_sec) ?? 0;
    const distanceM = num(lap.distance_m);
    const startSec = num(lap.start_sec) ?? runningSec;
    const endSec = roundN(startSec + durationSec, 1);
    const startDistM = runningDist;
    const endDistM = distanceM !== null ? roundN(runningDist + distanceM, 1) : runningDist;
    runningSec = endSec;
    runningDist = endDistM;
    return {
      index: lap.index ?? idx + 1,
      label: `Lap ${lap.index ?? idx + 1}`,
      startSec,
      endSec,
      startDistM,
      endDistM,
      distanceM,
      durationSec: roundN(durationSec, 1),
      avgPaceSecPerKm:
        num(lap.avg_pace_sec_per_km) ??
        (distanceM && durationSec && distanceM > 0 && durationSec > 0
          ? roundN(durationSec / (distanceM / 1000), 1)
          : null),
      avgHr: num(lap.avg_hr) !== null ? Math.round(Number(lap.avg_hr)) : null,
      maxHr: num(lap.max_hr) !== null ? Math.round(Number(lap.max_hr)) : null,
      avgCadence: num(lap.avg_cadence) !== null ? Math.round(Number(lap.avg_cadence)) : null,
      avgPowerW: num(lap.avg_power_w) !== null ? Math.round(Number(lap.avg_power_w)) : null,
      elevationGainM: num(lap.elevation_gain_m),
      elevationLossM: num(lap.elevation_loss_m),
      avgStrideM: num(lap.avg_stride_length_m),
      avgGctMs: num(lap.avg_ground_contact_ms),
      avgVoCm: num(lap.avg_vertical_oscillation_cm),
    };
  });
}

// ---------- Formatters ----------

export function formatPacePerMile(secPerKm) {
  const s = num(secPerKm);
  if (!s || s <= 0) return '—';
  const secPerMile = s * (METERS_PER_MILE / 1000);
  const m = Math.floor(secPerMile / 60);
  const rem = Math.round(secPerMile - m * 60);
  if (rem === 60) return `${m + 1}:00 /mi`;
  return `${m}:${String(rem).padStart(2, '0')} /mi`;
}

export function formatPacePerKm(secPerKm) {
  const s = num(secPerKm);
  if (!s || s <= 0) return '—';
  const m = Math.floor(s / 60);
  const rem = Math.round(s - m * 60);
  if (rem === 60) return `${m + 1}:00 /km`;
  return `${m}:${String(rem).padStart(2, '0')} /km`;
}

export function formatDuration(seconds) {
  const s = num(seconds);
  if (s === null || s < 0) return '—';
  const total = Math.round(s);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  return `${m}:${String(sec).padStart(2, '0')}`;
}

export function formatDistanceMiles(meters) {
  const m = num(meters);
  if (m === null || m < 0) return '—';
  return `${(m / METERS_PER_MILE).toFixed(2)} mi`;
}

export function formatElevationFeet(meters) {
  const m = num(meters);
  if (m === null) return '—';
  return `${Math.round(m * FEET_PER_METER).toLocaleString()} ft`;
}

export function formatCadence(spm) {
  const c = num(spm);
  if (c === null) return '—';
  return `${Math.round(c)} spm`;
}

export function formatStrideLength(meters) {
  const s = num(meters);
  if (s === null) return '—';
  return `${s.toFixed(2)} m`;
}

export function formatGct(ms) {
  const g = num(ms);
  if (g === null) return '—';
  return `${Math.round(g)} ms`;
}

export function formatVerticalOscillation(cm) {
  const v = num(cm);
  if (v === null) return '—';
  return `${v.toFixed(1)} cm`;
}

export function formatVerticalRatio(pct) {
  const v = num(pct);
  if (v === null) return '—';
  return `${v.toFixed(1)}%`;
}

export function formatPower(watts) {
  const w = num(watts);
  if (w === null) return '—';
  return `${Math.round(w)} W`;
}

export function formatTempF(tempF) {
  const t = num(tempF);
  if (t === null) return '—';
  return `${Math.round(t)}°F`;
}

export function formatWindMph(mph) {
  const w = num(mph);
  if (w === null) return '—';
  return `${w.toFixed(1)} mph`;
}

export function formatSleepDuration(seconds) {
  const s = num(seconds);
  if (!s || s <= 0) return '—';
  const mins = Math.round(s / 60);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

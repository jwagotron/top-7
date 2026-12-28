/**
 * "Top 7 Readiness" (0-100) from a DailyMetric row. Mirrors
 * computeReadinessSummary in base44/shared/wearables/weather.js so the home
 * dashboard matches the Workout Detail page. Pure; unit tested.
 */
export function computeReadinessSummary(metric) {
  if (!metric || typeof metric !== 'object') return null;
  const parts = [];
  const inputsUsed = [];
  const finite = (v) => v != null && v !== '' && Number.isFinite(Number(v));

  if (finite(metric.sleep_score)) {
    parts.push({ val: Math.max(0, Math.min(100, Number(metric.sleep_score))), weight: 0.35 });
    inputsUsed.push('sleep_score');
  } else {
    const sleepSec = finite(metric.sleep_seconds)
      ? Number(metric.sleep_seconds)
      : (finite(metric.sleep_duration_min) ? Number(metric.sleep_duration_min) * 60 : null);
    if (sleepSec != null && sleepSec > 0) {
      const sleepNorm = Math.max(20, Math.min(100, Math.round(((sleepSec / 60) / 480) * 95)));
      parts.push({ val: sleepNorm, weight: 0.35 });
      inputsUsed.push('sleep_duration');
    }
  }
  if (finite(metric.body_battery)) {
    parts.push({ val: Math.max(0, Math.min(100, Number(metric.body_battery))), weight: 0.25 });
    inputsUsed.push('body_battery');
  }
  if (finite(metric.stress_score)) {
    parts.push({ val: Math.max(0, Math.min(100, 100 - Number(metric.stress_score))), weight: 0.20 });
    inputsUsed.push('stress_score');
  }
  if (finite(metric.hrv_ms) && Number(metric.hrv_ms) > 0) {
    parts.push({ val: Math.max(20, Math.min(100, Math.round((Number(metric.hrv_ms) / 80) * 85))), weight: 0.15 });
    inputsUsed.push('hrv_ms');
  }
  if (finite(metric.resting_hr) && Number(metric.resting_hr) > 0) {
    parts.push({ val: Math.max(20, Math.min(100, Math.round(130 - Number(metric.resting_hr)))), weight: 0.05 });
    inputsUsed.push('resting_hr');
  }
  if (!parts.length) return null;
  const totalWeight = parts.reduce((a, p) => a + p.weight, 0);
  const weighted = parts.reduce((a, p) => a + p.val * p.weight, 0) / totalWeight;
  return { score: Math.round(weighted), label: 'Top 7 Readiness', inputs_used: inputsUsed };
}

export function readinessBand(score) {
  if (score == null) return null;
  if (score >= 80) return { label: 'Ready to push', tone: 'good' };
  if (score >= 60) return { label: 'Good to train', tone: 'ok' };
  if (score >= 40) return { label: 'Take it easy', tone: 'warn' };
  return { label: 'Prioritize recovery', tone: 'low' };
}

export function formatSleep(seconds) {
  const s = Number(seconds);
  if (!Number.isFinite(s) || s <= 0) return null;
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  return m === 60 ? `${h + 1}h 0m` : `${h}h ${m}m`;
}

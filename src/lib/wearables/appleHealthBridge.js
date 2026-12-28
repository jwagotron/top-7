/**
 * Native iOS Capacitor bridge for Apple Health / HealthKit sync.
 *
 * Calls the native Swift plugin `Top7HealthKit` when running inside the Top 7
 * Capacitor iOS app, then sends non-GPS normalized payloads to `ingestAppleHealth`.
 * On web and Android this module safely reports unavailable without throwing.
 */
import { ingestAppleHealth, disconnectAppleHealth } from './api.js';

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_WORKOUTS_PER_BATCH = 50;
const MAX_DAILY_METRICS_PER_BATCH = 60;

function getPlugin() {
  if (typeof window === 'undefined') return null;
  const cap = window.Capacitor;
  if (!cap?.isNativePlatform?.() || cap?.getPlatform?.() !== 'ios') return null;
  return cap?.Plugins?.Top7HealthKit || null;
}

/** True only inside the native Top 7 iOS app with the Top7HealthKit plugin registered. */
export function isNativeIosAppleHealthAvailable() {
  return Boolean(getPlugin());
}

/**
 * Request read-only HealthKit authorization (workouts, HR, running dynamics, sleep,
 * HRV, resting HR — never HKWorkoutRoute or location) and sync recent data to Top 7.
 */
export async function connectAndSyncAppleHealth({ sinceIso = null, maxWorkouts = 30 } = {}) {
  const plugin = getPlugin();
  if (!plugin) {
    throw new Error('Apple Watch sync is only available inside the Top 7 iPhone app.');
  }

  const avail = await plugin.isAvailable();
  if (!avail?.available) {
    throw new Error(avail?.reason || 'Apple Health is not available on this device.');
  }

  const auth = await plugin.requestAuthorization();
  if (auth && auth.authorized === false) {
    throw new Error(auth.reason || 'Apple Health permission was not granted.');
  }

  const effectiveSince = sinceIso || new Date(Date.now() - THIRTY_DAYS_MS).toISOString();
  const data = await plugin.syncHealthData({
    sinceIso: effectiveSince,
    maxWorkouts,
  });

  const workouts = Array.isArray(data?.workouts) ? data.workouts : [];
  const dailyMetrics = Array.isArray(data?.dailyMetrics) ? data.dailyMetrics : [];
  const anchor = data?.anchor || new Date().toISOString();
  const deviceModel = data?.deviceModel || 'Apple Watch';

  // Send in bounded batches matching backend limits (50 workouts / 60 dailyMetrics)
  const totalStats = {
    workoutsCreated: 0,
    workoutsUpdated: 0,
    detailsStored: 0,
    metricsCreated: 0,
    metricsUpdated: 0,
    skippedInvalid: 0,
    weatherEnriched: 0,
  };
  let syncedAt = new Date().toISOString();

  const workoutChunks = [];
  for (let i = 0; i < workouts.length; i += MAX_WORKOUTS_PER_BATCH) {
    workoutChunks.push(workouts.slice(i, i + MAX_WORKOUTS_PER_BATCH));
  }
  const metricChunks = [];
  for (let i = 0; i < dailyMetrics.length; i += MAX_DAILY_METRICS_PER_BATCH) {
    metricChunks.push(dailyMetrics.slice(i, i + MAX_DAILY_METRICS_PER_BATCH));
  }
  const rounds = Math.max(1, workoutChunks.length, metricChunks.length);

  for (let r = 0; r < rounds; r += 1) {
    const res = await ingestAppleHealth({
      workouts: workoutChunks[r] || [],
      dailyMetrics: metricChunks[r] || [],
      anchor: r === rounds - 1 ? anchor : undefined,
      deviceModel,
    });
    if (res?.syncedAt) syncedAt = res.syncedAt;
    if (res?.stats) {
      for (const k of Object.keys(totalStats)) {
        totalStats[k] += Number(res.stats[k] || 0);
      }
    }
  }

  return { ok: true, syncedAt, stats: totalStats, deviceModel };
}

export async function disconnectNativeAppleHealth() {
  return disconnectAppleHealth();
}

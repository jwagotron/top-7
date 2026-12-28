import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeAppleHealthWorkout,
  normalizeAppleHealthActivityDetail,
  normalizeAppleHealthDailyMetric,
  stripAppleHealthGps,
} from '../../lib/wearables/appleHealth.js';
import {
  computeReadinessSummary,
  computeTop7Readiness,
} from '../../lib/wearables/weather.js';
import {
  filterActivityForCoach,
  filterActivityDetailForCoach,
  filterDailyMetricForCoach,
} from '../../lib/wearables/sharing.js';

test('normalizeAppleHealthWorkout normalizes running dynamics and strips all GPS', () => {
  const raw = {
    uuid: 'HK-RUN-001',
    workoutType: 'HKWorkoutActivityTypeRunning',
    title: 'Morning Tempo Run',
    startDate: '2026-12-27T12:00:00Z',
    utcOffsetSec: -18000,
    durationSec: 2400,
    distanceMeters: 8000,
    avgHr: 158.4,
    maxHr: 176.2,
    activeCalories: 540,
    elevationGainMeters: 62.4,
    avgCadence: 176,
    avgStrideLengthM: 1.18,
    avgGroundContactMs: 228,
    avgVerticalOscillationCm: 8.6,
    avgPowerW: 305,
    maxPowerW: 390,
    lapCount: 5,
    deviceModel: 'Apple Watch Ultra 2',
    locationLabel: 'Spartanburg',
    // Forbidden GPS fields that must be stripped
    latitude: 34.9496,
    longitude: -81.932,
    workout_route: [{ lat: 34.95, lon: -81.93 }],
    startLat: 34.95,
    gps_coords: [[34.95, -81.93]],
  };

  const out = normalizeAppleHealthWorkout(raw, 'Athlete@Example.com');
  assert.equal(out.user_email, 'athlete@example.com');
  assert.equal(out.provider, 'apple_health');
  assert.equal(out.source, 'apple_health');
  assert.equal(out.external_id, 'HK-RUN-001');
  assert.equal(out.sport, 'run');
  assert.equal(out.elapsed_sec, 2400);
  assert.equal(out.distance_m, 8000);
  assert.equal(out.avg_pace_sec_per_km, 300);
  assert.equal(out.avg_hr, 158);
  assert.equal(out.max_hr, 176);
  assert.equal(out.avg_cadence, 176);
  assert.equal(out.avg_stride_length_m, 1.18);
  assert.equal(out.avg_ground_contact_ms, 228);
  assert.equal(out.avg_vertical_oscillation_cm, 8.6);
  assert.equal(out.avg_vertical_ratio, 7.3);
  assert.equal(out.avg_power_w, 305);
  assert.equal(out.max_power_w, 390);
  assert.equal(out.lap_count, 5);
  assert.equal(out.location_label, 'Spartanburg');
  assert.equal('latitude' in out, false);
  assert.equal('longitude' in out, false);
  assert.equal('workout_route' in out, false);
  assert.equal('startLat' in out, false);
  assert.equal('gps_coords' in out, false);

  // Coordinate-like locationLabel must be rejected
  const withCoordLabel = normalizeAppleHealthWorkout(
    { ...raw, locationLabel: '34.9496, -81.9320' },
    'athlete@example.com',
  );
  assert.equal('location_label' in withCoordLabel, false);
});

test('normalizeAppleHealthActivityDetail scrubs GPS and caps samples at 400 preserving endpoints', () => {
  const bigSamples = Array.from({ length: 1200 }, (_, i) => ({
    t: i * 2,
    d: i * 6.5,
    hr: 140 + (i % 30),
    pace: 300 - (i % 20),
    cadence: 174,
    elev: 210 + i * 0.05,
    power: 295,
    stride: 1.16,
    gct: 230,
    vo: 8.5,
    lat: 34.95 + i * 0.0001,
    lon: -81.93,
    route: 'secret',
  }));

  const detail = normalizeAppleHealthActivityDetail({
    external_id: 'HK-RUN-001',
    laps: [
      { index: 1, startSec: 0, durationSec: 480, distanceMeters: 1609.3, avgHr: 152, latitude: 34.95 },
    ],
    samples: bigSamples,
    polyline: 'encoded_gps_polyline',
  }, 'athlete@example.com');

  assert.equal(detail.provider, 'apple_health');
  assert.equal(detail.laps.length, 1);
  assert.equal(detail.laps[0].avg_pace_sec_per_km, 298.3);
  assert.equal('latitude' in detail.laps[0], false);
  assert.equal('polyline' in detail, false);

  assert.equal(detail.samples.length, 400);
  assert.equal(detail.samples[0].t, 0);
  assert.equal(detail.samples[399].t, 1199 * 2);
  assert.equal(detail.samples[0].stride_m, 1.16);
  assert.equal(detail.samples[0].gct_ms, 230);
  assert.equal(detail.samples[0].vo_cm, 8.5);
  assert.equal('lat' in detail.samples[0], false);
  assert.equal('lon' in detail.samples[0], false);
  assert.equal('route' in detail.samples[0], false);
});

test('normalizeAppleHealthDailyMetric converts sleep_duration_min and scrubs GPS', () => {
  const m = normalizeAppleHealthDailyMetric({
    date: '2026-12-27',
    sleep_duration_min: 450,
    resting_hr: 48,
    hrv_ms: 72.4,
    steps: 11240,
    latitude: 34.95,
  }, 'athlete@example.com');

  assert.equal(m.provider, 'apple_health');
  assert.equal(m.date, '2026-12-27');
  assert.equal(m.sleep_seconds, 27000);
  assert.ok(m.sleep_score >= 80 && m.sleep_score <= 95);
  assert.equal(m.resting_hr, 48);
  assert.equal(m.hrv_ms, 72.4);
  assert.equal(m.steps, 11240);
  assert.equal('latitude' in m, false);
});

test('computeTop7Readiness works cleanly for Apple Watch without Garmin stress or Body Battery', () => {
  const r1 = computeTop7Readiness({
    provider: 'apple_health',
    sleep_seconds: 27000, // 7.5h, no sleep_score
    hrv_ms: 72,
    resting_hr: 48,
  });
  assert.ok(r1);
  assert.equal(r1.label, 'Top 7 Readiness');
  assert.ok(r1.score >= 70 && r1.score <= 95, `expected 70-95, got ${r1.score}`);
  assert.deepEqual(r1.inputs_used, ['sleep_duration', 'hrv_ms', 'resting_hr']);

  // Also works when sleep_score is present (from normalizeAppleHealthDailyMetric)
  const metric = normalizeAppleHealthDailyMetric({
    date: '2026-12-27',
    sleep_duration_min: 480,
    hrv_ms: 80,
    resting_hr: 46,
  }, 'athlete@example.com');
  const r2 = computeReadinessSummary(metric);
  assert.ok(r2);
  assert.ok(r2.score >= 80 && r2.score <= 100);
  assert.deepEqual(r2.inputs_used, ['sleep_score', 'hrv_ms', 'resting_hr']);
});

test('coach consent filtering respects categories for apple_health records', () => {
  const act = normalizeAppleHealthWorkout({
    uuid: 'HK-COACH-1',
    workoutType: 'running',
    startDate: '2026-12-27T12:00:00Z',
    durationSec: 1800,
    distanceMeters: 6000,
    avgHr: 155,
    maxHr: 172,
  }, 'athlete@example.com');

  // Workouts shared, HR not shared
  const coachAct = filterActivityForCoach(act, { workouts: true, heart_rate: false });
  assert.ok(coachAct);
  assert.equal(coachAct.provider, 'apple_health');
  assert.equal('avg_hr' in coachAct, false);
  assert.equal('max_hr' in coachAct, false);

  // Neither workouts nor HR shared -> null
  assert.equal(filterActivityForCoach(act, { workouts: false, heart_rate: false }), null);

  // Only HR shared -> distance/duration stripped, HR kept
  const hrOnly = filterActivityForCoach(act, { workouts: false, heart_rate: true });
  assert.ok(hrOnly);
  assert.equal(hrOnly.avg_hr, 155);
  assert.equal('distance_m' in hrOnly, false);

  // Detail HR stripped when heart_rate not shared
  const detail = normalizeAppleHealthActivityDetail({
    external_id: 'HK-COACH-1',
    laps: [{ index: 1, durationSec: 480, distanceMeters: 1600, avgHr: 155 }],
    samples: [{ t: 0, d: 0, hr: 145, pace: 300, power: 300 }],
  }, 'athlete@example.com');
  const coachDetail = filterActivityDetailForCoach(detail, { workouts: true, heart_rate: false });
  assert.ok(coachDetail);
  assert.equal('avg_hr' in coachDetail.laps[0], false);
  assert.equal('hr' in coachDetail.samples[0], false);
  assert.equal(coachDetail.samples[0].power, 300);

  // DailyMetric filtered by sleep / hrv / heart_rate
  const dm = normalizeAppleHealthDailyMetric({
    date: '2026-12-27',
    sleep_duration_min: 460,
    hrv_ms: 68,
    resting_hr: 50,
  }, 'athlete@example.com');
  const coachDm = filterDailyMetricForCoach(dm, { sleep: true, hrv: false, heart_rate: false });
  assert.ok(coachDm);
  assert.equal(coachDm.sleep_seconds, 27600);
  assert.equal('hrv_ms' in coachDm, false);
  assert.equal('resting_hr' in coachDm, false);

  // stripAppleHealthGps helper sanity check
  const stripped = stripAppleHealthGps({ a: 1, nested: { lat: 1, lon: 2, keep: 'ok' } });
  assert.deepEqual(stripped, { a: 1, nested: { keep: 'ok' } });
});

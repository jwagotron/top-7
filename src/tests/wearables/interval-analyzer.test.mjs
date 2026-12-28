import test from 'node:test';
import assert from 'node:assert/strict';
import {
  METERS_PER_MILE,
  splitByDistance,
  splitByTime,
  watchLapsToSplits,
  buildIntervalSplits,
  computeSplitsTotal,
  customDistanceToMeters,
  customTimeToSeconds,
  formatPaceClock,
} from '../../lib/activitySplits.js';

// Synthetic steady run: 6.01 mi at ~7:34/mi, 1 sample every 5 s, ~2732 s.
function makeRun({ miles = 6.01, paceSecPerMi = 454, step = 5, power = true, hr = true } = {}) {
  const totalM = miles * METERS_PER_MILE;
  const speed = METERS_PER_MILE / paceSecPerMi; // m/s
  const totalSec = totalM / speed;
  const out = [];
  for (let t = 0; t <= totalSec + step; t += step) {
    const tt = Math.min(t, totalSec);
    const d = tt * speed;
    const elev = 100 + 20 * Math.sin(d / 800); // rolling hills
    const s = { t: Math.round(tt), d: Math.round(d * 10) / 10, cadence: 170 + Math.round(5 * Math.sin(t / 60)), elev: Math.round(elev * 10) / 10, pace: 1000 / speed };
    if (hr) s.hr = 140 + Math.round(10 * Math.sin(t / 300));
    if (power) s.power = 480 + Math.round(20 * Math.cos(t / 200));
    out.push(s);
    if (tt >= totalSec) break;
  }
  return out;
}

test('1 mi splits: 6 full miles plus a 0.01 mi partial final lap', () => {
  const splits = splitByDistance(makeRun(), METERS_PER_MILE);
  assert.equal(splits.length, 7);
  for (let i = 0; i < 6; i += 1) {
    assert.ok(Math.abs(splits[i].distance_m - METERS_PER_MILE) < 1, `lap ${i + 1} distance`);
    assert.ok(Math.abs(splits[i].duration_sec - 454) < 2, `lap ${i + 1} duration ${splits[i].duration_sec}`);
    assert.equal(splits[i].partial, false);
  }
  const last = splits[6];
  assert.equal(last.partial, true);
  assert.ok(Math.abs(last.distance_m - 0.01 * METERS_PER_MILE) < 1.5, `partial ${last.distance_m}`);
  assert.ok(last.duration_sec > 3 && last.duration_sec < 6, `partial duration ${last.duration_sec}`);
  // boundaries chain
  for (let i = 1; i < splits.length; i += 1) {
    assert.ok(Math.abs(splits[i].startDistM - splits[i - 1].endDistM) < 0.2);
    assert.ok(Math.abs(splits[i].startSec - splits[i - 1].endSec) < 0.1);
  }
});

test('1 km, 800m, 400m and 0.5 mi splits have the right counts and sizes', () => {
  const run = makeRun();
  const totalM = 6.01 * METERS_PER_MILE;
  for (const step of [1000, 800, 400, METERS_PER_MILE / 2]) {
    const splits = splitByDistance(run, step);
    assert.equal(splits.length, Math.ceil(totalM / step - 1e-9), `count for ${step}`);
    const sum = splits.reduce((a, s) => a + s.distance_m, 0);
    assert.ok(Math.abs(sum - totalM) < 2, `sum ${sum} vs ${totalM}`);
    splits.slice(0, -1).forEach((s) => assert.ok(Math.abs(s.distance_m - step) < 1));
  }
  assert.equal(buildIntervalSplits({ samples: run, mode: '400m' }).length, Math.ceil(totalM / 400 - 1e-9));
  assert.equal(buildIntervalSplits({ samples: run, mode: '800m' }).length, Math.ceil(totalM / 800 - 1e-9));
  assert.equal(buildIntervalSplits({ samples: run, mode: '1km' }).length, Math.ceil(totalM / 1000 - 1e-9));
  assert.equal(buildIntervalSplits({ samples: run, mode: '0.5mi' }).length, 13);
});

test('custom distance and custom time intervals', () => {
  const run = makeRun();
  const totalM = 6.01 * METERS_PER_MILE;
  const d = customDistanceToMeters(2, 'km');
  assert.equal(d, 2000);
  assert.ok(Math.abs(customDistanceToMeters(0.25, 'mi') - METERS_PER_MILE / 4) < 1e-6);
  assert.equal(customDistanceToMeters(300, 'm'), 300);
  assert.equal(customDistanceToMeters(-1, 'm'), null);
  const cd = buildIntervalSplits({ samples: run, mode: 'custom_distance', custom: { distanceM: d } });
  assert.equal(cd.length, Math.ceil(totalM / 2000 - 1e-9));

  assert.equal(customTimeToSeconds(2, 30), 150);
  assert.equal(customTimeToSeconds(0, 0), null);
  const ct = buildIntervalSplits({ samples: run, mode: 'custom_time', custom: { seconds: 300 } });
  const totalSec = ct.reduce((a, s) => a + s.duration_sec, 0);
  ct.slice(0, -1).forEach((s) => assert.ok(Math.abs(s.duration_sec - 300) < 0.2));
  assert.ok(ct[ct.length - 1].duration_sec <= 300.2);
  assert.ok(Math.abs(ct.reduce((a, s) => a + s.distance_m, 0) - totalM) < 3);
  assert.ok(totalSec > 2700);
  const twoMin = splitByTime(run, 120);
  twoMin.slice(0, -1).forEach((s) => assert.ok(Math.abs(s.duration_sec - 120) < 0.2));
});

test('elevation gain/loss/grade, cadence, power and HR aggregation', () => {
  // Straight climb then descent: 0 -> 1000 m, elev 0 -> 50 -> 30
  const samples = [];
  for (let d = 0; d <= 1000; d += 10) {
    const elev = d <= 500 ? d / 10 : 50 - (d - 500) * 0.04;
    samples.push({ t: d / 3, d, elev, hr: 150, cadence: d < 500 ? 170 : 180, power: 400 });
  }
  const [s] = splitByDistance(samples, 1000);
  assert.ok(Math.abs(s.elevGainM - 50) < 0.2, `gain ${s.elevGainM}`);
  assert.ok(Math.abs(s.elevLossM - 20) < 0.2, `loss ${s.elevLossM}`);
  assert.ok(Math.abs(s.avgGradePct - 3) < 0.1, `grade ${s.avgGradePct}`);
  assert.equal(s.avgHr, 150);
  assert.equal(s.maxHr, 150);
  assert.equal(s.avgPower, 400);
  assert.equal(s.maxCadence, 180);
  assert.ok(s.avgCadence >= 174 && s.avgCadence <= 176, `cad ${s.avgCadence}`);
  assert.ok(Math.abs(s.avgPaceSecPerKm - 333.3) < 1);
});

test('missing streams stay null (no power / no HR)', () => {
  const splits = splitByDistance(makeRun({ power: false, hr: false }), 1000);
  assert.ok(splits.length > 0);
  splits.forEach((s) => {
    assert.equal(s.avgPower, null);
    assert.equal(s.avgHr, null);
    assert.ok(s.avgCadence > 0);
  });
});

test('Total row math: sums distance/time/elevation, duration-weighted averages, overall pace', () => {
  const splits = splitByDistance(makeRun(), METERS_PER_MILE);
  const total = computeSplitsTotal(splits);
  const totalM = 6.01 * METERS_PER_MILE;
  assert.ok(Math.abs(total.distance_m - totalM) < 2);
  const durSum = splits.reduce((a, s) => a + s.duration_sec, 0);
  assert.ok(Math.abs(total.duration_sec - durSum) < 0.5);
  const expectedPace = total.duration_sec / (total.distance_m / 1000);
  assert.ok(Math.abs(total.avgPaceSecPerKm - expectedPace) < 0.2);
  assert.equal(formatPaceClock(total.avgPaceSecPerKm, 'mi'), '7:34');
  const gain = splits.reduce((a, s) => a + s.elevGainM, 0);
  assert.ok(Math.abs(total.elevGainM - gain) < 0.5);
  const wHr = splits.reduce((a, s) => a + s.avgHr * s.duration_sec, 0) / durSum;
  assert.ok(Math.abs(total.avgHr - wHr) < 1);
  assert.equal(total.label, 'Total');
  assert.equal(computeSplitsTotal([]), null);
});

test('watch laps normalize and fill max cadence from samples', () => {
  const run = makeRun();
  const laps = [
    { index: 1, start_sec: 0, duration_sec: 480, distance_m: METERS_PER_MILE, avg_hr: 128, avg_power_w: 479, avg_cadence: 172, elevation_gain_m: 5 },
    { index: 2, start_sec: 480, duration_sec: 454, distance_m: METERS_PER_MILE, avg_hr: 136 },
  ];
  const out = buildIntervalSplits({ samples: run, laps, mode: 'watch_laps' });
  assert.equal(out.length, 2);
  assert.equal(out[0].avgHr, 128);
  assert.equal(out[0].avgPower, 479);
  assert.ok(Math.abs(out[0].distance_m - METERS_PER_MILE) < 0.1);
  assert.equal(out[1].startSec, 480);
  assert.ok(out[0].maxCadence >= 170);
  assert.ok(out[1].avgCadence > 0, 'cadence filled from samples');
  assert.equal(watchLapsToSplits([], run).length, 0);
});

test('no samples returns no computed splits', () => {
  assert.deepEqual(splitByDistance([], 1000), []);
  assert.deepEqual(splitByDistance(null, 1000), []);
  assert.deepEqual(splitByTime([{ t: 0 }], 60), []);
});

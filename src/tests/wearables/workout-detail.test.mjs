import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeSplitsFromSamples,
  summarizeSampleRange,
  normalizeGarminLapsForDisplay,
  formatPacePerMile,
  formatDuration,
  formatDistanceMiles,
  formatElevationFeet,
  formatCadence,
  formatStrideLength,
  formatGct,
  formatVerticalOscillation,
  formatVerticalRatio,
  formatPower,
  formatTempF,
  formatWindMph,
  formatSleepDuration,
} from '../../lib/workoutIntervals.js';

import {
  extractLocationLabelFromTitle,
  fetchHistoricalWeatherForPlace,
  computeReadinessSummary,
} from '../../lib/wearables/weather.js';

import {
  parseGarminPushPayload,
  normalizeGarminActivityDetail,
  normalizeGarminStressSummary,
} from '../../lib/wearables/garmin.js';

import {
  filterActivityForCoach,
  filterActivityDetailForCoach,
} from '../../lib/wearables/sharing.js';

test('extractLocationLabelFromTitle strips sport suffixes and rejects generic titles', () => {
  assert.equal(extractLocationLabelFromTitle('Spartanburg County Running'), 'Spartanburg County');
  assert.equal(extractLocationLabelFromTitle('Watauga County Hiking'), 'Watauga County');
  assert.equal(extractLocationLabelFromTitle('Boone Trail Running'), 'Boone');
  assert.equal(extractLocationLabelFromTitle('Greenville Mountain Biking'), 'Greenville');
  assert.equal(extractLocationLabelFromTitle('Treadmill Running'), null);
  assert.equal(extractLocationLabelFromTitle('Indoor Running'), null);
  assert.equal(extractLocationLabelFromTitle('Morning Run'), null);
  assert.equal(extractLocationLabelFromTitle('Stopwatch'), null);
  assert.equal(extractLocationLabelFromTitle(''), null);
});

test('fetchHistoricalWeatherForPlace discards geocoder coordinates and returns weather only', async () => {
  const mockFetch = async (url) => {
    if (String(url).includes('geocoding-api.open-meteo.com')) {
      return {
        ok: true,
        json: async () => ({
          results: [{ name: 'Spartanburg', country_code: 'US', latitude: 34.9496, longitude: -81.932 }],
        }),
      };
    }
    return {
      ok: true,
      json: async () => ({
        hourly: {
          time: ['2026-10-15T16:00', '2026-10-15T17:00'],
          temperature_2m: [68.4, 66.1],
          apparent_temperature: [67.2, 65.0],
          relative_humidity_2m: [52, 55],
          wind_speed_10m: [6.4, 5.8],
          precipitation: [0.0, 0.0],
          weather_code: [1, 2],
        },
      }),
    };
  };

  const w = await fetchHistoricalWeatherForPlace({
    locationLabel: 'Spartanburg County',
    startedAt: '2026-10-15T20:30:00Z',
    utcOffsetSec: -14400,
    fetchImpl: mockFetch,
  });

  assert.ok(w);
  assert.equal(w.temp_f, 68.4);
  assert.equal(w.feels_like_f, 67.2);
  assert.equal(w.humidity_pct, 52);
  assert.equal(w.wind_mph, 6.4);
  assert.equal(w.condition, 'Mostly Clear');
  assert.equal(w.source, 'open-meteo');
  const json = JSON.stringify(w);
  assert.doesNotMatch(json, /lat|lon|coord|34.9496|-81.932/i);
});

test('computeReadinessSummary produces labeled Top 7 Readiness score from native metrics', () => {
  const res = computeReadinessSummary({
    sleep_score: 84,
    body_battery: 78,
    stress_score: 22,
    hrv_ms: 68,
    resting_hr: 48,
  });
  assert.ok(res);
  assert.equal(res.label, 'Top 7 Readiness');
  assert.ok(res.score >= 70 && res.score <= 95);
  assert.equal(res.inputs_used.length, 5);
  assert.equal(computeReadinessSummary({}), null);
});

test('parseGarminPushPayload extracts activityDetails, stressDetails, and unhandledKeys', () => {
  const parsed = parseGarminPushPayload({
    activities: [{ summaryId: 'a1' }],
    activityDetails: [{ summaryId: 'a1', samples: [] }],
    stressDetails: [{ summaryId: 's1', calendarDate: '2026-12-27' }],
    pulseOx: [{ summaryId: 'p1' }],
  });
  assert.equal(parsed.activities.length, 1);
  assert.equal(parsed.activityDetails.length, 1);
  assert.equal(parsed.stressDetails.length, 1);
  assert.deepEqual(parsed.unhandledKeys, ['pulseOx']);
});

test('normalizeGarminActivityDetail strips all GPS coordinates and downsamples samples to <= 400', () => {
  const rawSamples = [];
  for (let i = 0; i < 900; i += 1) {
    rawSamples.push({
      startTimeInSeconds: 1700000000 + i,
      totalDistanceInMeters: i * 4,
      heartRate: 145 + (i % 10),
      speedMetersPerSecond: 3.6,
      stepsPerMinute: 172,
      elevationInMeters: 210 + (i % 5),
      powerInWatts: 310,
      strideLength: 128,
      groundContactTime: 245,
      verticalOscillation: 8.9,
      latitudeInDegree: 34.95,
      longitudeInDegree: -81.93,
      positionLat: 123456,
      gpsAccuracy: 3,
    });
  }
  const detail = normalizeGarminActivityDetail(
    {
      summaryId: 'act-999',
      summary: { startTimeInSeconds: 1700000000, startLatitudeInDegree: 34.95, startLongitudeInDegree: -81.93 },
      laps: [
        {
          startTimeInSeconds: 1700000000,
          totalTimerTimeInSeconds: 420,
          totalDistanceInMeters: 1609.34,
          averageHeartRateInBeatsPerMinute: 148,
          maxHeartRateInBeatsPerMinute: 162,
          latitudeInDegree: 34.95,
          longitudeInDegree: -81.93,
        },
      ],
      samples: rawSamples,
    },
    'dan@seqengineering.com',
  );

  assert.equal(detail.external_id, 'act-999');
  assert.equal(detail.laps.length, 1);
  assert.equal(detail.samples.length, 400);
  assert.equal(detail.samples[0].stride_m, 1.28);
  const serialized = JSON.stringify(detail);
  assert.doesNotMatch(serialized, /latitude|longitude|positionLat|gps|34.95|-81.93/i);
});

test('normalizeGarminStressSummary computes average stress and latest body battery with zero GPS', () => {
  const m = normalizeGarminStressSummary(
    {
      summaryId: 'st-1',
      calendarDate: '2026-12-27',
      timeOffsetStressLevelValues: { '0': 20, '180': 30, '360': -1 },
      timeOffsetBodyBatteryValues: { '0': 70, '180': 55 },
      latitude: 36.2,
    },
    'dan@seqengineering.com',
  );
  assert.equal(m.date, '2026-12-27');
  assert.equal(m.stress_score, 25);
  assert.equal(m.body_battery, 55);
  assert.equal('latitude' in m, false);
});

test('workoutIntervals computes 1 Mile, 1 km, 400m, Garmin Laps, and Custom Interval splits', () => {
  const samples = [];
  // 2 miles (3220m) at ~4 m/s (~6:42/mi)
  for (let t = 0; t <= 805; t += 5) {
    samples.push({
      t,
      d: t * 4,
      hr: 145 + Math.floor(t / 100),
      pace: 250,
      cadence: 174,
      elev: 200 + Math.sin(t / 60) * 10,
      power: 320,
      stride_m: 1.38,
      gct_ms: 240,
      vo_cm: 8.8,
    });
  }

  const mileSplits = computeSplitsFromSamples(samples, 'mile');
  assert.equal(mileSplits.length, 2);
  assert.ok(mileSplits[0].distanceM >= 1580 && mileSplits[0].distanceM <= 1620);
  assert.ok(mileSplits[0].avgHr >= 145);

  const kmSplits = computeSplitsFromSamples(samples, 'km');
  assert.equal(kmSplits.length, 4);

  const rep400 = computeSplitsFromSamples(samples, '400m');
  assert.equal(rep400.length, 9);

  const custom = summarizeSampleRange(samples, { startDistM: 400, endDistM: 1200 });
  assert.ok(custom);
  assert.equal(custom.distanceM, 800);
  assert.equal(custom.durationSec, 200);

  const laps = normalizeGarminLapsForDisplay([{ index: 1, start_sec: 0, duration_sec: 400, distance_m: 1600, avg_hr: 150 }]);
  assert.equal(laps[0].label, 'Lap 1');
  assert.equal(laps[0].avgPaceSecPerKm, 250);

  assert.equal(formatPacePerMile(250), '6:42 /mi');
  assert.equal(formatDuration(3665), '1:01:05');
  assert.equal(formatDistanceMiles(1609.344), '1.00 mi');
  assert.equal(formatElevationFeet(100), '328 ft');
  assert.equal(formatCadence(174), '174 spm');
  assert.equal(formatStrideLength(1.35), '1.35 m');
  assert.equal(formatGct(278), '278 ms');
  assert.equal(formatVerticalOscillation(10.1), '10.1 cm');
  assert.equal(formatVerticalRatio(7.5), '7.5%');
  assert.equal(formatPower(503), '503 W');
  assert.equal(formatTempF(54.4), '54°F');
  assert.equal(formatWindMph(6.24), '6.2 mph');
  assert.equal(formatSleepDuration(27720), '7h 42m');
});

test('filterActivityForCoach and filterActivityDetailForCoach enforce ConsentLedger categories', () => {
  const act = {
    id: 'a1',
    user_email: 'athlete@example.com',
    sport: 'run',
    started_at: '2026-12-26T16:24:42Z',
    distance_m: 9670,
    avg_hr: 142,
    max_hr: 169,
    avg_power_w: 503,
    location_label: 'Spartanburg County',
    weather: { temp_f: 52, condition: 'Clear' },
    latitude: 34.9,
  };
  const detail = {
    id: 'd1',
    activity_id: 'a1',
    laps: [{ index: 1, duration_sec: 400, distance_m: 1600, avg_hr: 145, max_hr: 160, latitude: 34.9 }],
    samples: [{ t: 0, d: 0, hr: 140, pace: 260, cadence: 170, latitude: 34.9 }],
  };

  // Workouts only (no HR)
  const wOnly = filterActivityForCoach(act, { workouts: true, heart_rate: false });
  assert.equal(wOnly.avg_power_w, 503);
  assert.equal(wOnly.location_label, 'Spartanburg County');
  assert.equal(wOnly.avg_hr, undefined);
  assert.equal(wOnly.latitude, undefined);

  const dOnly = filterActivityDetailForCoach(detail, { workouts: true, heart_rate: false });
  assert.equal(dOnly.laps[0].avg_hr, undefined);
  assert.equal(dOnly.laps[0].latitude, undefined);
  assert.equal(dOnly.samples[0].hr, undefined);
  assert.equal(dOnly.samples[0].cadence, 170);

  // Nothing shared
  assert.equal(filterActivityForCoach(act, { workouts: false, heart_rate: false }), null);
  assert.equal(filterActivityDetailForCoach(detail, { workouts: false, heart_rate: false }), null);
});

// Unit tests for the wearables foundation libraries. Synthetic data only.
// Run: node --test src/tests/wearables/
import test from 'node:test';
import assert from 'node:assert/strict';

import { classifyAge, parseDob, ageOn } from '../../lib/wearables/age.js';
import {
  buildGuardianRequest, applyConfirmation, revokeRecord, consentState, canConnectWearable,
  hashToken, validateGuardianRequest, effectiveStatus, generateToken, declineRecord,
} from '../../lib/wearables/consent.js';
import {
  DEFAULT_SHARING, normalizeSharing, filterActivityForCoach, filterDailyMetricForCoach,
  describeSharing, revokeAllSharing, connectionFieldsToSharing, sharingToConnectionFields,
} from '../../lib/wearables/sharing.js';
import {
  normalizeGarminActivity, normalizeGoogleHealthExercise, normalizeNativeWorkout, normalizeFitImport,
  isSameSession, dedupeActivities, matchActivityToPlan, paceSecPerKm, formatPace, parseDurationString, localDate,
} from '../../lib/wearables/normalize.js';
import { buildGuardianEmail } from '../../lib/wearables/guardianEmail.js';
import { isTestAccount } from '../../lib/wearables/config.js';

const TODAY = new Date(2026, 11, 6); // Dec 6 2026, local
const ATHLETE = 'runner+t7test@example.com';

// ---------- age ----------
test('parseDob rejects bad dates', () => {
  assert.equal(parseDob('2010-02-30'), null);
  assert.equal(parseDob('12/01/2010'), null);
  assert.deepEqual(parseDob('2012-02-29'), { y: 2012, m: 2, d: 29 });
});

test('classifyAge boundaries at 13 and 18', () => {
  assert.equal(classifyAge('2013-12-07', TODAY).status, 'blocked_under_13'); // turns 13 tomorrow
  assert.equal(classifyAge('2013-12-06', TODAY).status, 'minor_needs_guardian'); // 13 today
  assert.equal(classifyAge('2008-12-07', TODAY).status, 'minor_needs_guardian'); // 17
  assert.equal(classifyAge('2008-12-06', TODAY).status, 'adult'); // 18 today
  assert.equal(classifyAge('2030-01-01', TODAY).status, 'future');
  assert.equal(classifyAge('', TODAY).status, 'invalid');
  assert.equal(ageOn({ y: 2010, m: 6, d: 1 }, TODAY), 16);
});

// ---------- consent ----------
test('guardian request validation', () => {
  assert.equal(validateGuardianRequest({ athleteEmail: ATHLETE, guardianEmail: ATHLETE, guardianName: 'Pat' }).ok, false);
  assert.equal(validateGuardianRequest({ athleteEmail: ATHLETE, guardianEmail: 'bad', guardianName: 'Pat' }).ok, false);
  assert.equal(validateGuardianRequest({ athleteEmail: ATHLETE, guardianEmail: 'pat@example.com', guardianName: '' }).ok, false);
  assert.equal(validateGuardianRequest({ athleteEmail: ATHLETE, guardianEmail: 'pat@example.com', guardianName: 'Pat Doe' }).ok, true);
});

test('token is random and only its hash is stored', async () => {
  const a = generateToken();
  const b = generateToken();
  assert.notEqual(a, b);
  assert.ok(a.length >= 43);
  const { record, token } = await buildGuardianRequest({ athleteEmail: ATHLETE, guardianEmail: 'Pat@Example.com', guardianName: 'Pat Doe', sharing: DEFAULT_SHARING, now: TODAY });
  assert.equal(record.status, 'pending');
  assert.equal(record.guardian_email, 'pat@example.com');
  assert.equal(record.token_hash, await hashToken(token));
  assert.ok(!JSON.stringify(record).includes(token));
});

test('confirm, single use, revoke', async () => {
  const { record, token } = await buildGuardianRequest({ athleteEmail: ATHLETE, guardianEmail: 'pat@example.com', guardianName: 'Pat Doe', now: TODAY });
  const wrong = await applyConfirmation(record, 'not-the-token', { now: TODAY, guardianTypedName: 'Pat Doe' });
  assert.equal(wrong.error, 'token_mismatch');
  const unsigned = await applyConfirmation(record, token, { now: TODAY, guardianTypedName: '' });
  assert.equal(unsigned.error, 'signature_required');
  const ok = await applyConfirmation(record, token, { now: TODAY, guardianTypedName: 'Pat Doe' });
  assert.equal(ok.ok, true);
  assert.equal(ok.record.status, 'granted');
  assert.equal(ok.record.token_hash, null);
  const again = await applyConfirmation(ok.record, token, { now: TODAY, guardianTypedName: 'Pat Doe' });
  assert.equal(again.error, 'already_confirmed');
  const revoked = revokeRecord(ok.record, { by: 'guardian', now: TODAY });
  assert.equal(revoked.status, 'revoked');
  assert.equal(revoked.revoked_by, 'guardian');
  assert.throws(() => revokeRecord(ok.record, { by: 'coach' }));
});

test('guardian can decline once; decline blocks connection', async () => {
  const { record, token } = await buildGuardianRequest({ athleteEmail: ATHLETE, guardianEmail: 'pat@example.com', guardianName: 'Pat Doe', now: TODAY });
  assert.equal((await declineRecord(record, 'nope', { now: TODAY })).error, 'token_mismatch');
  const d = await declineRecord(record, token, { now: TODAY });
  assert.equal(d.record.status, 'declined');
  assert.equal((await declineRecord(d.record, token, { now: TODAY })).error, 'not_pending');
  assert.equal(canConnectWearable({ ageStatus: 'minor_needs_guardian', email: ATHLETE, consentRecords: [d.record], legalHold: true }).reason, 'guardian_declined');
});

test('pending consent expires after 7 days', async () => {
  const { record, token } = await buildGuardianRequest({ athleteEmail: ATHLETE, guardianEmail: 'pat@example.com', guardianName: 'Pat Doe', now: TODAY });
  const later = new Date(TODAY.getTime() + 8 * 86400000);
  assert.equal(effectiveStatus(record, later), 'expired');
  const res = await applyConfirmation(record, token, { now: later, guardianTypedName: 'Pat Doe' });
  assert.equal(res.error, 'expired');
});

test('consentState picks the latest guardian record', () => {
  const recs = [
    { consent_type: 'wearable_data_guardian', status: 'granted', requested_at: '2026-11-01T00:00:00Z' },
    { consent_type: 'wearable_data_guardian', status: 'revoked', requested_at: '2026-12-01T00:00:00Z' },
  ];
  assert.equal(consentState(recs, TODAY).state, 'revoked');
  assert.equal(consentState([], TODAY).state, 'none');
});

test('canConnectWearable enforces age, consent and legal hold', () => {
  const granted = [{ consent_type: 'wearable_data_guardian', status: 'granted', requested_at: '2026-12-01T00:00:00Z' }];
  assert.equal(canConnectWearable({ ageStatus: 'blocked_under_13', email: ATHLETE }).reason, 'under_13');
  assert.equal(canConnectWearable({ ageStatus: 'invalid', email: ATHLETE }).reason, 'dob_required');
  assert.equal(canConnectWearable({ ageStatus: 'adult', email: 'coach@school.org' }).allowed, true);
  // Real minor during legal hold: blocked even with consent
  assert.equal(canConnectWearable({ ageStatus: 'minor_needs_guardian', email: 'kid@gmail.com', consentRecords: granted, legalHold: true }).reason, 'legal_hold');
  // Test account during legal hold: needs consent
  assert.equal(canConnectWearable({ ageStatus: 'minor_needs_guardian', email: ATHLETE, consentRecords: [], legalHold: true }).reason, 'guardian_none');
  assert.equal(canConnectWearable({ ageStatus: 'minor_needs_guardian', email: ATHLETE, consentRecords: granted, legalHold: true }).allowed, true);
  // After legal review: real minor with consent allowed
  assert.equal(canConnectWearable({ ageStatus: 'minor_needs_guardian', email: 'kid@gmail.com', consentRecords: granted, legalHold: false }).allowed, true);
});

test('isTestAccount patterns', () => {
  assert.equal(isTestAccount('coach+t7test@gmail.com'), true);
  assert.equal(isTestAccount('athlete@example.com'), true);
  assert.equal(isTestAccount('kid@gmail.com'), false);
});

// ---------- sharing ----------
test('sharing defaults match policy', () => {
  assert.deepEqual(DEFAULT_SHARING, { activity_summaries: true, sleep: false, hrv: false, readiness: false, gps_routes: false });
  assert.deepEqual(normalizeSharing({ sleep: 1, bogus: true }), { ...DEFAULT_SHARING, sleep: true });
  assert.deepEqual(connectionFieldsToSharing({}), DEFAULT_SHARING);
  assert.deepEqual(connectionFieldsToSharing(sharingToConnectionFields({ hrv: true })), { ...DEFAULT_SHARING, hrv: true });
});

test('coach filter hides routes, raw payloads and unshared wellness', () => {
  const act = { id: 'a1', user_email: ATHLETE, started_at: '2026-12-01T21:00:00Z', distance_m: 8000, route_polyline: 'xyz', start_lat: 34.8, raw_payload: '{}', fit_file_url: 'u', avg_hr: 150 };
  const def = filterActivityForCoach(act, DEFAULT_SHARING);
  assert.equal(def.distance_m, 8000);
  assert.equal(def.route_polyline, undefined);
  assert.equal(def.start_lat, undefined);
  assert.equal(def.raw_payload, undefined);
  assert.equal(def.fit_file_url, undefined);
  assert.equal(filterActivityForCoach(act, { gps_routes: true }).route_polyline, 'xyz');
  assert.equal(filterActivityForCoach(act, revokeAllSharing()), null);
  const day = { id: 'd1', user_email: ATHLETE, date: '2026-12-01', sleep_seconds: 28000, hrv_ms: 70, readiness_score: 80 };
  assert.equal(filterDailyMetricForCoach(day, DEFAULT_SHARING), null);
  const sleepOnly = filterDailyMetricForCoach(day, { sleep: true });
  assert.equal(sleepOnly.sleep_seconds, 28000);
  assert.equal(sleepOnly.hrv_ms, undefined);
  assert.equal(describeSharing(DEFAULT_SHARING).shared.length, 1);
});

// ---------- normalize ----------
const garminRun = {
  summaryId: 'g-1001', activityType: 'RUNNING', activityName: 'Morning Run', startTimeInSeconds: 1764972000,
  startTimeOffsetInSeconds: -18000, durationInSeconds: 2400, distanceInMeters: 8000, averageHeartRateInBeatsPerMinute: 152,
  maxHeartRateInBeatsPerMinute: 178, averageRunCadenceInStepsPerMinute: 172, activeKilocalories: 520,
  totalElevationGainInMeters: 45, deviceName: 'Forerunner 265',
};

test('helpers', () => {
  assert.equal(paceSecPerKm(8000, 2400), 300);
  assert.equal(formatPace(300), '5:00');
  assert.equal(formatPace(359.6), '6:00');
  assert.equal(parseDurationString('3.5s'), 3.5);
  assert.equal(parseDurationString('bad'), null);
});

test('normalize Garmin summary', () => {
  const a = normalizeGarminActivity(garminRun, 'Runner+T7Test@Example.com');
  assert.equal(a.provider, 'garmin');
  assert.equal(a.user_email, ATHLETE);
  assert.equal(a.sport, 'run');
  assert.equal(a.started_at, new Date(1764972000 * 1000).toISOString());
  assert.equal(a.avg_pace_sec_per_km, 300);
  assert.equal(a.external_id, 'g-1001');
  assert.equal(localDate(a), new Date((1764972000 - 18000) * 1000).toISOString().slice(0, 10));
  assert.throws(() => normalizeGarminActivity({}, ATHLETE));
});

test('normalize Google Health exercise', () => {
  const start = new Date(1764972000 * 1000 + 30000);
  const dp = {
    name: 'users/me/dataTypes/exercise/dataPoints/abc',
    exercise: {
      interval: { startTime: start.toISOString(), endTime: new Date(start.getTime() + 2410000).toISOString(), startUtcOffset: '-18000s' },
      exerciseType: 'RUNNING', displayName: 'Running', activeDuration: '2380s',
      metricsSummary: { distanceMillimeters: 8050000, averageHeartRateBeatsPerMinute: '150', caloriesKcal: 500, averagePaceSecondsPerMeter: 0.296, heartRateZoneDurations: { moderateTime: '600s' } },
    },
  };
  const a = normalizeGoogleHealthExercise(dp, ATHLETE);
  assert.equal(a.provider, 'google_health');
  assert.equal(a.distance_m, 8050);
  assert.equal(a.avg_hr, 150);
  assert.equal(a.elapsed_sec, 2410);
  assert.equal(a.moving_sec, 2380);
  assert.equal(a.avg_pace_sec_per_km, 296);
  assert.equal(a.hr_zones.moderate_sec, 600);
  assert.equal(a.utc_offset_sec, -18000);
});

test('normalize native workout and FIT import', () => {
  const w = normalizeNativeWorkout({ workoutType: 'running', duration: 2395, totalDistance: 7990, startDate: new Date(1764972000 * 1000 + 60000).toISOString(), platformId: 'HK-UUID-1', sourceName: 'Apple Watch' }, ATHLETE, 'apple_health');
  assert.equal(w.provider, 'apple_health');
  assert.equal(w.sport, 'run');
  assert.throws(() => normalizeNativeWorkout({ startDate: '2026-12-01T00:00:00Z' }, ATHLETE, 'garmin'));
  const f = normalizeFitImport({ title: 'Imported Activity', sport: 'run', date: '2026-12-05', duration_minutes: 40, distance_km: 8 }, ATHLETE);
  assert.equal(f.provider, 'fit_import');
  assert.equal(f.start_time_approximate, true);
  assert.equal(f.elapsed_sec, 2400);
});

test('dedupe keeps highest-priority source and links duplicates', () => {
  const g = normalizeGarminActivity(garminRun, ATHLETE);
  const hc = normalizeNativeWorkout({ workoutType: 'RUNNING', duration: 2410, totalDistance: 8020, startDate: new Date(1764972000 * 1000 + 45000).toISOString(), platformId: 'HC-1' }, ATHLETE, 'health_connect');
  const other = normalizeNativeWorkout({ workoutType: 'RUNNING', duration: 1200, totalDistance: 4000, startDate: new Date(1764972000 * 1000 + 6 * 3600000).toISOString(), platformId: 'HC-2' }, ATHLETE, 'health_connect');
  const { primary, duplicates } = dedupeActivities([hc, other, g]);
  assert.equal(primary.length, 2);
  assert.equal(primary[0].provider, 'garmin');
  assert.equal(duplicates.length, 1);
  assert.equal(duplicates[0].duplicate_of, 'g-1001');
  assert.equal(duplicates[0].import_status, 'duplicate');
  // Athlete's chosen primary provider wins
  const pref = dedupeActivities([hc, g], { primaryProvider: 'health_connect' });
  assert.equal(pref.primary[0].provider, 'health_connect');
});

test('dedupe respects tolerances and athlete boundaries', () => {
  const g = normalizeGarminActivity(garminRun, ATHLETE);
  const farStart = { ...g, provider: 'apple_health', external_id: 'x', started_at: new Date(new Date(g.started_at).getTime() + 300000).toISOString() };
  assert.equal(isSameSession(g, farStart), false);
  const longer = { ...g, provider: 'apple_health', external_id: 'y', elapsed_sec: 2400 * 1.2 };
  assert.equal(isSameSession(g, longer), false);
  const otherAthlete = { ...g, provider: 'apple_health', external_id: 'z', user_email: 'other+t7test@example.com' };
  assert.equal(isSameSession(g, otherAthlete), false);
});

test('FIT import dedupes by local date, duration and distance', () => {
  const g = normalizeGarminActivity(garminRun, ATHLETE);
  const day = localDate(g);
  const f = normalizeFitImport({ sport: 'run', date: day, duration_minutes: 40, distance_km: 8 }, ATHLETE);
  assert.equal(isSameSession(g, f), true);
  const fOther = normalizeFitImport({ sport: 'run', date: day, duration_minutes: 20, distance_km: 4 }, ATHLETE);
  assert.equal(isSameSession(g, fOther), false);
});

test('matchActivityToPlan chooses closest planned workout on the same day', () => {
  const g = normalizeGarminActivity(garminRun, ATHLETE);
  const day = localDate(g);
  const planned = [
    { id: 'p-easy', assigned_to: ATHLETE, scheduled_date: day, sport: 'run', target_distance_km: 5 },
    { id: 'p-tempo', assigned_to: ATHLETE, scheduled_date: day, sport: 'run', target_distance_km: 8 },
    { id: 'p-other-day', assigned_to: ATHLETE, scheduled_date: '2026-01-01', sport: 'run', target_distance_km: 8 },
    { id: 'p-other-athlete', assigned_to: 'x+t7test@example.com', scheduled_date: day, sport: 'run', target_distance_km: 8 },
  ];
  assert.equal(matchActivityToPlan(g, planned), 'p-tempo');
  assert.equal(matchActivityToPlan(g, []), null);
  assert.equal(matchActivityToPlan(g, [{ id: 'swim', scheduled_date: day, sport: 'swim' }]), null);
  assert.equal(matchActivityToPlan(g, [{ id: 'dur', scheduled_date: day, target_duration_minutes: 40 }, { id: 'dur2', scheduled_date: day, target_duration_minutes: 90 }]), 'dur');
});

// ---------- email draft ----------
test('guardian email draft opens with name and comma, lists sharing', () => {
  const { subject, body } = buildGuardianEmail({ guardianName: 'Pat Doe', athleteName: 'Sam', confirmUrl: 'https://top-7.app/guardian-confirm?token=SYNTHETIC', sharing: DEFAULT_SHARING });
  assert.ok(body.startsWith('Pat Doe,'));
  assert.ok(!/^hi\b/i.test(body));
  assert.ok(subject.includes('Sam'));
  assert.ok(body.includes('Workout summaries'));
  assert.ok(body.includes('GPS routes and maps'));
});

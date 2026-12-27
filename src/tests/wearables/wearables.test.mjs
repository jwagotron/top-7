// Unit tests for the wearables foundation libraries. Synthetic data only.
// Run: node --test src/tests/wearables/
import test from 'node:test';
import assert from 'node:assert/strict';

import { classifyAge, parseDob, ageOn, eighteenthBirthday } from '../../lib/wearables/age.js';
import {
  buildLedgerEntry, effectiveConsent, buildGuardianRequest, verifyGuardianToken, requestStatus,
  canConnectWearable, sha256Hex, validateGuardianRequest, generateToken, NOTICE_VERSION,
} from '../../lib/wearables/consent.js';
import {
  DEFAULT_SHARING, normalizeCategories, presetToCategories, capSharingToCollection, intersectCategories,
  filterActivityForCoach, filterDailyMetricForCoach, describeSharing, revokeAll, requiredScopes, stripForbidden, SHARING_PRESETS,
} from '../../lib/wearables/sharing.js';
import {
  normalizeGarminActivity, normalizeGoogleHealthExercise, normalizeNativeWorkout, normalizeFitImport,
  isSameSession, dedupeActivities, matchActivityToPlan, paceSecPerKm, formatPace, parseDurationString, localDate,
} from '../../lib/wearables/normalize.js';
import { collectNotice, shareNotice, noticeHash, GOOGLE_LIMITED_USE } from '../../lib/wearables/consentText.js';
import { buildGuardianEmail } from '../../lib/wearables/guardianEmail.js';
import { isTestAccount } from '../../lib/wearables/config.js';

const TODAY = new Date(2026, 11, 6);
const ATHLETE = 'runner+t7test@example.com';
const HASH = 'a'.repeat(64);
const entry = (o) => buildLedgerEntry({ athleteEmail: ATHLETE, noticeHash: HASH, now: TODAY, ...o });
const GV = { method: 'email_link', guardian_email: 'pat@example.com' };

// ---------- age ----------
test('parseDob rejects bad dates', () => {
  assert.equal(parseDob('2010-02-30'), null);
  assert.equal(parseDob('12/01/2010'), null);
  assert.deepEqual(parseDob('2012-02-29'), { y: 2012, m: 2, d: 29 });
});

test('classifyAge boundaries at 13 and 18', () => {
  assert.equal(classifyAge('2013-12-07', TODAY).status, 'blocked_under_13');
  assert.equal(classifyAge('2013-12-06', TODAY).status, 'minor_needs_guardian');
  assert.equal(classifyAge('2008-12-07', TODAY).status, 'minor_needs_guardian');
  assert.equal(classifyAge('2008-12-06', TODAY).status, 'adult');
  assert.equal(classifyAge('2030-01-01', TODAY).status, 'future');
  assert.equal(classifyAge('', TODAY).status, 'invalid');
  assert.equal(ageOn({ y: 2010, m: 6, d: 1 }, TODAY), 16);
  assert.equal(eighteenthBirthday('2008-12-06'), '2026-12-06');
  assert.equal(eighteenthBirthday('2008-02-29'), '2026-03-01');
});

// ---------- sharing / categories ----------
test('nothing is shared by default; presets are explicit', () => {
  assert.ok(Object.values(DEFAULT_SHARING).every((v) => v === false));
  assert.deepEqual(Object.keys(DEFAULT_SHARING).sort(), ['heart_rate', 'hrv', 'readiness', 'sleep', 'workouts']);
  assert.equal('gps_routes' in DEFAULT_SHARING, false);
  assert.deepEqual(presetToCategories('workouts_only'), { ...DEFAULT_SHARING, workouts: true });
  assert.equal(SHARING_PRESETS.length, 3);
  assert.throws(() => presetToCategories('everything'));
  assert.deepEqual(normalizeCategories({ sleep: 1, gps_routes: true }), { ...DEFAULT_SHARING, sleep: true });
});

test('sharing is capped by collection; teen/guardian intersection', () => {
  assert.deepEqual(capSharingToCollection({ workouts: true, sleep: true }, { workouts: true }), { ...DEFAULT_SHARING, workouts: true });
  assert.deepEqual(intersectCategories({ workouts: true, sleep: true }, { workouts: true, hrv: true }), { ...DEFAULT_SHARING, workouts: true });
});

test('coach filter: nothing by default, no location ever, HR stripped unless shared', () => {
  const act = { id: 'a1', user_email: ATHLETE, started_at: '2026-12-01T21:00:00Z', sport: 'run', distance_m: 8000, avg_hr: 150, max_hr: 180,
    route_polyline: 'xyz', start_lat: 34.8, raw_payload: '{}', fit_file_url: 'u', splits: [{ km: 1, pace: '5:00', heart_rate: 150, lat: 1 }] };
  assert.equal(filterActivityForCoach(act, DEFAULT_SHARING), null);
  const w = filterActivityForCoach(act, { workouts: true });
  assert.equal(w.distance_m, 8000);
  assert.equal(w.avg_hr, undefined);
  assert.equal(w.splits[0].heart_rate, undefined);
  assert.equal(w.splits[0].lat, undefined);
  for (const f of ['route_polyline', 'start_lat', 'raw_payload', 'fit_file_url']) assert.equal(w[f], undefined);
  const hr = filterActivityForCoach(act, { workouts: true, heart_rate: true });
  assert.equal(hr.avg_hr, 150);
  assert.equal(hr.splits[0].heart_rate, 150);
  const hrOnly = filterActivityForCoach(act, { heart_rate: true });
  assert.equal(hrOnly.distance_m, undefined);
  assert.equal(hrOnly.avg_hr, 150);
  assert.equal(filterActivityForCoach(act, revokeAll()), null);
  const day = { id: 'd1', user_email: ATHLETE, date: '2026-12-01', sleep_seconds: 28000, hrv_ms: 70, readiness_score: 80 };
  assert.equal(filterDailyMetricForCoach(day, DEFAULT_SHARING), null);
  const sleepOnly = filterDailyMetricForCoach(day, { sleep: true });
  assert.equal(sleepOnly.sleep_seconds, 28000);
  assert.equal(sleepOnly.hrv_ms, undefined);
  assert.equal(describeSharing(DEFAULT_SHARING).shared.length, 0);
  assert.deepEqual(stripForbidden({ a: 1, latitude: 2, route: 'r' }), { a: 1 });
});

test('minimal scopes, no location scopes', () => {
  assert.deepEqual(requiredScopes('google_health', DEFAULT_SHARING), []);
  const s = requiredScopes('google_health', { workouts: true });
  assert.deepEqual(s, ['https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly']);
  const all = requiredScopes('google_health', { workouts: true, heart_rate: true, sleep: true, hrv: true, readiness: true });
  assert.ok(all.every((x) => !/location|route/.test(x)));
  assert.equal(all.length, 3);
  assert.deepEqual(requiredScopes('garmin', { workouts: true }), ['activity_summaries']);
});

// ---------- ledger / effective consent ----------
test('ledger entry validation', () => {
  assert.throws(() => entry({ actorRole: 'coach', kind: 'collect', action: 'grant', categories: { workouts: true } }));
  assert.throws(() => entry({ actorRole: 'teen', kind: 'collect', action: 'grant', categories: {} }), /at least one/);
  assert.throws(() => entry({ actorRole: 'guardian', kind: 'collect', action: 'grant', categories: { workouts: true } }), /guardianVerification/);
  assert.throws(() => buildLedgerEntry({ athleteEmail: ATHLETE, actorRole: 'teen', kind: 'collect', action: 'grant', categories: { workouts: true } }), /noticeHash/);
  const e = entry({ actorRole: 'teen', kind: 'collect', action: 'grant', categories: { workouts: true }, sources: ['garmin', 'garmin'] });
  assert.equal(e.notice_version, NOTICE_VERSION);
  assert.deepEqual(e.sources, ['garmin']);
  const r = entry({ actorRole: 'teen', kind: 'share', action: 'revoke' });
  assert.ok(Object.values(r.categories).every((v) => !v));
});

test('minor needs BOTH teen and guardian; intersection wins; collect and share are separate', () => {
  const opts = { ageStatus: 'minor_needs_guardian', now: TODAY };
  const teenCollect = entry({ actorRole: 'teen', kind: 'collect', action: 'grant', categories: { workouts: true, sleep: true } });
  assert.deepEqual(effectiveConsent([teenCollect], { ...opts, kind: 'collect' }).needs, ['guardian']);
  const gCollect = entry({ actorRole: 'guardian', actorEmail: 'pat@example.com', guardianVerification: GV, kind: 'collect', action: 'grant', categories: { workouts: true } });
  const eff = effectiveConsent([teenCollect, gCollect], { ...opts, kind: 'collect' });
  assert.deepEqual(eff.needs, []);
  assert.deepEqual(eff.categories, { ...DEFAULT_SHARING, workouts: true });
  // Sharing not granted just because collection was
  const share = effectiveConsent([teenCollect, gCollect], { ...opts, kind: 'share' });
  assert.deepEqual(share.needs, ['teen', 'guardian']);
  assert.ok(Object.values(share.categories).every((v) => !v));
});

test('either party revoking ends consent (latest entry wins)', () => {
  const opts = { ageStatus: 'minor_needs_guardian', kind: 'collect' };
  const t = entry({ actorRole: 'teen', kind: 'collect', action: 'grant', categories: { workouts: true } });
  const g = entry({ actorRole: 'guardian', actorEmail: 'pat@example.com', guardianVerification: GV, kind: 'collect', action: 'grant', categories: { workouts: true } });
  const later = new Date(TODAY.getTime() + 3600000);
  const gRevoke = buildLedgerEntry({ athleteEmail: ATHLETE, noticeHash: HASH, now: later, actorRole: 'guardian', actorEmail: 'pat@example.com', guardianVerification: GV, kind: 'collect', action: 'revoke' });
  const eff = effectiveConsent([t, g, gRevoke], opts);
  assert.deepEqual(eff.needs, ['guardian']);
  assert.equal(eff.parties.guardian, 'revoke');
});

test('stale notice version requires re-consent', () => {
  const t = entry({ actorRole: 'teen', kind: 'collect', action: 'grant', categories: { workouts: true }, noticeVersion: 'old' });
  const g = entry({ actorRole: 'guardian', actorEmail: 'p@example.com', guardianVerification: GV, kind: 'collect', action: 'grant', categories: { workouts: true } });
  assert.deepEqual(effectiveConsent([t, g], { kind: 'collect', ageStatus: 'minor_needs_guardian' }).needs, ['teen_reconsent_notice']);
});

test('at 18, guardian/teen consents stop counting; adult must re-consent', () => {
  const dob = '2008-12-06'; // 18 on TODAY
  const t = buildLedgerEntry({ athleteEmail: ATHLETE, noticeHash: HASH, now: new Date(2026, 5, 1), actorRole: 'teen', kind: 'collect', action: 'grant', categories: { workouts: true } });
  const g = buildLedgerEntry({ athleteEmail: ATHLETE, noticeHash: HASH, now: new Date(2026, 5, 1), actorRole: 'guardian', actorEmail: 'p@example.com', guardianVerification: GV, kind: 'collect', action: 'grant', categories: { workouts: true } });
  const eff = effectiveConsent([t, g], { kind: 'collect', ageStatus: 'adult', birthDate: dob, now: TODAY });
  assert.deepEqual(eff.needs, ['adult_reconsent_at_18']);
  const oldAdult = buildLedgerEntry({ athleteEmail: ATHLETE, noticeHash: HASH, now: new Date(2026, 5, 2), actorRole: 'adult', kind: 'collect', action: 'grant', categories: { workouts: true } });
  assert.deepEqual(effectiveConsent([t, g, oldAdult], { kind: 'collect', ageStatus: 'adult', birthDate: dob, now: TODAY }).needs, ['adult_reconsent_at_18']);
  const a = buildLedgerEntry({ athleteEmail: ATHLETE, noticeHash: HASH, now: new Date(2026, 11, 6, 12), actorRole: 'adult', kind: 'collect', action: 'grant', categories: { workouts: true } });
  assert.deepEqual(effectiveConsent([t, g, a], { kind: 'collect', ageStatus: 'adult', birthDate: dob, now: TODAY }).needs, []);
  // Adult who was never a minor on Top 7
  assert.deepEqual(effectiveConsent([], { kind: 'collect', ageStatus: 'adult', birthDate: '1990-01-01' }).needs, ['adult']);
});

// ---------- guardian request ----------
test('guardian request: validation, token hash only, single use, expiry', async () => {
  assert.equal(validateGuardianRequest({ athleteEmail: ATHLETE, guardianEmail: ATHLETE, guardianName: 'Pat' }).ok, false);
  assert.notEqual(generateToken(), generateToken());
  const { record, token } = await buildGuardianRequest({ athleteEmail: ATHLETE, guardianEmail: 'Pat@Example.com', guardianName: 'Pat Doe', now: TODAY });
  assert.equal(record.guardian_email, 'pat@example.com');
  assert.equal(record.token_hash, await sha256Hex(token));
  assert.ok(!JSON.stringify(record).includes(token));
  assert.equal((await verifyGuardianToken(record, 'nope', { now: TODAY, typedName: 'Pat Doe' })).error, 'token_mismatch');
  assert.equal((await verifyGuardianToken(record, token, { now: TODAY, typedName: '' })).error, 'signature_required');
  const ok = await verifyGuardianToken(record, token, { now: TODAY, typedName: 'Pat Doe' });
  assert.equal(ok.completed.status, 'completed');
  assert.equal(ok.completed.token_hash, null);
  assert.equal((await verifyGuardianToken(ok.completed, token, { now: TODAY, typedName: 'Pat Doe' })).error, 'not_pending');
  const later = new Date(TODAY.getTime() + 8 * 86400000);
  assert.equal(requestStatus(record, later), 'expired');
  assert.equal((await verifyGuardianToken(record, token, { now: later, typedName: 'Pat Doe' })).error, 'expired');
});

// ---------- connection gate ----------
test('canConnectWearable: age, residency, synthetic-only, consent', () => {
  const t = entry({ actorRole: 'teen', kind: 'collect', action: 'grant', categories: { workouts: true } });
  const g = entry({ actorRole: 'guardian', actorEmail: 'p@example.com', guardianVerification: GV, kind: 'collect', action: 'grant', categories: { workouts: true } });
  const base = { ageStatus: 'minor_needs_guardian', residencyState: 'SC', email: ATHLETE, now: TODAY };
  assert.equal(canConnectWearable({ ...base, ageStatus: 'blocked_under_13' }).reason, 'not_eligible');
  assert.equal(canConnectWearable({ ...base, ageStatus: null }).reason, 'dob_required');
  assert.equal(canConnectWearable({ ...base, residencyState: '' }).reason, 'residency_required');
  assert.equal(canConnectWearable({ ...base, residencyState: 'WA' }).reason, 'outside_pilot_area');
  assert.equal(canConnectWearable({ ...base, email: 'kid@gmail.com', ledger: [t, g], syntheticOnly: true }).reason, 'synthetic_only');
  assert.equal(canConnectWearable({ ...base, email: 'adult@gmail.com', ageStatus: 'adult', birthDate: '1990-01-01', syntheticOnly: true }).reason, 'synthetic_only');
  assert.equal(canConnectWearable({ ...base, ledger: [t] }).reason, 'needs_guardian');
  assert.equal(canConnectWearable({ ...base, ledger: [t, g] }).allowed, true);
  assert.equal(canConnectWearable({ ...base, email: 'kid@gmail.com', ledger: [t, g], syntheticOnly: false }).allowed, true);
  assert.equal(isTestAccount('coach+t7test@gmail.com'), true);
  assert.equal(isTestAccount('kid@gmail.com'), false);
});

// ---------- notices ----------
test('notices list categories, sources, purposes, recipients, withdrawal; say GPS not collected', async () => {
  for (const aud of ['teen', 'guardian', 'adult']) {
    const c = collectNotice(aud);
    for (const k of ['whoIsAsking', 'categories', 'sources', 'purposes', 'recipients', 'withdraw']) assert.ok(c[k] && c[k].length, `${aud} collect ${k}`);
    assert.ok(c.notCollected.join(' ').includes('GPS'));
    assert.ok(c.footer.includes(GOOGLE_LIMITED_USE));
    assert.ok(/not.*share/i.test(c.recipients));
    const s = shareNotice(aud, ['Coach Test']);
    assert.ok(s.recipients.includes('Coach Test'));
    assert.ok(/Nothing is shared unless/.test(s.categoriesIntro));
  }
  const h1 = await noticeHash('collect', 'teen');
  assert.equal(h1, await noticeHash('collect', 'teen'));
  assert.notEqual(h1, await noticeHash('collect', 'guardian'));
  assert.match(h1, /^[0-9a-f]{64}$/);
});

// ---------- normalize ----------
const garminRun = {
  summaryId: 'g-1001', activityType: 'RUNNING', activityName: 'Morning Run', startTimeInSeconds: 1764972000,
  startTimeOffsetInSeconds: -18000, durationInSeconds: 2400, distanceInMeters: 8000, averageHeartRateInBeatsPerMinute: 152,
  maxHeartRateInBeatsPerMinute: 178, averageRunCadenceInStepsPerMinute: 172, activeKilocalories: 520,
  totalElevationGainInMeters: 45, deviceName: 'Forerunner 265', startingLatitudeInDegree: 34.9, startingLongitudeInDegree: -81.9,
};

test('helpers', () => {
  assert.equal(paceSecPerKm(8000, 2400), 300);
  assert.equal(formatPace(300), '5:00');
  assert.equal(formatPace(359.6), '6:00');
  assert.equal(parseDurationString('3.5s'), 3.5);
  assert.equal(parseDurationString('bad'), null);
});

test('normalize Garmin summary and drop location', () => {
  const a = normalizeGarminActivity(garminRun, 'Runner+T7Test@Example.com');
  assert.equal(a.provider, 'garmin');
  assert.equal(a.user_email, ATHLETE);
  assert.equal(a.sport, 'run');
  assert.equal(a.avg_pace_sec_per_km, 300);
  assert.equal(a.external_id, 'g-1001');
  assert.ok(!JSON.stringify(a).match(/34\.9|-81\.9|atitude|ongitude/));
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
  assert.equal(a.distance_m, 8050);
  assert.equal(a.avg_hr, 150);
  assert.equal(a.elapsed_sec, 2410);
  assert.equal(a.moving_sec, 2380);
  assert.equal(a.avg_pace_sec_per_km, 296);
  assert.equal(a.hr_zones.moderate_sec, 600);
  assert.equal(a.utc_offset_sec, -18000);
});

test('normalize native workout and FIT import', () => {
  const w = normalizeNativeWorkout({ workoutType: 'running', duration: 2395, totalDistance: 7990, startDate: new Date(1764972000 * 1000 + 60000).toISOString(), platformId: 'HK-1', sourceName: 'Apple Watch' }, ATHLETE, 'apple_health');
  assert.equal(w.sport, 'run');
  assert.throws(() => normalizeNativeWorkout({ startDate: '2026-12-01T00:00:00Z' }, ATHLETE, 'garmin'));
  const f = normalizeFitImport({ sport: 'run', date: '2026-12-05', duration_minutes: 40, distance_km: 8 }, ATHLETE);
  assert.equal(f.start_time_approximate, true);
  assert.equal(f.elapsed_sec, 2400);
  assert.equal(f.fit_file_url, undefined);
});

test('dedupe keeps highest-priority source and links duplicates', () => {
  const g = normalizeGarminActivity(garminRun, ATHLETE);
  const hc = normalizeNativeWorkout({ workoutType: 'RUNNING', duration: 2410, totalDistance: 8020, startDate: new Date(1764972000 * 1000 + 45000).toISOString(), platformId: 'HC-1' }, ATHLETE, 'health_connect');
  const other = normalizeNativeWorkout({ workoutType: 'RUNNING', duration: 1200, totalDistance: 4000, startDate: new Date(1764972000 * 1000 + 6 * 3600000).toISOString(), platformId: 'HC-2' }, ATHLETE, 'health_connect');
  const { primary, duplicates } = dedupeActivities([hc, other, g]);
  assert.equal(primary.length, 2);
  assert.equal(primary[0].provider, 'garmin');
  assert.equal(duplicates[0].duplicate_of, 'g-1001');
  assert.equal(dedupeActivities([hc, g], { primaryProvider: 'health_connect' }).primary[0].provider, 'health_connect');
});

test('dedupe respects tolerances and athlete boundaries', () => {
  const g = normalizeGarminActivity(garminRun, ATHLETE);
  assert.equal(isSameSession(g, { ...g, provider: 'apple_health', external_id: 'x', started_at: new Date(new Date(g.started_at).getTime() + 300000).toISOString() }), false);
  assert.equal(isSameSession(g, { ...g, provider: 'apple_health', external_id: 'y', elapsed_sec: 2880 }), false);
  assert.equal(isSameSession(g, { ...g, provider: 'apple_health', external_id: 'z', user_email: 'other+t7test@example.com' }), false);
  const day = localDate(g);
  assert.equal(isSameSession(g, normalizeFitImport({ sport: 'run', date: day, duration_minutes: 40, distance_km: 8 }, ATHLETE)), true);
  assert.equal(isSameSession(g, normalizeFitImport({ sport: 'run', date: day, duration_minutes: 20, distance_km: 4 }, ATHLETE)), false);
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
test('guardian email draft: name + comma, no default sharing, GPS never collected', () => {
  const { subject, body } = buildGuardianEmail({ guardianName: 'Pat Doe', athleteName: 'Sam', confirmUrl: 'https://top-7.app/guardian-consent?token=SYNTHETIC' });
  assert.ok(body.startsWith('Pat Doe,'));
  assert.ok(!/^hi\b/i.test(body));
  assert.ok(subject.includes('Sam'));
  assert.ok(body.includes('Nothing is shared with the coach unless you both choose it'));
  assert.ok(body.includes('GPS location and routes are never collected'));
});

// Unit tests for merging synced Garmin Activity rows into athlete stats
// (Profile, Dashboard, Analytics via useAthleteStats). Synthetic data only.
// Run: node --test src/tests/wearables/athlete-activity-stats.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  ACTIVITY_STATS_LIMIT,
  activityLocalDate,
  activityToCompletedItem,
  activitiesToCompletedItems,
  buildCompletedItems,
} from '../../lib/athleteActivityStats.js';

const run = (over = {}) => ({
  id: 'a1',
  user_email: 'athlete@example.com',
  title: 'Morning Run',
  sport: 'run',
  started_at: '2026-01-05T11:30:00Z',
  utc_offset_sec: -18000,
  elapsed_sec: 1830,
  moving_sec: 1800,
  distance_m: 5000,
  avg_hr: 150,
  provider: 'garmin',
  import_status: 'imported',
  ...over,
});

test('limit covers a full year of activities', () => {
  assert.equal(ACTIVITY_STATS_LIMIT, 1000);
});

test('converts meters to km and seconds to minutes', () => {
  const item = activityToCompletedItem(run());
  assert.equal(item.id, 'act-a1');
  assert.equal(item.distance_km, 5);
  assert.equal(item.duration_minutes, 30); // moving_sec preferred over elapsed_sec
  assert.equal(item.title, 'Morning Run');
  assert.equal(item.sport, 'run');
  assert.equal(item.avg_hr, 150);
  assert.equal(item.source, 'garmin');
});

test('falls back to elapsed_sec when moving_sec is missing or zero', () => {
  assert.equal(activityToCompletedItem(run({ moving_sec: null })).duration_minutes, 30.5);
  assert.equal(activityToCompletedItem(run({ moving_sec: 0 })).duration_minutes, 30.5);
});

test('missing distance/duration never produce NaN', () => {
  const item = activityToCompletedItem(run({ distance_m: null, moving_sec: null, elapsed_sec: undefined }));
  assert.equal(item.distance_km, 0);
  assert.equal(item.duration_minutes, 0);
  const bad = activityToCompletedItem(run({ distance_m: 'abc', moving_sec: 'xyz', elapsed_sec: 'q' }));
  assert.equal(bad.distance_km, 0);
  assert.equal(bad.duration_minutes, 0);
});

test('local date uses utc_offset_sec (evening run stays on the local day)', () => {
  // 2026-01-06 01:30 UTC is 2026-01-05 20:30 in UTC-5
  assert.equal(activityLocalDate(run({ started_at: '2026-01-06T01:30:00Z', utc_offset_sec: -18000 })), '2026-01-05');
  // Positive offset can push to the next day
  assert.equal(activityLocalDate(run({ started_at: '2026-01-05T23:30:00Z', utc_offset_sec: 3600 })), '2026-01-06');
  // Missing offset falls back to UTC
  assert.equal(activityLocalDate(run({ started_at: '2026-01-05T23:30:00Z', utc_offset_sec: null })), '2026-01-05');
});

test('skips duplicates, non-imported rows, and rows without a valid start', () => {
  assert.equal(activityToCompletedItem(run({ import_status: 'duplicate' })), null);
  assert.equal(activityToCompletedItem(run({ import_status: 'failed' })), null);
  assert.equal(activityToCompletedItem(run({ import_status: 'pending' })), null);
  assert.equal(activityToCompletedItem(run({ started_at: null })), null);
  assert.equal(activityToCompletedItem(run({ started_at: 'not-a-date' })), null);
  assert.equal(activityToCompletedItem(null), null);
  // Missing import_status is treated as imported (schema default)
  assert.ok(activityToCompletedItem(run({ import_status: undefined })));
});

test('activitiesToCompletedItems tolerates empty / non-array input', () => {
  assert.deepEqual(activitiesToCompletedItems(undefined), []);
  assert.deepEqual(activitiesToCompletedItems(null), []);
  assert.deepEqual(activitiesToCompletedItems({}), []);
  assert.deepEqual(activitiesToCompletedItems([]), []);
});

test('non-run sports keep their sport and title fallback', () => {
  const bike = activityToCompletedItem(run({ id: 'b1', sport: 'bike', title: null }));
  assert.equal(bike.sport, 'bike');
  assert.equal(bike.title, 'bike');
  const hike = activityToCompletedItem(run({ id: 'h1', sport: 'other', title: 'Watauga County Hiking' }));
  assert.equal(hike.sport, 'other');
  assert.equal(hike.title, 'Watauga County Hiking');
  const none = activityToCompletedItem(run({ id: 'n1', sport: null, title: null }));
  assert.equal(none.sport, 'other');
  assert.equal(none.title, 'Garmin Activity');
});

test('combines manual workouts, completions and synced activities', () => {
  const manual = [{ id: 'w1', title: 'Manual', sport: 'run', date: '2026-02-01', distance_km: 3, duration_minutes: 20 }];
  const planned = [{ id: 'p1', title: 'Planned', sport: 'run', scheduled_date: '2026-02-02', target_distance_km: 4, target_duration_minutes: 25 }];
  const completions = [
    { id: 'c1', planned_workout_id: 'p1', status: 'completed', scheduled_date: '2026-02-02' },
    { id: 'c2', planned_workout_id: 'p1', status: 'skipped' },
  ];
  const acts = [run(), run({ id: 'a2', import_status: 'duplicate' }), run({ id: 'a3', sport: 'bike', distance_m: 20000 })];
  const items = buildCompletedItems(completions, planned, manual, acts);
  assert.deepEqual(items.map(i => i.id), ['w1', 'comp-c1', 'act-a1', 'act-a3']);
  const totalKm = items.reduce((s, w) => s + (w.distance_km || 0), 0);
  assert.equal(totalKm, 3 + 4 + 5 + 20);
});

test('manual-only behavior is unchanged when no activities are passed', () => {
  const manual = [{ id: 'w1', date: '2026-02-01', distance_km: 3 }];
  assert.deepEqual(buildCompletedItems([], [], manual), manual);
  assert.deepEqual(buildCompletedItems([], [], manual, []), manual);
  assert.deepEqual(buildCompletedItems(undefined, undefined, undefined, undefined), []);
});

test('activity linked to an existing manual workout is not double counted', () => {
  const manual = [{ id: 'w1', date: '2026-01-05', distance_km: 5 }];
  const items = buildCompletedItems([], [], manual, [run({ linked_workout_id: 'w1' }), run({ id: 'a9', linked_workout_id: 'missing' })]);
  assert.deepEqual(items.map(i => i.id), ['w1', 'act-a9']);
});

test('a full year of 212 activities is fully included and sums cleanly', () => {
  const acts = Array.from({ length: 212 }, (_, i) => run({
    id: 'y' + i,
    started_at: new Date(Date.UTC(2026, 0, 1 + i, 12)).toISOString(),
    distance_m: 8000,
  }));
  const items = buildCompletedItems([], [], [], acts);
  assert.equal(items.length, 212);
  assert.ok(items.some(i => i.date === '2026-01-01'));
  const total = items.reduce((s, w) => s + w.distance_km, 0);
  assert.equal(total, 1696);
  assert.ok(items.every(i => Number.isFinite(i.distance_km) && Number.isFinite(i.duration_minutes)));
});

test('hook, My Activities and coach Synced Data use the raised limits', () => {
  const hook = fs.readFileSync(new URL('../../hooks/useAthleteStats.js', import.meta.url), 'utf8');
  assert.match(hook, /base44\.entities\.Activity\.filter\(/);
  assert.match(hook, /import_status: 'imported'/);
  assert.match(hook, /catch/);
  const acts = fs.readFileSync(new URL('../../pages/Activities.jsx', import.meta.url), 'utf8');
  assert.match(acts, /Activity\.filter\(\{ user_email: user\?\.email \}, '-started_at', 1000\)/);
  const fn = fs.readFileSync(new URL('../../../base44/functions/getTeamActivities/entry.ts', import.meta.url), 'utf8');
  assert.match(fn, /svc\.Activity\.filter\(query, '-started_at', 1000\)/);
});

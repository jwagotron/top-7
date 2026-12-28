// Unit tests for home dashboard helpers. Synthetic data only.
// Run: node --test src/tests/wearables/dashboard-home.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  toLocalDateStr, addDaysStr, mondayOf, relativeDay,
  selectUpcomingWorkouts, countUpcomingWorkouts, dedupeCompletedItems, attachCompletionPlannedIds,
  weeklyMileageSummary, weeklyTrend, consistencySummary, latestMetric,
  groupTeamUpcoming, teamWeekAdherence, missedAssignments, paceFromSecPerKm,
} from '../../lib/dashboardHome.js';
import { buildCompletedItems } from '../../lib/athleteActivityStats.js';
import { computeReadinessSummary, readinessBand, formatSleep } from '../../lib/readiness.js';

// Sunday Dec 27, 2026 (local)
const TODAY = new Date(2026, 11, 27, 10, 0, 0);

test('date helpers', () => {
  assert.equal(toLocalDateStr(TODAY), '2026-12-27');
  assert.equal(addDaysStr('2026-12-27', 7), '2027-01-03');
  assert.equal(mondayOf('2026-12-27'), '2026-12-21');
  assert.equal(mondayOf('2026-12-21'), '2026-12-21');
  assert.equal(relativeDay('2026-12-28', '2026-12-27'), 'tomorrow');
});

const planned = [
  { id: 'p0', title: 'Past', scheduled_date: '2026-12-26' },
  { id: 'p1', title: 'Easy 5', scheduled_date: '2026-12-27' },
  { id: 'p2', title: 'Tempo', scheduled_date: '2026-12-28' },
  { id: 'p3', title: 'Long run', scheduled_date: '2026-12-30' },
  { id: 'p4', title: 'Done early', scheduled_date: '2026-12-29', status: 'completed' },
  { id: 'p5', title: 'Far', scheduled_date: '2027-01-20' },
];

test('athlete upcoming: today + next 14 days, chronological, keeps today when done', () => {
  const completions = [{ planned_workout_id: 'p1', status: 'completed' }];
  const up = selectUpcomingWorkouts(planned, completions, { today: TODAY });
  assert.deepEqual(up.map(w => w.id), ['p1', 'p2', 'p3']);
  assert.equal(up[0]._done, true);
  assert.equal(countUpcomingWorkouts(planned, completions, { today: TODAY }), 3);
  const limited = selectUpcomingWorkouts(planned, [], { today: TODAY, limit: 2 });
  assert.equal(limited.length, 2);
});

test('dedupe drops completion estimates covered by a synced run that day', () => {
  const comps = [{ id: 'c1', planned_workout_id: 'p1', status: 'completed', scheduled_date: '2026-12-27' }];
  const pw = [{ id: 'p1', title: 'Easy 5', scheduled_date: '2026-12-27', target_distance_km: 8 }];
  const acts = [{ id: 'a1', started_at: '2026-12-27T13:00:00Z', utc_offset_sec: -18000, sport: 'run', distance_m: 8200, import_status: 'imported' }];
  const merged = attachCompletionPlannedIds(buildCompletedItems(comps, pw, [], acts), comps);
  assert.equal(merged.length, 2);
  const deduped = dedupeCompletedItems(merged, acts);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0]._fromActivity, true);
});

test('dedupe keeps completion when no synced run that day', () => {
  const comps = [{ id: 'c1', planned_workout_id: 'p1', status: 'completed', scheduled_date: '2026-12-25' }];
  const pw = [{ id: 'p1', title: 'Easy 5', scheduled_date: '2026-12-25', target_distance_km: 8 }];
  const merged = attachCompletionPlannedIds(buildCompletedItems(comps, pw, [], []), comps);
  assert.equal(dedupeCompletedItems(merged, []).length, 1);
});

test('weekly mileage compares with same span of last week', () => {
  const items = [
    { date: '2026-12-21', distance_km: 10 },
    { date: '2026-12-23', distance_km: 5 },
    { date: '2026-12-26', distance_km: 12 },
    { date: '2026-12-22', distance_km: 6 },
    { date: '2026-12-27', distance_km: 8 },
  ];
  const s = weeklyMileageSummary(items, TODAY);
  assert.equal(s.weekStart, '2026-12-21');
  assert.equal(s.thisWeekKm, 41);
  assert.equal(s.lastWeekToDateKm, 0);
  const items2 = [...items, { date: '2026-12-15', distance_km: 20 }, { date: '2026-12-19', distance_km: 9 }];
  const s2 = weeklyMileageSummary(items2, TODAY);
  assert.equal(s2.lastWeekToDateKm, 29);
  assert.equal(s2.lastWeekKm, 29);
  assert.equal(s2.deltaKm, 12);
});

test('weekly trend returns n weeks oldest first', () => {
  const tr = weeklyTrend([{ date: '2026-12-27', distance_km: 5 }, { date: '2026-12-10', distance_km: 7 }], TODAY, 4);
  assert.equal(tr.length, 4);
  assert.equal(tr[3].current, true);
  assert.equal(tr[3].km, 5);
  assert.equal(tr[1].km, 7);
});

test('consistency counts active days and streak', () => {
  const c = consistencySummary([{ date: '2026-12-26' }, { date: '2026-12-25' }, { date: '2026-12-23' }], TODAY);
  assert.equal(c.streakDays, 2);
  assert.equal(c.activeLast7, 3);
});

test('latest metric ignores future rows', () => {
  const m = latestMetric([{ date: '2026-12-20' }, { date: '2026-12-27' }, { date: '2026-12-29' }], TODAY);
  assert.equal(m.date, '2026-12-27');
});

test('coach upcoming groups per-athlete rows into sessions', () => {
  const rows = [
    { id: 'a', title: 'Tempo', scheduled_date: '2026-12-27', assigned_to: 'x@example.com' },
    { id: 'b', title: 'Tempo', scheduled_date: '2026-12-27', assigned_to: 'y@example.com' },
    { id: 'c', title: 'Long run', scheduled_date: '2026-12-29', assigned_to: 'x@example.com' },
    { id: 'd', title: 'Old', scheduled_date: '2026-12-20', assigned_to: 'x@example.com' },
  ];
  const g = groupTeamUpcoming(rows, [{ planned_workout_id: 'a', status: 'completed' }], { today: TODAY });
  assert.equal(g.length, 2);
  assert.equal(g[0].athleteCount, 2);
  assert.equal(g[0].completed, 1);
});

test('team adherence only counts assignments due so far', () => {
  const rows = [
    { id: 'a', scheduled_date: '2026-12-22' },
    { id: 'b', scheduled_date: '2026-12-24' },
    { id: 'c', scheduled_date: '2026-12-27' },
    { id: 'd', scheduled_date: '2026-12-27' },
  ];
  const a = teamWeekAdherence(rows, [{ planned_workout_id: 'a', status: 'completed' }], TODAY);
  assert.equal(a.due, 4);
  assert.equal(a.completed, 1);
  assert.equal(a.rate, 25);
  const missed = missedAssignments(rows, [{ planned_workout_id: 'a', status: 'completed' }], { today: TODAY });
  assert.deepEqual(missed.map(w => w.id), ['b']);
});

test('pace formatting', () => {
  assert.equal(paceFromSecPerKm(300, 'km'), '5:00');
  assert.equal(paceFromSecPerKm(300, 'mi'), '8:03');
  assert.equal(paceFromSecPerKm(0, 'mi'), null);
});

test('readiness mirrors backend formula', () => {
  const r = computeReadinessSummary({ sleep_score: 80, body_battery: 70, stress_score: 30, hrv_ms: 60, resting_hr: 50 });
  assert.equal(r.label, 'Top 7 Readiness');
  assert.ok(r.score > 60 && r.score <= 100);
  assert.equal(computeReadinessSummary({}), null);
  assert.equal(readinessBand(85).tone, 'good');
  assert.equal(formatSleep(7.5 * 3600), '7h 30m');
});

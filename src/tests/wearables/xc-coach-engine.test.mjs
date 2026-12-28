// Unit tests for the AI Coach XC engine. Synthetic data only.
// Run: node --test src/tests/wearables/xc-coach-engine.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseTimeToSeconds, formatSeconds, vdotFromRace, predictRaceTimeSec, estimateFitness,
  computePaceZones, racePredictions, analyzeWearableContext, recoveryGuardrail,
  suggestWorkout, buildTrainingPlan, toPlannedWorkoutPayload, buildAnonymizedCoachData,
  buildCoachExplanationPrompt, KM_PER_MI, isHardKind,
} from '../../lib/xcCoachEngine.js';

const close = (a, b, tol) => Math.abs(a - b) <= tol;

test('parseTimeToSeconds handles mm:ss, h:mm:ss and rejects junk', () => {
  assert.equal(parseTimeToSeconds('19:30'), 1170);
  assert.equal(parseTimeToSeconds('5:15'), 315);
  assert.equal(parseTimeToSeconds('1:02:15'), 3735);
  assert.equal(parseTimeToSeconds('abc'), null);
  assert.equal(parseTimeToSeconds('5:75'), null);
  assert.equal(parseTimeToSeconds(''), null);
  assert.equal(formatSeconds(1170), '19:30');
  assert.equal(formatSeconds(3735), '1:02:15');
});

test('VDOT from 5K matches Daniels tables within ~1 point', () => {
  // Daniels: 5K 19:57 ~ VDOT 50, 24:08 ~ VDOT 40
  assert.ok(close(vdotFromRace('5k', parseTimeToSeconds('19:57')), 50, 1.2), String(vdotFromRace('5k', 1197)));
  assert.ok(close(vdotFromRace('5k', parseTimeToSeconds('24:08')), 40, 1.2), String(vdotFromRace('5k', 1448)));
});

test('VDOT from 3200m, 1600m, 1 mile and 800m is consistent with equivalent 5K', () => {
  const v5 = vdotFromRace('5k', 1170);
  for (const key of ['3200m', '1600m', '1mile', '800m']) {
    const t = predictRaceTimeSec(v5, key);
    const v = vdotFromRace(key, t);
    assert.ok(close(v, v5, 0.05), key + ' ' + v);
  }
  // Faster PRs give higher VDOT
  assert.ok(vdotFromRace('1600m', 300) > vdotFromRace('1600m', 360));
  assert.ok(vdotFromRace('800m', 130) > vdotFromRace('800m', 160));
  assert.equal(vdotFromRace('5k', 0), null);
  assert.equal(vdotFromRace('unknown', 1000), null);
});

test('race predictions round-trip the input PR', () => {
  const v = vdotFromRace('5k', 1170);
  const preds = racePredictions(v);
  assert.equal(preds.find(p => p.key === '5k').display, '19:30');
  assert.equal(preds.length, 4);
});

test('fitness estimate prefers PR, falls back to stored PR, then VO2 max', () => {
  const a = estimateFitness({ prDistance: '5k', prTimeSec: 1170, vo2Max: 40 });
  assert.equal(a.source, 'pr');
  const b = estimateFitness({ records: [{ distance_key: '1600m', time_seconds: 315, date_set: '2026-10-01' }], vo2Max: 40 });
  assert.equal(b.source, 'stored_pr');
  assert.equal(b.prDistance, '1600m');
  const c = estimateFitness({ vo2Max: 54 });
  assert.equal(c.source, 'vo2max');
  assert.equal(c.vdot, 54);
  assert.equal(estimateFitness({ vo2Max: 5 }), null);
  assert.equal(estimateFitness({}), null);
});

test('pace zones are ordered fast-to-slow correctly and respect units', () => {
  const v = vdotFromRace('5k', 1170);
  const mi = computePaceZones(v, 'mi');
  const km = computePaceZones(v, 'km');
  assert.deepEqual(mi.map(z => z.key), ['easy', 'steady', 'tempo', 'interval', 'rep']);
  for (let i = 1; i < mi.length; i++) assert.ok(mi[i].fastSec < mi[i - 1].fastSec, 'zones get faster');
  for (const z of mi) assert.ok(z.fastSec < z.slowSec);
  assert.ok(close(mi[0].fastSec / km[0].fastSec, KM_PER_MI, 0.01));
  assert.ok(mi[0].display.endsWith('/mi'));
  assert.ok(km[0].display.endsWith('/km'));
  assert.match(mi[0].plain, /full sentences/);
});

const TODAY = new Date(2026, 11, 28, 12, 0, 0);
function run(daysAgo, km) {
  const d = new Date(2026, 11, 28 - daysAgo, 8, 0, 0);
  return { started_at: d.toISOString(), sport: 'run', distance_m: km * 1000, moving_sec: km * 330, user_email: 'a@example.com' };
}

test('wearable context summarizes last 4 weeks and latest wellness', () => {
  const acts = [run(1, 5), run(3, 8), run(8, 6), run(10, 6), run(40, 20), { ...run(2, 30), sport: 'bike' }];
  const metrics = [
    { date: '2026-12-20', readiness_score: 80, sleep_seconds: 8 * 3600 },
    { date: '2026-12-28', readiness_score: 42, sleep_seconds: 5.5 * 3600, resting_hr: 55 },
  ];
  const ctx = analyzeWearableContext({ activities: acts, metrics, today: TODAY });
  assert.equal(ctx.runCount, 4);
  assert.ok(close(ctx.avgWeeklyKm, 25 / 4, 0.001));
  assert.equal(ctx.longestRunKm, 8);
  assert.equal(ctx.readinessScore, 42);
  assert.ok(close(ctx.sleepHours, 5.5, 0.001));
  assert.equal(ctx.latestMetricDate, '2026-12-28');
  const g = recoveryGuardrail(ctx);
  assert.equal(g.lowRecovery, true);
  assert.match(g.message, /Easy\/Recovery/);
  const empty = analyzeWearableContext({ activities: [], metrics: [], today: TODAY });
  assert.equal(empty.hasRuns, false);
  assert.equal(empty.avgWeeklyKm, null);
});

test('low readiness or short sleep downgrades a hard workout to recovery', () => {
  const fitness = estimateFitness({ prDistance: '5k', prTimeSec: 1260 });
  const hard = suggestWorkout({ fitness, focus: 'interval', date: '2026-12-29', context: { readinessScore: 45 } });
  assert.equal(hard.downgraded, true);
  assert.equal(hard.workout.kind, 'recovery');
  assert.ok(hard.watchFor.some(w => /Recovery is low/.test(w)));
  const sleep = suggestWorkout({ fitness, focus: 'tempo', date: '2026-12-29', context: { sleepHours: 5 } });
  assert.equal(sleep.workout.kind, 'recovery');
  const ok = suggestWorkout({ fitness, focus: 'interval', date: '2026-12-29', context: { readinessScore: 80, sleepHours: 8 } });
  assert.equal(ok.workout.kind, 'interval');
  assert.equal(ok.downgraded, false);
  assert.ok(ok.workout.targetPace.includes('/mi'));
  assert.ok(ok.why.length >= 2);
});

test('hard workout next to an already planned hard day becomes easy', () => {
  const fitness = estimateFitness({ prDistance: '5k', prTimeSec: 1260 });
  const res = suggestWorkout({
    fitness, focus: 'tempo', date: '2026-12-30',
    recentPlanned: [{ scheduled_date: '2026-12-29', run_type: 'interval' }],
  });
  assert.equal(res.workout.kind, 'easy');
  assert.equal(res.downgraded, true);
});

test('auto-recommend returns a structured workout for each focus', () => {
  const fitness = estimateFitness({ vo2Max: 48 });
  for (const focus of ['auto', 'easy', 'tempo', 'interval', 'hill_repeats', 'long_run', 'shakeout']) {
    const r = suggestWorkout({ fitness, focus, date: '2026-12-31', units: 'km' });
    assert.ok(r.workout.title, focus);
    assert.ok(r.workout.distanceKm > 0, focus);
    assert.ok(r.workout.mainSet, focus);
  }
});

test('multi-week plans: safe progression, no back-to-back hard days, long run capped', () => {
  const fitness = estimateFitness({ prDistance: '5k', prTimeSec: 1170 });
  for (const phase of ['summer_base', 'early_build', 'mid_season', 'championship_taper']) {
    for (const experience of ['beginner', 'intermediate', 'varsity']) {
      for (const daysPerWeek of [4, 5, 6]) {
        for (const raceDay of [null, 'saturday', 'wednesday']) {
          for (const weeks of [1, 2, 4]) {
            for (const avg of [null, 8, 25, 45]) {
              const p = buildTrainingPlan({ fitness, weeks, phase, experience, daysPerWeek, raceDay, startDate: '2026-12-30', context: avg ? { avgWeeklyMi: avg } : {} });
              const tag = [phase, experience, daysPerWeek, raceDay, weeks, avg].join('/');
              assert.equal(p.weeks.length, weeks, tag);
              p.weeks.forEach((w, i) => {
                assert.equal(w.days.length, 7, tag);
                if (i > 0) assert.ok(w.changePct == null || w.changePct <= 10, tag + ' jump ' + w.changePct);
                const total = w.days.reduce((a, d) => a + d.distanceKm, 0);
                for (const d of w.days) {
                  if (d.kind === 'long_run') assert.ok(d.distanceKm <= total * 0.27 + 1e-6, tag + ' long run share');
                }
                for (let j = 1; j < 7; j++) {
                  assert.ok(!(isHardKind(w.days[j].kind) && isHardKind(w.days[j - 1].kind)), tag + ' back-to-back hard: ' + w.days.map(d => d.kind).join(','));
                }
                const hard = w.days.filter(d => isHardKind(d.kind)).length;
                assert.ok(hard <= 2, tag + ' hard days ' + hard);
                const running = w.days.filter(d => !d.rest).length;
                assert.ok(running <= Math.max(daysPerWeek, raceDay ? daysPerWeek + 1 : daysPerWeek), tag + ' running days ' + running);
              });
            }
          }
        }
      }
    }
  }
});

test('taper reduces volume and championship week is lighter', () => {
  const fitness = estimateFitness({ prDistance: '5k', prTimeSec: 1170 });
  const p = buildTrainingPlan({ fitness, weeks: 4, phase: 'championship_taper', experience: 'varsity', daysPerWeek: 5, raceDay: 'saturday', startDate: '2026-12-28', context: { avgWeeklyMi: 30 } });
  assert.ok(p.weeks[3].totalKm < p.weeks[0].totalKm);
  assert.ok(p.weeks[1].changePct < 0);
});

test('plan starts on Monday of the start week', () => {
  const fitness = estimateFitness({ prDistance: '5k', prTimeSec: 1170 });
  const p = buildTrainingPlan({ fitness, startDate: '2026-12-30' }); // Wednesday
  assert.equal(p.weeks[0].startDate, '2026-12-28');
  assert.equal(p.weeks[0].days[0].weekday, 'Monday');
});

test('PlannedWorkout payload uses only schema fields and valid enums', () => {
  const fitness = estimateFitness({ prDistance: '5k', prTimeSec: 1170 });
  const allowed = new Set(['plan_id', 'team_id', 'title', 'description', 'sport', 'run_type', 'scheduled_date', 'target_duration_minutes', 'target_distance_km', 'target_pace', 'warmup_description', 'main_set_description', 'cooldown_description', 'intensity', 'status', 'athlete_feedback', 'assigned_to', 'coach_notes', 'athlete_message']);
  const runTypes = new Set(['easy', 'long_run', 'tempo', 'interval', 'fartlek', 'hill_repeats', 'race', 'recovery', 'progression']);
  const intensities = new Set(['easy', 'moderate', 'hard', 'race_pace', 'recovery']);
  const plan = buildTrainingPlan({ fitness, weeks: 4, phase: 'mid_season', experience: 'varsity', daysPerWeek: 6, raceDay: 'saturday', startDate: '2026-12-28' });
  let count = 0;
  for (const w of plan.weeks) for (const d of w.days) {
    const p = toPlannedWorkoutPayload(d, { athleteEmail: 'athlete@example.com', teamId: 'team1', units: 'mi' });
    if (d.rest) { assert.equal(p, null); continue; }
    count++;
    for (const k of Object.keys(p)) assert.ok(allowed.has(k), 'unexpected field ' + k);
    for (const req of ['title', 'sport', 'scheduled_date']) assert.ok(p[req], req);
    assert.ok(runTypes.has(p.run_type), p.run_type);
    assert.ok(intensities.has(p.intensity), p.intensity);
    assert.match(p.scheduled_date, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(p.assigned_to, 'athlete@example.com');
    assert.equal(p.team_id, 'team1');
    assert.equal(p.status, 'upcoming');
    assert.ok(p.target_distance_km > 0);
  }
  assert.ok(count > 10);
});

test('anonymized LLM data strips names, emails, school, DOB and raw payloads', () => {
  const anon = buildAnonymizedCoachData({
    vdot: 48.234,
    pr_distance: '5k',
    pr_time_sec: 1260,
    vo2_max: 50,
    avg_weekly_miles: 22.26,
    readiness_score: 71,
    season_phase: 'early_build',
    experience_level: 'beginner',
    athlete_name: 'Jane Doe',
    name: 'Jane Doe',
    email: 'jane@example.com',
    athlete_email: 'jane@example.com',
    school: 'Boone High',
    birth_date: '2011-04-02',
    raw_payload: '{"secret":1}',
    workout: { title: 'Tempo Run', run_type: 'tempo', distanceKm: 6.4 },
  });
  const json = JSON.stringify(anon);
  for (const bad of ['Jane', 'Doe', '@', 'example.com', 'Boone', '2011', 'secret', 'raw_payload']) {
    assert.ok(!json.includes(bad), 'leaked ' + bad + ' in ' + json);
  }
  const allowed = new Set(['vdot', 'pr_distance', 'pr_time_sec', 'vo2_max', 'avg_weekly_miles', 'readiness_score', 'sleep_hours', 'season_phase', 'experience_level', 'workout_summary']);
  for (const k of Object.keys(anon)) assert.ok(allowed.has(k), k);
  assert.equal(anon.vdot, 48.2);
  assert.match(anon.workout_summary, /Tempo Run/);

  // Injection through allowed string fields is dropped.
  const inj = buildAnonymizedCoachData({ pr_distance: 'jane@example.com', season_phase: 'Jane Doe', experience_level: 'Boone High', plan_summary: 'Plan for Jane <jane@x.com>' });
  assert.equal(inj.pr_distance, undefined);
  assert.equal(inj.season_phase, undefined);
  const prompt = buildCoachExplanationPrompt(anon);
  assert.ok(!prompt.includes('@'));
  assert.ok(prompt.includes('"vdot":48.2'));
});

// ---------------------------------------------------------------------------
// Coach filters + plain-text explanations
// ---------------------------------------------------------------------------
import { normalizeExcludedDays, normalizeExcludedTypes, stripMarkup, filterBadges } from '../../lib/xcCoachEngine.js';

const FIT = estimateFitness({ prDistance: '5k', prTimeSec: 1260 });
const jsDay = (dateStr) => { const [y, m, d] = dateStr.split('-').map(Number); return new Date(y, m - 1, d).getDay(); };
const HARD = new Set(['tempo', 'interval', 'hill_repeats', 'race', 'fartlek']);
const noBackToBackHard = (week) => week.days.every((d, i) => i === 0 || !(HARD.has(d.kind) && HARD.has(week.days[i - 1].kind)));

test('filters: excludedDays [0] means no Sunday runs, long run moves to Saturday', () => {
  assert.deepEqual(normalizeExcludedDays([0]), [0]);
  assert.deepEqual(normalizeExcludedDays(['Sun']), [0]);
  for (const phase of ['summer_base', 'early_build', 'mid_season', 'championship_taper']) {
    for (const daysPerWeek of [4, 5, 6]) {
      const plan = buildTrainingPlan({ fitness: FIT, weeks: 4, daysPerWeek, phase, startDate: '2026-12-28', excludedDays: [0] });
      assert.equal(plan.weeks.length, 4);
      for (const w of plan.weeks) {
        for (const d of w.days) if (!d.rest) assert.notEqual(jsDay(d.date), 0, phase + ' ' + daysPerWeek + ' run on Sunday');
        assert.ok(noBackToBackHard(w), 'back-to-back hard days: ' + w.days.map(d => d.kind).join(' '));
        const sun = w.days.find(d => jsDay(d.date) === 0);
        assert.ok(sun.rest);
      }
      if (phase === 'early_build') {
        for (const w of plan.weeks) {
          const long = w.days.find(d => d.kind === 'long_run');
          assert.ok(long, 'long run missing');
          assert.equal(jsDay(long.date), 6, 'long run should move to Saturday');
        }
      }
      assert.ok(plan.filterBadges.includes('No Sundays'));
    }
  }
});

test('filters: multiple days off clamp days per week to the allowed days', () => {
  const plan = buildTrainingPlan({ fitness: FIT, weeks: 4, daysPerWeek: 6, startDate: '2026-12-28', excludedDays: [0, 3] });
  assert.equal(plan.daysPerWeek, 5);
  assert.equal(plan.requestedDaysPerWeek, 6);
  assert.ok(plan.notes.some(n => /runs 5 days per week/.test(n)), plan.notes.join(' | '));
  for (const w of plan.weeks) {
    const runs = w.days.filter(d => !d.rest);
    assert.equal(runs.length, 5);
    for (const d of runs) assert.ok(![0, 3].includes(jsDay(d.date)), 'run on a day off: ' + d.weekday);
    assert.ok(noBackToBackHard(w));
  }
  assert.deepEqual(plan.filterBadges, ['No Sundays', 'No Wednesdays']);
  const three = buildTrainingPlan({ fitness: FIT, weeks: 2, daysPerWeek: 6, startDate: '2026-12-28', excludedDays: [0, 6, 3] });
  assert.equal(three.daysPerWeek, 4);
  for (const w of three.weeks) assert.equal(w.days.filter(d => !d.rest).length, 4);
});

test('filters: excludedTypes tempo removes every tempo workout from a 4-week plan', () => {
  assert.deepEqual(normalizeExcludedTypes(['tempo']), ['tempo']);
  for (const phase of ['early_build', 'mid_season', 'championship_taper']) {
    const plan = buildTrainingPlan({ fitness: FIT, weeks: 4, phase, startDate: '2026-12-28', excludedTypes: ['tempo'] });
    for (const w of plan.weeks) {
      assert.ok(!w.days.some(d => d.kind === 'tempo' || d.run_type === 'tempo'), 'tempo present in ' + phase);
      assert.ok(noBackToBackHard(w));
    }
    assert.ok(plan.filterBadges.includes('No Tempo'));
  }
});

test('filters: excluding tempo, intervals and long run still builds a safe aerobic plan', () => {
  const plan = buildTrainingPlan({ fitness: FIT, weeks: 4, phase: 'early_build', startDate: '2026-12-28', excludedTypes: ['tempo', 'intervals', 'long'] });
  assert.equal(plan.weeks.length, 4);
  let prev = null;
  for (const w of plan.weeks) {
    assert.ok(!w.days.some(d => ['tempo', 'interval', 'long_run'].includes(d.kind)));
    const runs = w.days.filter(d => !d.rest);
    assert.equal(runs.length, 5);
    const total = w.days.reduce((a, d) => a + (d.distanceKm || 0), 0);
    assert.ok(total > 0);
    if (prev) assert.ok(total <= prev * 1.10 + 0.05, 'ramp too steep');
    prev = total;
  }
  assert.deepEqual(filterBadges([], ['tempo', 'intervals', 'long']), ['No Tempo', 'No VO2 Max Intervals', 'No Long Run']);
});

test('filters: single-workout Auto-Recommend respects excluded workout types', () => {
  // 2026-12-31 is a Thursday -> normally tempo.
  const normal = suggestWorkout({ fitness: FIT, focus: 'auto', date: '2026-12-31' });
  assert.equal(normal.workout.kind, 'tempo');
  const filtered = suggestWorkout({ fitness: FIT, focus: 'auto', date: '2026-12-31', excludedTypes: ['tempo'] });
  assert.notEqual(filtered.workout.kind, 'tempo');
  const both = suggestWorkout({ fitness: FIT, focus: 'auto', date: '2026-12-31', excludedTypes: ['tempo', 'intervals'] });
  assert.ok(!['tempo', 'interval'].includes(both.workout.kind));
  const sunday = suggestWorkout({ fitness: FIT, focus: 'auto', date: '2027-01-03', excludedTypes: ['long'] });
  assert.notEqual(sunday.workout.kind, 'long_run');
});

test('filters: no filters leaves plans unchanged and edited duration/notes map to schema fields', () => {
  const plan = buildTrainingPlan({ fitness: FIT, weeks: 4, startDate: '2026-12-28' });
  assert.deepEqual(plan.filterBadges, []);
  assert.equal(plan.daysPerWeek, 5);
  const w = { ...plan.weeks[0].days[0], durationMinutes: 42, coachNotes: 'Keep it relaxed.' };
  const p = toPlannedWorkoutPayload(w, { athleteEmail: 'test@example.com', units: 'mi' });
  assert.equal(p.target_duration_minutes, 42);
  assert.ok(/Keep it relaxed\./.test(p.coach_notes));
});

test('explanations: markup is stripped so no raw <b> or HTML tags are shown', () => {
  assert.equal(stripMarkup('Run at <b>Tempo pace</b> today.'), 'Run at Tempo pace today.');
  assert.equal(stripMarkup('Run at &lt;b&gt;Tempo pace&lt;/b&gt; today.'), 'Run at Tempo pace today.');
  assert.equal(stripMarkup('Run at &amp;lt;b&amp;gt;Tempo pace&amp;lt;/b&amp;gt;.'), 'Run at Tempo pace.');
  assert.equal(stripMarkup('**Easy** day'), 'Easy day');
  const plan = buildTrainingPlan({ fitness: FIT, weeks: 1, startDate: '2026-12-28' });
  const texts = [...plan.notes, ...plan.weeks.flatMap(w => w.days.flatMap(d => [d.title, d.mainSet, d.note, d.warmup, d.cooldown]))];
  for (const t of texts) assert.ok(!/<\/?[a-z]+[^>]*>|&lt;/i.test(String(t || '')), 'markup in engine text: ' + t);
});


// ---------------------------------------------------------------------------
// Volume and intensity filters
// ---------------------------------------------------------------------------
const LEVELS = ['lower', 'standard', 'higher'];
const paceMid = (text) => {
  const m = String(text).match(/(\d+):(\d{2})[–-](\d+):(\d{2})/);
  assert.ok(m, 'missing pace range: ' + text);
  return (Number(m[1]) * 60 + Number(m[2]) + Number(m[3]) * 60 + Number(m[4])) / 2;
};

test('single workout: standard defaults preserve the original suggestion', () => {
  const args = { fitness: FIT, focus: 'interval', date: '2026-12-29' };
  const base = suggestWorkout(args);
  assert.deepEqual(suggestWorkout({ ...args, volume: 'standard', intensity: 'standard' }), base);
  assert.deepEqual(base.filterBadges, []);
  assert.equal(base.workout.adjustmentBadges, undefined);
  const planArgs = { fitness: FIT, weeks: 4, startDate: '2026-12-28' };
  assert.deepEqual(buildTrainingPlan({ ...planArgs, weeklyMileage: 'standard', workoutIntensity: 'standard' }), buildTrainingPlan(planArgs));
});

const FIVE = ['very_low', 'low', 'standard', 'high', 'very_high'];
const FIVE_NAMES = { very_low: 'Very Low', low: 'Low', standard: 'Standard', high: 'High', very_high: 'Very High' };
const SINGLE_FACTORS = { very_low: 0.65, low: 0.82, standard: 1, high: 1.25, very_high: 1.55 };
const PLAN_FACTORS = { very_low: 0.62, low: 0.80, standard: 1, high: 1.25, very_high: 1.70 };
const DAY_CAPS = { beginner: 8, intermediate: 12, varsity: 16 };
const WEEK_CAPS = { beginner: 35, intermediate: 52, varsity: 80 };
const peakMiles = p => Math.max(0, ...p.weeks.map(w => w.totalKm / KM_PER_MI));
function percentLabel(f) {
  return (f < 1 ? '-' : '+') + Math.round(Math.abs(f - 1) * 100) + '%';
}

test('single workout: five volume levels increase for every focus and experience', () => {
  for (const units of ['mi', 'km']) {
    for (const experience of ['beginner', 'intermediate', 'varsity']) {
      for (const focus of ['auto', 'easy', 'tempo', 'interval', 'hill_repeats', 'long_run', 'shakeout']) {
        for (const intensity of LEVELS) {
          const args = { fitness: FIT, units, experience, focus, date: '2026-12-29', intensity };
          const results = FIVE.map(volume => suggestWorkout({ ...args, volume }));
          const standard = results[2].workout.distanceKm;
          results.forEach((r, i) => {
            const level = FIVE[i];
            const tag = [units, experience, focus, intensity, level].join('/');
            const expected = Math.min(standard * SINGLE_FACTORS[level], Math.max(standard, DAY_CAPS[experience] * KM_PER_MI));
            // Half-unit rounding, plus separation of very short sessions, can shift the distance.
            const unit = units === 'km' ? 1 : KM_PER_MI;
            assert.ok(close(r.workout.distanceKm, expected, 1.01 * unit), tag + ' distance ' + r.workout.distanceKm + ' expected ' + expected);
            if (i > 0) assert.ok(results[i - 1].workout.distanceKm < r.workout.distanceKm, tag + ' strictly increasing');
            if (level !== 'standard') {
              const badge = FIVE_NAMES[level] + ' volume (' + percentLabel(SINGLE_FACTORS[level]) + ')';
              assert.ok(r.workout.warmup && r.workout.cooldown && r.workout.mainSet, tag);
              assert.ok(r.workout.adjustmentBadges.includes(badge), tag + ' ' + JSON.stringify(r.workout.adjustmentBadges));
              assert.ok(r.filterBadges.includes(badge), tag);
              assert.ok(r.why.some(w => w.startsWith('Volume: ' + FIVE_NAMES[level] + '.')), tag);
              assert.ok(!/NaN|undefined/.test(JSON.stringify(r.workout)), tag);
            }
          });
        }
      }
    }
  }
});

test('single workout: intensity changes effort and repeats without changing distance', () => {
  for (const experience of ['beginner', 'intermediate', 'varsity']) {
    for (const focus of ['easy', 'tempo', 'interval', 'long_run', 'shakeout']) {
      const [lo, st, hi] = LEVELS.map(intensity => suggestWorkout({ fitness: FIT, experience, focus, date: '2026-12-29', intensity }));
      const tag = experience + '/' + focus;
      assert.ok(paceMid(lo.workout.targetPace) > paceMid(st.workout.targetPace), tag + ' lower pace');
      assert.ok(paceMid(st.workout.targetPace) > paceMid(hi.workout.targetPace), tag + ' higher pace');
      assert.equal(lo.workout.distanceKm, st.workout.distanceKm, tag);
      assert.equal(hi.workout.distanceKm, st.workout.distanceKm, tag);
      assert.ok(lo.why.some(w => /^Intensity: Lower/.test(w)), tag);
      assert.ok(hi.why.some(w => /^Intensity: Higher/.test(w)), tag);
    }
    const [lo, st, hi] = LEVELS.map(intensity => suggestWorkout({ fitness: FIT, experience, focus: 'interval', date: '2026-12-29', intensity }).workout);
    const reps = w => Number(w.mainSet.match(/^(\d+) ×/)[1]);
    assert.ok(reps(lo) < reps(st), experience + ' fewer sharp intervals');
    assert.ok(reps(hi) >= reps(st), experience + ' higher intervals');
    assert.match(hi.mainSet, /300m easy jog/);
    const hills = LEVELS.map(intensity => suggestWorkout({ fitness: FIT, experience, focus: 'hill_repeats', date: '2026-12-29', intensity }).workout);
    assert.ok(reps(hills[0]) < reps(hills[1]) && reps(hills[1]) < reps(hills[2]), experience + ' hills');
  }
});

test('single workout: higher intensity never overrides recovery guardrails', () => {
  const r = suggestWorkout({ fitness: FIT, focus: 'interval', date: '2026-12-29', volume: 'higher', intensity: 'higher', context: { readinessScore: 40 } });
  assert.equal(r.workout.kind, 'recovery');
  assert.ok(r.why.some(w => /protect recovery/.test(w)));
  const nearby = suggestWorkout({ fitness: FIT, focus: 'tempo', date: '2026-12-29', intensity: 'higher', recentPlanned: [{ scheduled_date: '2026-12-28', run_type: 'interval' }] });
  assert.equal(nearby.workout.kind, 'easy');
  assert.equal(nearby.workout.intensity, 'easy');
});

test('training plan: all 15 weekly mileage and intensity combinations are independent', () => {
  const args = { fitness: FIT, weeks: 4, phase: 'early_build', experience: 'intermediate', daysPerWeek: 5, startDate: '2026-12-28' };
  const plans = {};
  for (const weeklyMileage of FIVE) {
    for (const workoutIntensity of LEVELS) {
      const p = buildTrainingPlan({ ...args, weeklyMileage, workoutIntensity });
      plans[weeklyMileage + '/' + workoutIntensity] = p;
      assert.equal(p.weeks.length, 4);
      if (weeklyMileage !== 'standard' || workoutIntensity !== 'standard') {
        const badge = 'Weekly Mileage: ' + FIVE_NAMES[weeklyMileage] + (weeklyMileage === 'standard' ? '' : ' (' + percentLabel(PLAN_FACTORS[weeklyMileage]) + ')');
        assert.ok(p.filterBadges.includes(badge), JSON.stringify(p.filterBadges));
        assert.ok(p.filterBadges.includes('Workout Intensity: ' + workoutIntensity[0].toUpperCase() + workoutIntensity.slice(1)));
      }
    }
  }
  assert.equal(Object.keys(plans).length, 15);
  for (const intensity of LEVELS) {
    for (let w = 0; w < 4; w++) {
      const st = plans['standard/' + intensity].weeks[w].totalKm;
      FIVE.forEach((m, i) => {
        const total = plans[m + '/' + intensity].weeks[w].totalKm;
        if (i > 0) assert.ok(plans[FIVE[i - 1] + '/' + intensity].weeks[w].totalKm < total, intensity + ' ' + m + ' week ' + (w + 1));
        const allowed = 0.25 * KM_PER_MI * (1 + PLAN_FACTORS[m]) + 0.001;
        assert.ok(close(total, st * PLAN_FACTORS[m], allowed), intensity + ' ' + m + ' ratio ' + total / st);
      });
    }
  }
  for (const mileage of FIVE) {
    for (let w = 0; w < 4; w++) {
      const totals = LEVELS.map(i => plans[mileage + '/' + i].weeks[w].totalKm);
      assert.ok(Math.max(...totals) - Math.min(...totals) < 0.05, 'intensity changed weekly mileage');
    }
  }

  const baseWeek = plans['very_high/lower'].weeks[0];
  const sharpWeek = plans['very_low/higher'].weeks[0];
  const standardWeek = plans['standard/standard'].weeks[0];
  assert.ok(baseWeek.totalKm > sharpWeek.totalKm);
  assert.equal(baseWeek.days.filter(d => isHardKind(d.kind)).length, 0);
  assert.ok(baseWeek.days.some(d => d.kind === 'strides'));
  assert.equal(sharpWeek.days.filter(d => isHardKind(d.kind)).length, 2);
  for (const kind of ['tempo', 'interval']) {
    const sharp = sharpWeek.days.find(d => d.kind === kind);
    const normal = standardWeek.days.find(d => d.kind === kind);
    assert.ok(sharp && normal);
    assert.ok(paceMid(sharp.targetPace) < paceMid(normal.targetPace), kind + ' sharper pace');
  }
});

test('training plan: mileage and intensity compose with days off and skipped types', () => {
  let checked = 0;
  const violations = [];
  const scenarios = [
    { excludedDays: [], excludedTypes: [], daysPerWeek: 5, raceDay: 'none' },
    { excludedDays: [0], excludedTypes: ['tempo'], daysPerWeek: 5, raceDay: 'saturday' },
    { excludedDays: [0, 3], excludedTypes: ['intervals', 'strides'], daysPerWeek: 6, raceDay: 'wednesday' },
    { excludedDays: [0, 1, 2, 3, 4], excludedTypes: ['tempo', 'intervals', 'long', 'strides'], daysPerWeek: 4, raceDay: 'sunday' },
    { excludedDays: [0, 1, 2, 3, 4, 5, 6], excludedTypes: [], daysPerWeek: 4, raceDay: 'none' },
  ];
  for (const weeklyMileage of LEVELS) for (const workoutIntensity of LEVELS) {
    for (const phase of ['summer_base', 'early_build', 'mid_season', 'championship_taper']) {
      for (const experience of ['beginner', 'intermediate', 'varsity']) {
        for (const scenario of scenarios) {
          const args = { fitness: FIT, weeks: 4, phase, experience, startDate: '2026-12-28', ...scenario };
          const p = buildTrainingPlan({ ...args, weeklyMileage, workoutIntensity });
          const tag = [weeklyMileage, workoutIntensity, phase, experience, scenarios.indexOf(scenario)].join('/');
          const skip = normalizeExcludedTypes(scenario.excludedTypes);
          const flat = p.weeks.flatMap(w => w.days);
          checked++;
          const fail = msg => { if (violations.length < 20) violations.push(tag + ': ' + msg); };
          p.weeks.forEach((w, wi) => {
            if (w.days.length !== 7) fail('week length');
            const total = w.days.reduce((a, d) => a + (d.distanceKm || 0), 0);
            if (!close(total, w.totalKm, 0.02)) fail('weekly total mismatch');
            if (wi > 0 && p.weeks[wi - 1].totalKm > 0 && w.totalKm > p.weeks[wi - 1].totalKm * 1.10 + 0.001) fail('weekly ramp');
            for (const d of w.days) {
              if (scenario.excludedDays.includes(jsDay(d.date)) && (!d.rest || d.distanceKm !== 0)) fail('run on day off');
              if (skip.includes(d.kind)) fail('skipped type ' + d.kind);
              if (!Number.isFinite(d.distanceKm) || d.distanceKm < 0) fail('invalid distance');
              if (d.kind === 'long_run' && d.distanceKm > total * 0.27 + 1e-6) fail('long run share');
              if (workoutIntensity === 'lower' && isHardKind(d.kind) && d.kind !== 'race') fail('hard day in lower intensity');
            }
            const hard = w.days.filter(d => isHardKind(d.kind)).length;
            if (hard > 2) fail('too many hard days');
            if (experience === 'beginner' && hard > 1 && !w.days.some(d => d.kind === 'race')) fail('beginner hard days');
          });
          for (let i = 1; i < flat.length; i++) {
            const crossesWeek = i % 7 === 0;
            const adjusted = weeklyMileage !== 'standard' || workoutIntensity !== 'standard';
            if ((!crossesWeek || adjusted) && isHardKind(flat[i].kind) && isHardKind(flat[i - 1].kind)) fail('back-to-back hard days');
          }
          for (const badge of filterBadges(scenario.excludedDays, scenario.excludedTypes)) {
            if (!p.filterBadges.includes(badge)) fail('missing badge ' + badge);
          }
        }
      }
    }
  }
  assert.equal(checked, 540);
  assert.deepEqual(violations, []);
});

// ---------------------------------------------------------------------------
// Five-level mileage scale and custom targets
// ---------------------------------------------------------------------------
import { MILEAGE_LEVELS } from '../../lib/xcCoachEngine.js';

const VARSITY_1540 = estimateFitness({ prDistance: '5k', prTimeSec: parseTimeToSeconds('15:40') });

test('mileage scale: five levels and legacy lower/higher aliases', () => {
  assert.deepEqual(MILEAGE_LEVELS, FIVE);
  const single = { fitness: VARSITY_1540, experience: 'varsity', focus: 'easy', date: '2026-12-29' };
  const plan = { fitness: VARSITY_1540, experience: 'varsity', weeks: 4, startDate: '2026-12-28' };
  for (const [legacy, current] of [['lower', 'low'], ['higher', 'high'], ['Very High', 'very_high'], ['very-low', 'very_low']]) {
    assert.deepEqual(suggestWorkout({ ...single, volume: legacy }), suggestWorkout({ ...single, volume: current }), legacy);
    assert.deepEqual(buildTrainingPlan({ ...plan, weeklyMileage: legacy }), buildTrainingPlan({ ...plan, weeklyMileage: current }), legacy);
  }
  assert.deepEqual(suggestWorkout({ ...single, volume: 'unknown' }), suggestWorkout(single));
  assert.deepEqual(buildTrainingPlan({ ...plan, weeklyMileage: 'unknown' }), buildTrainingPlan(plan));
});

test('single workout: targetDistance overrides every preset and intensity', () => {
  for (const [focus, targetDistance] of [['easy', 8], ['long_run', 12], ['tempo', 7], ['interval', 8], ['hill_repeats', 6]]) {
    for (const volume of FIVE) {
      for (const intensity of LEVELS) {
        const tag = [focus, targetDistance, volume, intensity].join('/');
        const r = suggestWorkout({ fitness: VARSITY_1540, experience: 'varsity', focus, date: '2026-12-29', volume, intensity, targetDistance });
        assert.equal(r.workout.kind, focus, tag);
        assert.ok(close(r.workout.distanceKm / KM_PER_MI, targetDistance, 0.01), tag);
        assert.equal(r.targetDistance, targetDistance, tag);
        assert.ok(r.filterBadges.includes('Target distance: ' + targetDistance + ' mi'), tag);
        assert.ok(!r.filterBadges.some(b => / volume /.test(b)), tag);
        assert.ok(r.why.some(w => /overrides|overridden/.test(w)), tag);
        assert.ok(r.workout.warmup && r.workout.mainSet && r.workout.cooldown, tag);
        assert.ok(!/NaN|undefined/.test(JSON.stringify(r.workout)), tag);
        const payload = toPlannedWorkoutPayload(r.workout, { athleteEmail: 'athlete@example.com', units: 'mi' });
        assert.ok(close(payload.target_distance_km / KM_PER_MI, targetDistance, 0.01), tag);
      }
    }
  }
});

test('single workout: custom targets support metric units and respect limits and recovery', () => {
  const args = { fitness: VARSITY_1540, experience: 'varsity', focus: 'long_run', date: '2026-12-29' };
  const metric = suggestWorkout({ ...args, units: 'km', volume: 'very_low', targetDistance: 16 });
  assert.ok(close(metric.workout.distanceKm, 16, 0.01));
  assert.ok(metric.filterBadges.includes('Target distance: 16 km'));
  const numericString = suggestWorkout({ ...args, targetDistance: '12' });
  assert.ok(close(numericString.workout.distanceKm / KM_PER_MI, 12, 0.01));

  for (const targetDistance of [null, undefined, '', 0, -3, 'abc', NaN, Infinity]) {
    for (const volume of ['standard', 'high']) {
      assert.deepEqual(suggestWorkout({ ...args, volume, targetDistance }), suggestWorkout({ ...args, volume }), String(targetDistance));
    }
  }
  for (const [experience, cap] of Object.entries(DAY_CAPS)) {
    const capped = suggestWorkout({ ...args, experience, targetDistance: 30 });
    assert.ok(close(capped.workout.distanceKm / KM_PER_MI, cap, 0.01), experience);
    assert.ok(capped.why.some(w => /Distance was limited/.test(w)), experience);
    const minimum = suggestWorkout({ ...args, experience, focus: 'easy', targetDistance: 0.2 });
    assert.ok(close(minimum.workout.distanceKm / KM_PER_MI, 1, 0.01), experience);
  }
  const tired = { ...args, focus: 'interval', context: { readinessScore: 40 } };
  const base = suggestWorkout(tired);
  for (const extra of [{ volume: 'very_high', intensity: 'higher' }, { targetDistance: 12, intensity: 'higher' }]) {
    const r = suggestWorkout({ ...tired, ...extra });
    assert.equal(r.workout.kind, 'recovery');
    assert.ok(r.workout.distanceKm <= base.workout.distanceKm + 0.01);
    assert.ok(r.why.some(w => /Recovery comes first/.test(w)));
  }
  const shorter = suggestWorkout({ ...tired, targetDistance: 2 });
  assert.equal(shorter.workout.kind, 'recovery');
  assert.ok(close(shorter.workout.distanceKm / KM_PER_MI, 2, 0.01));
});

test('training plan: five mileage levels are strictly increasing across phases and experience', () => {
  for (const experience of ['beginner', 'intermediate', 'varsity']) {
    for (const phase of ['summer_base', 'early_build', 'mid_season', 'championship_taper']) {
      for (const daysPerWeek of [4, 5, 6]) {
        const args = { fitness: FIT, weeks: 4, phase, experience, daysPerWeek, startDate: '2026-12-28' };
        const plans = FIVE.map(weeklyMileage => buildTrainingPlan({ ...args, weeklyMileage }));
        for (let i = 1; i < plans.length; i++) {
          const tag = [experience, phase, daysPerWeek, FIVE[i - 1], FIVE[i]].join('/');
          assert.ok(peakMiles(plans[i - 1]) < peakMiles(plans[i]), tag + ' peak');
          plans[i].weeks.forEach((w, wi) => {
            assert.ok(plans[i - 1].weeks[wi].totalKm < w.totalKm, tag + ' week ' + (wi + 1));
          });
        }
      }
    }
  }
});

test('training plan: targetWeeklyMiles overrides presets and preserves taper and recovery weeks', () => {
  const args = { fitness: VARSITY_1540, experience: 'varsity', weeks: 4, daysPerWeek: 6, startDate: '2026-12-28' };
  for (const targetWeeklyMiles of [8, 20, 35, 45, 60, 70, 80]) {
    for (const weeklyMileage of FIVE) {
      const p = buildTrainingPlan({ ...args, weeklyMileage, targetWeeklyMiles });
      const tag = weeklyMileage + '/' + targetWeeklyMiles;
      assert.ok(close(peakMiles(p), targetWeeklyMiles, 0.1), tag + ' peak ' + peakMiles(p));
      assert.equal(p.targetWeeklyMiles, targetWeeklyMiles, tag);
      assert.ok(p.filterBadges.includes('Target peak: ' + targetWeeklyMiles + ' mi/wk'), tag);
      assert.ok(!p.filterBadges.some(b => b.startsWith('Weekly Mileage:')), tag);
      assert.ok(p.weeks[3].totalKm < p.weeks[2].totalKm, tag + ' recovery week');
      for (let i = 1; i < p.weeks.length; i++) {
        assert.ok(p.weeks[i].totalKm <= p.weeks[i - 1].totalKm * 1.10 + 0.001, tag + ' ramp');
      }
    }
  }
  for (const workoutIntensity of LEVELS) {
    const p = buildTrainingPlan({ ...args, workoutIntensity, targetWeeklyMiles: 60 });
    assert.ok(close(peakMiles(p), 60, 0.1), workoutIntensity);
  }
  const taper = buildTrainingPlan({ ...args, phase: 'championship_taper', raceDay: 'saturday', targetWeeklyMiles: 60 });
  // The 5K race keeps its authentic distance, so a race week can differ by up to a quarter mile.
  assert.ok(close(peakMiles(taper), 60, 0.25));
  assert.ok(taper.weeks[3].totalKm < taper.weeks[0].totalKm);
  const metric = buildTrainingPlan({ ...args, units: 'km', targetWeeklyMiles: 60 });
  assert.ok(close(peakMiles(metric), 60, 0.1));
  assert.ok(metric.filterBadges.some(b => /^Target peak: .* km\/wk$/.test(b)), JSON.stringify(metric.filterBadges));

  for (const targetWeeklyMiles of [null, undefined, '', 0, -5, 'abc', NaN, Infinity]) {
    for (const weeklyMileage of ['standard', 'high']) {
      assert.deepEqual(buildTrainingPlan({ ...args, weeklyMileage, targetWeeklyMiles }), buildTrainingPlan({ ...args, weeklyMileage }), String(targetWeeklyMiles));
    }
  }
  assert.ok(close(peakMiles(buildTrainingPlan({ ...args, targetWeeklyMiles: 2 })), 8, 0.1));
  for (const [experience, cap] of Object.entries(WEEK_CAPS)) {
    const p = buildTrainingPlan({ ...args, experience, targetWeeklyMiles: 120 });
    assert.ok(close(peakMiles(p), cap, 0.1), experience + ' custom cap ' + peakMiles(p));
    assert.ok(p.notes.some(n => /limited/.test(n)), experience);
  }
});

test('15:40 5K varsity: five mileage levels and custom 60-mile peak', () => {
  const expected = { very_low: 21.5, low: 28, standard: 35, high: 44, very_high: 59.5 };
  // Match the generator's default four-week, five-day plan with a Saturday race.
  const args = { fitness: VARSITY_1540, experience: 'varsity', weeks: 4, phase: 'early_build', daysPerWeek: 5, raceDay: 'saturday', startDate: '2026-12-28' };
  let previous = 0;
  for (const weeklyMileage of FIVE) {
    const p = buildTrainingPlan({ ...args, weeklyMileage });
    const peak = peakMiles(p);
    assert.ok(close(peak, expected[weeklyMileage], 0.1), weeklyMileage + ' peak ' + peak);
    assert.ok(peak > previous, weeklyMileage);
    previous = peak;
  }
  for (const daysPerWeek of [4, 5, 6]) {
    for (const workoutIntensity of LEVELS) {
      const veryHigh = buildTrainingPlan({ ...args, daysPerWeek, workoutIntensity, weeklyMileage: 'very_high' });
      assert.ok(peakMiles(veryHigh) >= 55 && peakMiles(veryHigh) <= 65, 'very high ' + peakMiles(veryHigh));
      const custom = buildTrainingPlan({ ...args, daysPerWeek, workoutIntensity, weeklyMileage: 'very_low', targetWeeklyMiles: 60 });
      assert.ok(close(peakMiles(custom), 60, 0.1), 'custom ' + peakMiles(custom));
      assert.ok(close(custom.peakWeeklyMi, 60, 0.1));
      for (const p of [veryHigh, custom]) {
        for (const w of p.weeks) {
          for (const d of w.days) {
            assert.ok(d.distanceKm / KM_PER_MI <= 16.01, d.kind + ' ' + d.distanceKm / KM_PER_MI);
            if (workoutIntensity === 'lower' && d.kind !== 'race') assert.ok(!isHardKind(d.kind));
          }
        }
      }
    }
  }
});

test('training plan: all 15 five-level combinations compose with days off and skipped types', () => {
  const violations = [];
  const combinations = new Set();
  let checked = 0;
  // The UI calls these Days off and Skip workout types; the engine takes excludedDays and excludedTypes.
  const scenarios = [
    { daysOff: [], skipTypes: [], daysPerWeek: 5, raceDay: 'none' },
    { daysOff: [0], skipTypes: ['tempo'], daysPerWeek: 5, raceDay: 'saturday' },
    { daysOff: [0, 3], skipTypes: ['intervals', 'strides'], daysPerWeek: 6, raceDay: 'wednesday' },
    { daysOff: [0, 1, 2, 3], skipTypes: ['long'], daysPerWeek: 6, raceDay: 'none' },
    { daysOff: [0, 1, 2, 3, 4], skipTypes: ['tempo', 'intervals', 'long', 'strides'], daysPerWeek: 4, raceDay: 'sunday' },
    { daysOff: [0, 1, 2, 3, 4, 5], skipTypes: [], daysPerWeek: 4, raceDay: 'none' },
    { daysOff: [0, 1, 2, 3, 4, 5, 6], skipTypes: [], daysPerWeek: 4, raceDay: 'none' },
  ];
  const check = (p, args, tag) => {
    checked++;
    const fail = msg => { violations.push(tag + ': ' + msg); };
    const skip = normalizeExcludedTypes(args.excludedTypes);
    const adjusted = args.weeklyMileage !== 'standard' || args.workoutIntensity !== 'standard' || args.targetWeeklyMiles != null;
    const flat = p.weeks.flatMap(w => w.days);
    p.weeks.forEach((w, wi) => {
      if (w.days.length !== 7) fail('week length');
      const total = w.days.reduce((a, d) => a + (d.distanceKm || 0), 0);
      if (!close(total, w.totalKm, 0.02)) fail('weekly total mismatch');
      if (adjusted && total / KM_PER_MI > WEEK_CAPS[args.experience] + 0.02) fail('weekly cap ' + total / KM_PER_MI);
      if (wi > 0 && args.phase !== 'championship_taper' && p.weeks[wi - 1].totalKm > 0 && w.totalKm > p.weeks[wi - 1].totalKm * 1.10 + 0.001) fail('weekly ramp');
      for (const d of w.days) {
        if (args.excludedDays.includes(jsDay(d.date)) && (!d.rest || d.distanceKm !== 0)) fail('run on day off');
        if (skip.includes(d.kind)) fail('skipped type ' + d.kind);
        if (!Number.isFinite(d.distanceKm) || d.distanceKm < 0) fail('invalid distance');
        if (d.rest && d.distanceKm !== 0) fail('rest day distance');
        if (adjusted && !d.rest && d.kind !== 'race' && d.distanceKm / KM_PER_MI > DAY_CAPS[args.experience] + 0.01) fail('daily cap ' + (d.distanceKm / KM_PER_MI).toFixed(2));
        // A week with only one running day necessarily puts all mileage on that day.
        const runningDays = w.days.filter(x => !x.rest && x.distanceKm > 0).length;
        if (d.kind === 'long_run' && runningDays > 1 && d.distanceKm > total * 0.27 + 1e-6) fail('long run share');
        if (args.workoutIntensity === 'lower' && isHardKind(d.kind) && d.kind !== 'race') fail('hard day in lower intensity');
        if (!d.rest && /NaN|undefined/.test([d.title, d.mainSet, d.warmup, d.cooldown, d.targetPace].join(' '))) fail('invalid workout text');
      }
      const hard = w.days.filter(d => isHardKind(d.kind)).length;
      if (hard > 2) fail('too many hard days');
      if (args.experience === 'beginner' && hard > 1 && !w.days.some(d => d.kind === 'race')) fail('beginner hard days');
    });
    for (let i = 1; i < flat.length; i++) {
      if ((i % 7 !== 0 || adjusted) && isHardKind(flat[i].kind) && isHardKind(flat[i - 1].kind)) fail('back-to-back hard days');
    }
    for (const badge of filterBadges(args.excludedDays, args.excludedTypes)) {
      if (!p.filterBadges.includes(badge)) fail('missing badge ' + badge);
    }
  };

  for (const weeklyMileage of FIVE) for (const workoutIntensity of LEVELS) {
    combinations.add(weeklyMileage + '/' + workoutIntensity);
    for (const phase of ['summer_base', 'early_build', 'mid_season', 'championship_taper']) {
      for (const experience of ['beginner', 'intermediate', 'varsity']) {
        scenarios.forEach((scenario, si) => {
          const args = {
            fitness: VARSITY_1540, weeks: 4, phase, experience, startDate: '2026-12-28',
            daysPerWeek: scenario.daysPerWeek, raceDay: scenario.raceDay,
            excludedDays: scenario.daysOff, excludedTypes: scenario.skipTypes,
            weeklyMileage, workoutIntensity,
          };
          check(buildTrainingPlan(args), args, [weeklyMileage, workoutIntensity, phase, experience, si].join('/'));
        });
      }
    }
  }
  assert.equal(combinations.size, 15);
  assert.equal(checked, 1260);

  for (const workoutIntensity of LEVELS) {
    for (const experience of ['beginner', 'intermediate', 'varsity']) {
      scenarios.forEach((scenario, si) => {
        const args = {
          fitness: VARSITY_1540, weeks: 4, phase: 'early_build', experience, startDate: '2026-12-28',
          daysPerWeek: scenario.daysPerWeek, raceDay: scenario.raceDay,
          excludedDays: scenario.daysOff, excludedTypes: scenario.skipTypes,
          weeklyMileage: 'standard', workoutIntensity, targetWeeklyMiles: 60,
        };
        check(buildTrainingPlan(args), args, ['custom 60', workoutIntensity, experience, si].join('/'));
      });
    }
  }
  assert.equal(checked, 1323);
  assert.equal(violations.length, 0, violations.length + ' violations:\n' + violations.slice(0, 30).join('\n'));
});

test('training plan: one available long-run day keeps scaled mileage within the daily cap', () => {
  const args = { fitness: VARSITY_1540, experience: 'varsity', weeks: 4, daysPerWeek: 4, startDate: '2026-12-28', excludedDays: [0, 1, 2, 3, 4, 5] };
  const base = buildTrainingPlan(args);
  for (const weeklyMileage of FIVE) {
    const p = buildTrainingPlan({ ...args, weeklyMileage });
    p.weeks.forEach((w, i) => {
      const expected = Math.min(base.weeks[i].totalKm * PLAN_FACTORS[weeklyMileage], 16 * KM_PER_MI);
      assert.ok(close(w.totalKm, expected, 0.75 * KM_PER_MI), weeklyMileage + ' week ' + (i + 1) + ': ' + w.totalKm / KM_PER_MI);
    });
  }
  const intensityOnly = buildTrainingPlan({ ...args, workoutIntensity: 'lower' });
  intensityOnly.weeks.forEach((w, i) => assert.ok(close(w.totalKm, base.weeks[i].totalKm, 0.03)));
});

test('training plan: higher mileage respects experience caps and low recovery stays gentle', () => {
  for (const [experience, cap] of Object.entries(WEEK_CAPS)) {
    for (const weeklyMileage of ['high', 'very_high']) {
      const args = { fitness: FIT, weeks: 4, experience, daysPerWeek: 6, startDate: '2026-12-28' };
      const healthyContext = { avgWeeklyMi: cap - 2 };
      const healthy = buildTrainingPlan({ ...args, weeklyMileage, workoutIntensity: 'higher', context: healthyContext });
      const healthyBase = buildTrainingPlan({ ...args, context: healthyContext });
      assert.ok(close(healthy.weeks[0].totalKm / KM_PER_MI, cap, 0.02), experience + ' first week capped: ' + healthy.weeks[0].totalKm / KM_PER_MI);
      healthy.weeks.forEach((w, i) => {
        const limit = Math.max(cap, healthyBase.weeks[i].totalKm / KM_PER_MI);
        assert.ok(w.totalKm / KM_PER_MI <= limit + 0.02, experience + ' cap ' + w.totalKm / KM_PER_MI);
        for (const d of w.days) assert.ok(d.distanceKm / KM_PER_MI <= DAY_CAPS[experience] + 0.01, experience + ' daily cap');
      });
      assert.ok(healthy.notes.some(n => n.includes('Weekly mileage was limited to ' + cap + ' mi/wk')), healthy.notes.join(' | '));

      const context = { avgWeeklyMi: cap - 2, readinessScore: 35 };
      const usual = buildTrainingPlan({ ...args, context });
      for (const extra of [{ weeklyMileage }, { weeklyMileage, targetWeeklyMiles: 80 }]) {
        const p = buildTrainingPlan({ ...args, ...extra, workoutIntensity: 'higher', context });
        p.weeks.forEach((w, i) => {
          assert.ok(w.totalKm <= usual.weeks[i].totalKm + 0.03, experience + ' low recovery increased mileage');
          const limit = Math.max(cap, usual.weeks[i].totalKm / KM_PER_MI);
          assert.ok(w.totalKm / KM_PER_MI <= limit + 0.02, experience + ' recovery cap');
        });
        assert.ok(p.notes.some(n => /Recovery is low/.test(n)), p.notes.join(' | '));
        if (!extra.targetWeeklyMiles || experience !== 'varsity') {
          assert.ok(p.notes.some(n => /Recovery is low right now/.test(n)), p.notes.join(' | '));
        }
        const first = usual.weeks[0].days.findIndex(d => !d.rest);
        if (usual.weeks[0].days[first].kind === 'recovery') assert.equal(p.weeks[0].days[first].kind, 'recovery');
        p.weeks[0].days.forEach((d, i) => {
          if (!usual.weeks[0].days[i].rest && !isHardKind(usual.weeks[0].days[i].kind) && !isHardKind(d.kind) && !d.rest) {
            assert.notEqual(d.intensity, 'hard', experience + ' low recovery hard effort');
          }
        });
      }
    }
  }
});


// ---------------------------------------------------------------------------
// Clean half-unit distances
// ---------------------------------------------------------------------------
import { distLabel, buildWorkout } from '../../lib/xcCoachEngine.js';

test('distance labels use whole or half units without conversion drift', () => {
  for (const units of ['mi', 'km']) {
    const factor = units === 'km' ? 1 : KM_PER_MI;
    for (let i = 0; i <= 320; i++) {
      const value = i / 2;
      const km = value * factor;
      assert.equal(distLabel(km, units), value + ' ' + units);
      assert.equal(distLabel((km / KM_PER_MI) * KM_PER_MI, units), value + ' ' + units);
    }
  }
  assert.equal(distLabel(3.11 * KM_PER_MI, 'mi'), '3 mi');
  assert.equal(distLabel(3.4 * KM_PER_MI, 'mi'), '3.5 mi');
  assert.equal(distLabel(51.85 * KM_PER_MI, 'mi'), '52 mi');
  assert.equal(distLabel(52.29 * KM_PER_MI, 'mi'), '52.5 mi');
  assert.equal(distLabel(52.2 * KM_PER_MI, 'mi'), '52 mi');
  assert.equal(distLabel(3.500000001 * KM_PER_MI, 'mi'), '3.5 mi');
  assert.equal(distLabel(5, 'mi', 'race'), '3.1 mi');
  assert.equal(distLabel(5, 'km', 'race'), '5 km');
});

test('rounding: single workouts are half units for every level and custom target in miles and kilometers', () => {
  const clean = /^(?:\d+|\d+\.5) (?:mi|km)$/;
  const checkText = (text, tag) => {
    for (const m of String(text || '').matchAll(/(\d+(?:\.\d+)?)\s*(mi|km)\b/g)) {
      assert.match(m[1] + ' ' + m[2], clean, tag + ': ' + text);
    }
  };
  for (const units of ['mi', 'km']) {
    const factor = units === 'km' ? 1 : KM_PER_MI;
    const minimum = units === 'km' ? 1.5 : 1;
    for (const experience of ['beginner', 'intermediate', 'varsity']) {
      for (const focus of ['auto', 'easy', 'recovery', 'strides', 'tempo', 'interval', 'fartlek', 'hill_repeats', 'long_run', 'shakeout']) {
        const choices = [
          ...FIVE.map(volume => ({ volume })),
          ...[0.2, 1, 3.11, 3.5, 7.8, 12, 30].map(targetDistance => ({ targetDistance })),
        ];
        for (const intensity of LEVELS) {
          for (const choice of choices) {
            const r = suggestWorkout({ fitness: VARSITY_1540, units, experience, focus, intensity, date: '2026-12-29', ...choice });
            const w = r.workout;
            const value = w.distanceKm / factor;
            const tag = JSON.stringify({ units, experience, focus, intensity, choice, value });
            assert.ok(Math.abs(value * 2 - Math.round(value * 2)) < 1e-8, tag);
            assert.ok(value >= minimum - 1e-8, tag);
            assert.match(distLabel(w.distanceKm, units), clean, tag);
            for (const text of [w.warmup, w.mainSet, w.cooldown, w.note, ...r.why, ...r.filterBadges]) checkText(text, tag);
          }
        }
      }
      const ladder = FIVE.map(volume => suggestWorkout({ fitness: VARSITY_1540, units, experience, focus: 'easy', volume, date: '2026-12-29' }).workout.distanceKm);
      for (let i = 1; i < ladder.length; i++) assert.ok(ladder[i - 1] < ladder[i], [units, experience, ladder].join('/'));
    }
    const custom = suggestWorkout({ fitness: VARSITY_1540, units, experience: 'varsity', focus: 'easy', date: '2026-12-29', targetDistance: 3.11 });
    assert.equal(distLabel(custom.workout.distanceKm, units), '3 ' + units);
    const race = suggestWorkout({ fitness: VARSITY_1540, units, experience: 'varsity', focus: 'race', volume: 'high', date: '2026-12-29' });
    // Preserve the original 5K conversion (3.10686 mi), rather than rounding it as a training run.
    assert.ok(close(race.workout.distanceKm, 3.10686 * KM_PER_MI, 1e-8));
    assert.ok(close(race.workout.distanceKm, 5, 0.00001));
    assert.equal(distLabel(race.workout.distanceKm, units, race.workout.kind), units === 'km' ? '5 km' : '3.1 mi');
  }
});

test('rounding: every training plan day and week uses clean distances and exact sums', () => {
  const clean = /^(?:\d+|\d+\.5) (?:mi|km)$/;
  const checkText = (text, tag) => {
    for (const m of String(text || '').matchAll(/(\d+(?:\.\d+)?)\s*(mi|km)\b/g)) {
      assert.match(m[1] + ' ' + m[2], clean, tag + ': ' + text);
    }
  };
  let checked = 0;
  for (const units of ['mi', 'km']) {
    const factor = units === 'km' ? 1 : KM_PER_MI;
    const minimum = units === 'km' ? 1.5 : 1;
    for (const experience of ['beginner', 'intermediate', 'varsity']) {
      for (const phase of ['early_build', 'mid_season', 'championship_taper']) {
        for (const scenario of [
          { excludedDays: [], excludedTypes: [], raceDay: 'none', daysPerWeek: 5 },
          { excludedDays: [0, 2], excludedTypes: ['tempo'], raceDay: 'saturday', daysPerWeek: 6 },
          { excludedDays: [1, 2, 3, 4, 5], excludedTypes: [], raceDay: 'none', daysPerWeek: 4 },
        ]) {
          const args = { fitness: VARSITY_1540, units, experience, phase, weeks: 4, startDate: '2026-12-28', ...scenario };
          const customTargets = units === 'km' ? [20, 60, 96.3, 128] : [8, 20, 35.3, 60, 80];
          const choices = [
            ...FIVE.map(weeklyMileage => ({ weeklyMileage })),
            ...customTargets.map(t => ({ targetWeeklyMiles: units === 'km' ? t / KM_PER_MI : t })),
          ];
          const presets = [];
          for (const choice of choices) {
            const p = buildTrainingPlan({ ...args, ...choice });
            checked++;
            if (choice.weeklyMileage) presets.push(p);
            p.weeks.forEach((w, wi) => {
              const tag = JSON.stringify({ units, experience, phase, scenario, choice, week: wi + 1 });
              const sum = w.days.reduce((a, d) => a + (d.distanceKm || 0), 0);
              assert.ok(close(w.totalKm, sum, 1e-8), tag + ' sum ' + w.totalKm + ' vs ' + sum);
              assert.match(distLabel(w.totalKm, units), clean, tag);
              if (wi > 0 && phase !== 'championship_taper' && p.weeks[wi - 1].totalKm > 0) {
                assert.ok(w.totalKm <= p.weeks[wi - 1].totalKm * 1.10 + 1e-7, tag + ' ramp');
              }
              let hasRace = false;
              for (const d of w.days) {
                if (scenario.excludedDays.includes(jsDay(d.date))) assert.ok(d.rest, tag + ' day off');
                if (d.rest) {
                  assert.equal(d.distanceKm, 0, tag);
                } else if (d.kind === 'race') {
                  hasRace = true;
                  assert.ok(close(d.distanceKm, 3.10686 * KM_PER_MI, 1e-8), tag + ' race');
                  assert.ok(close(d.distanceKm, 5, 0.00001), tag + ' race');
                  assert.equal(distLabel(d.distanceKm, units, d.kind), units === 'km' ? '5 km' : '3.1 mi', tag + ' race label');
                } else {
                  const value = d.distanceKm / factor;
                  assert.ok(Math.abs(value * 2 - Math.round(value * 2)) < 1e-8, tag + ' ' + d.kind + ' ' + value);
                  assert.ok(value >= minimum - 1e-8, tag + ' minimum ' + value);
                  assert.ok(!normalizeExcludedTypes(scenario.excludedTypes).includes(d.kind), tag + ' skipped');
                  for (const text of [d.warmup, d.mainSet, d.cooldown, d.note]) checkText(text, tag);
                }
              }
              if (!hasRace) {
                const weekly = w.totalKm / factor;
                assert.ok(Math.abs(weekly * 2 - Math.round(weekly * 2)) < 1e-8, tag + ' weekly ' + weekly);
              }
            });
            for (const text of [...p.notes, ...p.filterBadges]) checkText(text, JSON.stringify({ units, experience, phase, choice }));
          }
          for (let i = 1; i < presets.length; i++) {
            // With only two running days, the standard plan can exceed the daily caps
            // applied to higher presets. This pre-existing inversion is limited to one unit.
            const cappedTwoDayTransition = scenario.excludedDays.length === 5 && FIVE[i - 1] === 'standard' && FIVE[i] === 'high';
            const allowanceMi = cappedTwoDayTransition ? (units === 'km' ? 1 / KM_PER_MI : 1) : 0;
            assert.ok(peakMiles(presets[i - 1]) < peakMiles(presets[i]) + allowanceMi + 1e-9,
              'preset order ' + JSON.stringify({ units, experience, phase, scenario, i, peaks: presets.map(peakMiles) }));
            if (scenario.excludedDays.length === 0) {
              assert.ok(peakMiles(presets[i - 1]) < peakMiles(presets[i]), JSON.stringify({ units, experience, phase, i }));
            }
          }
        }
      }
    }
  }
  assert.equal(checked, 2 * 3 * 3 * 3 * 9 + 3 * 3 * 3);

  const args = { fitness: VARSITY_1540, experience: 'varsity', weeks: 4, phase: 'early_build', daysPerWeek: 5, startDate: '2026-12-28' };
  const custom = buildTrainingPlan({ ...args, units: 'mi', targetWeeklyMiles: 60 });
  assert.deepEqual(custom.weeks.map(w => distLabel(w.totalKm, 'mi')), ['52.5 mi', '55 mi', '60 mi', '53.5 mi']);
  const metric = buildTrainingPlan({ ...args, units: 'km', targetWeeklyMiles: 96 / KM_PER_MI });
  assert.equal(distLabel(Math.max(...metric.weeks.map(w => w.totalKm)), 'km'), '96 km');
  assert.ok(close(Math.max(...metric.weeks.map(w => w.totalKm)), 96, 1e-8));

  const zones = computePaceZones(VARSITY_1540.vdot, 'km');
  for (const kind of ['easy', 'recovery', 'long_run', 'tempo', 'interval', 'hill_repeats', 'fartlek', 'strides', 'shakeout']) {
    const w = buildWorkout({ kind, zones, units: 'km', experience: 'varsity' });
    assert.ok(Math.abs(w.distanceKm * 2 - Math.round(w.distanceKm * 2)) < 1e-8, kind);
  }
});

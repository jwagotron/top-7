/**
 * Pure helpers for the athlete and coach home dashboards.
 * Kept free of React so they can be unit tested with node --test.
 * Dates are handled as local YYYY-MM-DD strings to avoid timezone day shifts.
 */
import { activityLocalDate } from './athleteActivityStats.js';

const pad = (n) => String(n).padStart(2, '0');

/** Local calendar date (YYYY-MM-DD) for a Date. */
export function toLocalDateStr(d = new Date()) {
  const x = d instanceof Date ? d : new Date(d);
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
}

/** Add days to a YYYY-MM-DD string (calendar arithmetic, no timezone drift). */
export function addDaysStr(dateStr, days) {
  const [y, m, d] = String(dateStr).slice(0, 10).split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return t.toISOString().slice(0, 10);
}

/** Whole days from a to b (YYYY-MM-DD strings). */
export function daysBetween(a, b) {
  const p = (s) => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((p(b) - p(a)) / 86400000);
}

/** Monday of the week containing dateStr. */
export function mondayOf(dateStr) {
  const [y, m, d] = String(dateStr).slice(0, 10).split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 Sun
  return addDaysStr(dateStr, -((dow + 6) % 7));
}

const dateOnly = (v) => (v ? String(v).slice(0, 10) : null);

/** "Today" / "Tomorrow" / "Wed, Dec 30" style label key info. */
export function relativeDay(dateStr, todayStr) {
  const diff = daysBetween(todayStr, dateStr);
  if (diff === 0) return 'today';
  if (diff === 1) return 'tomorrow';
  if (diff === -1) return 'yesterday';
  return 'other';
}

const isDone = (w, completions) =>
  w.status === 'completed' ||
  (completions || []).some(c => c.planned_workout_id === w.id && c.status === 'completed');

/**
 * Athlete: today's + upcoming scheduled workouts, chronological.
 * Today's workouts stay listed even when already completed (so status shows).
 * Future workouts already marked completed are dropped.
 */
export function selectUpcomingWorkouts(plannedWorkouts, completions = [], { today = new Date(), days = 14, limit = 6 } = {}) {
  const todayStr = toLocalDateStr(today);
  const endStr = addDaysStr(todayStr, days);
  return (plannedWorkouts || [])
    .filter(w => w && dateOnly(w.scheduled_date))
    .map(w => ({ ...w, _date: dateOnly(w.scheduled_date), _done: isDone(w, completions) }))
    .filter(w => w._date >= todayStr && w._date <= endStr)
    .filter(w => w._date === todayStr || !w._done)
    .sort((a, b) => (a._date < b._date ? -1 : a._date > b._date ? 1 : String(a.title || '').localeCompare(String(b.title || ''))))
    .slice(0, limit);
}

/** Count of upcoming (today included) workouts in the window, before the limit. */
export function countUpcomingWorkouts(plannedWorkouts, completions = [], opts = {}) {
  return selectUpcomingWorkouts(plannedWorkouts, completions, { ...opts, limit: Infinity }).length;
}

/**
 * Remove double counting from merged completed items (output of buildCompletedItems):
 *  - a completion-only item (planned target distance, no logged numbers) is dropped when a
 *    synced activity exists for the same planned workout, or any synced run exists that day;
 *  - a manual log linked to a planned workout is dropped when a synced activity is linked to
 *    that same planned workout.
 */
export function dedupeCompletedItems(items, activities = []) {
  const list = Array.isArray(items) ? items : [];
  const acts = (Array.isArray(activities) ? activities : []).filter(a => a && (!a.import_status || a.import_status === 'imported'));
  const actPlannedIds = new Set(acts.map(a => a.linked_planned_workout_id).filter(Boolean));
  const runDates = new Set(
    acts.filter(a => !a.sport || a.sport === 'run' || a.sport === 'running')
      .map(a => activityLocalDate(a)).filter(Boolean)
  );
  const manualById = new Map(list.filter(i => i && !i._fromActivity && !i._fromCompletion).map(i => [i.id, i]));

  return list.filter(item => {
    if (!item) return false;
    if (item._fromCompletion) {
      const pwId = item.planned_workout_id;
      if (pwId && actPlannedIds.has(pwId)) return false;
      if (item.date && runDates.has(dateOnly(item.date))) return false;
      return true;
    }
    if (!item._fromActivity && item.planned_workout_id && actPlannedIds.has(item.planned_workout_id)) return false;
    return true;
  }).map(item => {
    void manualById;
    return item;
  });
}

/** Attach planned_workout_id to completion-derived items (buildCompletedItems drops it). */
export function attachCompletionPlannedIds(items, completions = []) {
  const byId = new Map((completions || []).map(c => [`comp-${c.id}`, c.planned_workout_id]));
  return (items || []).map(i => (i && i._fromCompletion && byId.has(i.id) ? { ...i, planned_workout_id: byId.get(i.id) } : i));
}

const sumKm = (arr) => arr.reduce((s, w) => s + (Number(w.distance_km) || 0), 0);
const inRange = (d, a, b) => d && d >= a && d <= b;

/**
 * Weekly mileage summary.
 * Compares this week so far with the same span of last week (fair mid-week comparison).
 */
export function weeklyMileageSummary(items, today = new Date()) {
  const todayStr = toLocalDateStr(today);
  const wkStart = mondayOf(todayStr);
  const lastStart = addDaysStr(wkStart, -7);
  const elapsed = daysBetween(wkStart, todayStr);
  const lastSameEnd = addDaysStr(lastStart, elapsed);
  const lastEnd = addDaysStr(wkStart, -1);
  const list = (items || []).filter(i => i && dateOnly(i.date));
  const pick = (a, b) => list.filter(i => inRange(dateOnly(i.date), a, b));
  const thisWeek = pick(wkStart, todayStr);
  const lastToDate = pick(lastStart, lastSameEnd);
  const lastFull = pick(lastStart, lastEnd);
  const thisKm = sumKm(thisWeek);
  const lastKm = sumKm(lastToDate);
  return {
    weekStart: wkStart,
    thisWeekKm: thisKm,
    thisWeekCount: thisWeek.length,
    thisWeekMinutes: thisWeek.reduce((s, w) => s + (Number(w.duration_minutes) || 0), 0),
    lastWeekToDateKm: lastKm,
    lastWeekKm: sumKm(lastFull),
    deltaKm: thisKm - lastKm,
    deltaPct: lastKm > 0 ? Math.round(((thisKm - lastKm) / lastKm) * 100) : null,
  };
}

/** Distance per week for the last n weeks (oldest first), current week included. */
export function weeklyTrend(items, today = new Date(), weeks = 4) {
  const todayStr = toLocalDateStr(today);
  const curStart = mondayOf(todayStr);
  const list = (items || []).filter(i => i && dateOnly(i.date));
  return Array.from({ length: weeks }, (_, idx) => {
    const start = addDaysStr(curStart, -7 * (weeks - 1 - idx));
    const end = addDaysStr(start, 6);
    const wk = list.filter(i => inRange(dateOnly(i.date), start, end));
    return { start, km: sumKm(wk), count: wk.length, current: start === curStart };
  });
}

/**
 * Consistency: distinct active days in the last 7 days, and current day streak
 * (consecutive active days ending today, or yesterday if today has no activity yet).
 */
export function consistencySummary(items, today = new Date()) {
  const todayStr = toLocalDateStr(today);
  const days = new Set((items || []).map(i => i && dateOnly(i.date)).filter(Boolean));
  let activeLast7 = 0;
  for (let i = 0; i < 7; i++) if (days.has(addDaysStr(todayStr, -i))) activeLast7++;
  let cursor = days.has(todayStr) ? todayStr : addDaysStr(todayStr, -1);
  let streak = 0;
  while (days.has(cursor) && streak < 366) { streak++; cursor = addDaysStr(cursor, -1); }
  return { activeLast7, streakDays: streak };
}

/** Latest DailyMetric on or before today (prefers the most recent date). */
export function latestMetric(metrics, today = new Date()) {
  const todayStr = toLocalDateStr(today);
  const rows = (metrics || []).filter(m => m && dateOnly(m.date) && dateOnly(m.date) <= todayStr);
  rows.sort((a, b) => (dateOnly(a.date) < dateOnly(b.date) ? 1 : -1));
  return rows[0] || null;
}

/**
 * Coach: group per-athlete PlannedWorkout rows into team sessions
 * (same date + title), today and upcoming, chronological.
 */
export function groupTeamUpcoming(plannedWorkouts, completions = [], { today = new Date(), days = 14, limit = 6 } = {}) {
  const todayStr = toLocalDateStr(today);
  const endStr = addDaysStr(todayStr, days);
  const doneIds = new Set((completions || []).filter(c => c.status === 'completed').map(c => c.planned_workout_id));
  const groups = new Map();
  for (const w of plannedWorkouts || []) {
    const d = w && dateOnly(w.scheduled_date);
    if (!d || d < todayStr || d > endStr) continue;
    const key = `${d}|${String(w.title || '').trim().toLowerCase()}`;
    if (!groups.has(key)) {
      groups.set(key, {
        key, date: d, title: w.title, sport: w.sport, run_type: w.run_type, intensity: w.intensity,
        target_distance_km: w.target_distance_km, target_duration_minutes: w.target_duration_minutes,
        target_pace: w.target_pace, ids: [], athletes: new Set(), completed: 0, sample: w,
      });
    }
    const g = groups.get(key);
    g.ids.push(w.id);
    if (w.assigned_to) g.athletes.add(String(w.assigned_to).toLowerCase());
    if (doneIds.has(w.id) || w.status === 'completed') g.completed++;
  }
  return [...groups.values()]
    .map(g => ({ ...g, assigned: g.ids.length, athleteCount: g.athletes.size || g.ids.length, athletes: [...g.athletes] }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : String(a.title).localeCompare(String(b.title))))
    .slice(0, limit);
}

/**
 * Coach: this week's team adherence. Only assignments scheduled up to today count
 * as "due", so future workouts don't drag the rate down.
 */
export function teamWeekAdherence(plannedWorkouts, completions = [], today = new Date()) {
  const todayStr = toLocalDateStr(today);
  const wkStart = mondayOf(todayStr);
  const wkEnd = addDaysStr(wkStart, 6);
  const doneIds = new Set((completions || []).filter(c => c.status === 'completed').map(c => c.planned_workout_id));
  const week = (plannedWorkouts || []).filter(w => w && inRange(dateOnly(w.scheduled_date), wkStart, wkEnd));
  const due = week.filter(w => dateOnly(w.scheduled_date) <= todayStr);
  const dueDone = due.filter(w => doneIds.has(w.id) || w.status === 'completed').length;
  return {
    weekStart: wkStart,
    assignedThisWeek: week.length,
    due: due.length,
    completed: dueDone,
    missed: due.length - dueDone,
    rate: due.length ? Math.round((dueDone / due.length) * 100) : null,
  };
}

/** Coach: assignments scheduled before today (lookback days) with no completion. */
export function missedAssignments(plannedWorkouts, completions = [], { today = new Date(), lookbackDays = 7 } = {}) {
  const todayStr = toLocalDateStr(today);
  const from = addDaysStr(todayStr, -lookbackDays);
  const doneIds = new Set((completions || []).filter(c => c.status === 'completed').map(c => c.planned_workout_id));
  const skippedIds = new Set((completions || []).filter(c => c.status === 'skipped').map(c => c.planned_workout_id));
  return (plannedWorkouts || []).filter(w => {
    const d = w && dateOnly(w.scheduled_date);
    return d && d >= from && d < todayStr && !doneIds.has(w.id) && w.status !== 'completed' && !skippedIds.has(w.id) === false ? false
      : d && d >= from && d < todayStr && !doneIds.has(w.id) && w.status !== 'completed';
  });
}

/** Seconds per km -> "m:ss" in the requested unit. */
export function paceFromSecPerKm(secPerKm, units = 'mi') {
  const s = Number(secPerKm);
  if (!Number.isFinite(s) || s <= 0) return null;
  const perUnit = units === 'mi' ? s / 0.621371 : s;
  const m = Math.floor(perUnit / 60);
  const r = Math.round(perUnit % 60);
  return r === 60 ? `${m + 1}:00` : `${m}:${String(r).padStart(2, '0')}`;
}

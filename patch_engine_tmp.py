import re, sys
p = 'src/lib/xcCoachEngine.js'
s = open(p).read()

helpers = r'''
// ---------------------------------------------------------------------------
// Coach filters (days off, skipped workout types)
// ---------------------------------------------------------------------------
/** excludedDays use JavaScript weekday numbers: 0 = Sunday, 1 = Monday ... 6 = Saturday. */
const JS_DAY_NAMES_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const JS_DAY_LOOKUP = {
  sunday: 0, sun: 0, monday: 1, mon: 1, tuesday: 2, tue: 2, tues: 2, wednesday: 3, wed: 3,
  thursday: 4, thu: 4, thur: 4, thurs: 4, friday: 5, fri: 5, saturday: 6, sat: 6,
};
export function normalizeExcludedDays(list) {
  const out = new Set();
  for (const x of Array.isArray(list) ? list : []) {
    if (typeof x === 'string' && JS_DAY_LOOKUP[x.trim().toLowerCase()] != null) { out.add(JS_DAY_LOOKUP[x.trim().toLowerCase()]); continue; }
    const n = Number(x);
    if (x !== '' && x != null && Number.isInteger(n) && n >= 0 && n <= 6) out.add(n);
  }
  return [...out].sort((a, b) => a - b);
}
/** Engine weekday index (0 = Monday ... 6 = Sunday) -> JS weekday (0 = Sunday). */
function engineToJsDay(e) { return (e + 1) % 7; }

const EXCLUDED_TYPE_LOOKUP = {
  tempo: 'tempo',
  intervals: 'interval', interval: 'interval', vo2: 'interval', vo2max: 'interval',
  long: 'long_run', long_run: 'long_run', longrun: 'long_run',
  strides: 'strides', reps: 'strides', repetitions: 'strides',
};
export function normalizeExcludedTypes(list) {
  const out = new Set();
  for (const x of Array.isArray(list) ? list : []) {
    const k = EXCLUDED_TYPE_LOOKUP[String(x ?? '').trim().toLowerCase().replace(/[\s/-]+/g, '_')];
    if (k) out.add(k);
  }
  return [...out];
}
const TYPE_BADGE = { tempo: 'No Tempo', interval: 'No VO2 Max Intervals', long_run: 'No Long Run', strides: 'No Reps / Strides' };

export function filterBadges(excludedDays, excludedTypes) {
  const days = normalizeExcludedDays(excludedDays).map(d => 'No ' + JS_DAY_NAMES_FULL[d] + 's');
  const types = normalizeExcludedTypes(excludedTypes).map(t => TYPE_BADGE[t]);
  return [...days, ...types];
}

/** Pick which engine weekdays are running days, honoring days off and clamping days/week. */
function chooseRunningDays(dpw, excludedJs) {
  const allowed = [];
  for (let e = 0; e < 7; e++) if (!excludedJs.has(engineToJsDay(e))) allowed.push(e);
  const requested = [4, 5, 6].includes(Number(dpw)) ? Number(dpw) : 5;
  const target = Math.min(requested, allowed.length);
  const chosen = (DAY_PATTERNS[requested] || DAY_PATTERNS[5]).filter(d => allowed.includes(d));
  // Fill from preferred days: keep a weekend day for the long run, then spread the week.
  const pref = [5, 6, 0, 2, 4, 3, 1];
  for (const d of pref) {
    if (chosen.length >= target) break;
    if (allowed.includes(d) && !chosen.includes(d)) chosen.push(d);
  }
  chosen.sort((a, b) => a - b);
  return { days: chosen.slice(0, target), requested, target, allowedCount: allowed.length };
}

/** Remove HTML tags / entities / markdown bold so explanations always show as clean plain text. */
export function stripMarkup(text) {
  let t = String(text ?? '');
  for (let i = 0; i < 2; i++) {
    t = t.replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&amp;/gi, '&').replace(/&nbsp;/gi, ' ');
  }
  t = t.replace(/<\/?[a-zA-Z][^>]*>/g, '');
  t = t.replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1');
  return t.replace(/[ \t]{2,}/g, ' ').trim();
}

/**
 * Mode A: suggest one workout.
'''
assert s.count('/**\n * Mode A: suggest one workout.\n') == 1
s = s.replace('/**\n * Mode A: suggest one workout.\n', helpers.lstrip('\n'), 1)

# suggestWorkout signature
old_sig = "  context = {}, recentPlanned = [],\n} = {}) {\n  if (!fitness || !Number.isFinite(fitness.vdot)) return null;\n  const exp = normalizeExperience(experience);"
assert s.count(old_sig) == 1
s = s.replace(old_sig, "  context = {}, recentPlanned = [], excludedTypes = [], excludedDays = [],\n} = {}) {\n  if (!fitness || !Number.isFinite(fitness.vdot)) return null;\n  const exp = normalizeExperience(experience);\n  const skipTypes = new Set(normalizeExcludedTypes(excludedTypes));\n  const offDays = new Set(normalizeExcludedDays(excludedDays));", 1)

old_auto = "    else { kind = 'strides'; autoReason = 'An easy day with strides keeps legs fresh and quick.'; }\n  }\n"
assert s.count(old_auto) == 1
s = s.replace(old_auto, old_auto + '''
  // Coach filters: Auto-Recommend never picks a skipped workout type.
  const filterNotes = [];
  if (focus === 'auto' && skipTypes.has(kind)) {
    const before = kind;
    if (kind === 'tempo' && !skipTypes.has('interval')) kind = 'interval';
    else if (kind === 'interval' && !skipTypes.has('tempo')) kind = 'tempo';
    else kind = 'easy';
    if (skipTypes.has(kind)) kind = 'easy';
    autoReason = 'your filters skip ' + (TYPE_BADGE[before] || before).replace('No ', '') + ' workouts, so ' + (kind === 'easy' ? 'an easy run' : 'a different quality session') + ' was chosen instead.';
    filterNotes.push('Skipped ' + (TYPE_BADGE[before] || before).replace('No ', '') + ' because of your workout-type filter.');
  }
  if (offDays.has(new Date(day + 'T12:00:00').getDay())) {
    filterNotes.push(JS_DAY_NAMES_FULL[new Date(day + 'T12:00:00').getDay()] + ' is marked as a day off in your filters. Pick another date if the athlete should not run.');
  }
''', 1)

old_ret = "  return { workout, zones, why, watchFor, downgraded, requestedKind, guardrail: guard, fitness };"
assert s.count(old_ret) == 1
s = s.replace(old_ret, "  for (const n of filterNotes) watchFor.push(n);\n  return { workout, zones, why, watchFor, downgraded, requestedKind, guardrail: guard, fitness, filterBadges: filterBadges(excludedDays, excludedTypes) };", 1)

# buildTrainingPlan signature
old_ps = "  daysPerWeek = 5, raceDay = null, startDate, context = {},\n} = {}) {"
assert s.count(old_ps) == 1
s = s.replace(old_ps, "  daysPerWeek = 5, raceDay = null, startDate, context = {}, excludedDays = [], excludedTypes = [],\n} = {}) {", 1)

old_dpw = "  const dpw = [4, 5, 6].includes(Number(daysPerWeek)) ? Number(daysPerWeek) : 5;\n"
assert s.count(old_dpw) == 1
s = s.replace(old_dpw, old_dpw + "  const offDays = new Set(normalizeExcludedDays(excludedDays));\n  const skipTypes = new Set(normalizeExcludedTypes(excludedTypes));\n  const dayChoice = chooseRunningDays(dpw, offDays);\n  const effectiveDpw = dayChoice.target;\n", 1)

old_pat = "  const pattern = DAY_PATTERNS[dpw];\n"
assert s.count(old_pat) == 1
s = s.replace(old_pat, "  const pattern = dayChoice.days;\n", 1)

old_race = "    if (raceThisWeek != null) slots[raceThisWeek] = 'race';\n"
assert s.count(old_race) == 1
s = s.replace(old_race, "    if (raceThisWeek != null && !pattern.includes(raceThisWeek)) raceThisWeek = null; // race day is a day off\n    if (raceThisWeek != null) slots[raceThisWeek] = 'race';\n", 1)

old_q2 = "    if (exp !== 'beginner' && dpw >= 5) {"
assert s.count(old_q2) == 1
s = s.replace(old_q2, "    if (exp !== 'beginner' && effectiveDpw >= 5) {", 1)
old_m = "    if (slots[0] === 'easy' && dpw >= 5) slots[0] = 'strides';"
assert s.count(old_m) == 1
s = s.replace(old_m, "    if (slots[0] === 'easy' && effectiveDpw >= 5) slots[0] = 'strides';", 1)

old_guard = "    // Recovery guardrail applies to the first days of week 1 only (today's state).\n"
assert s.count(old_guard) == 1
s = s.replace(old_guard, '''    // Coach filters: never schedule a skipped workout type; substitute easy aerobic running.
    for (let d = 0; d < 7; d++) {
      if (skipTypes.has(slots[d])) slots[d] = 'easy';
    }
    // Days off are always rest days.
    for (let d = 0; d < 7; d++) {
      if (offDays.has(engineToJsDay(d))) slots[d] = 'rest';
    }

''' + old_guard, 1)

old_ret2 = "  return { weeks: planWeeks, zones, phase: ph, experience: exp, daysPerWeek: dpw, notes, guardrail: guard, fitness, units };"
assert s.count(old_ret2) == 1
s = s.replace(old_ret2, '''  const fBadges = filterBadges(excludedDays, excludedTypes);
  if (dayChoice.target < dayChoice.requested) {
    notes.push('You asked for ' + dayChoice.requested + ' days per week but marked ' + offDays.size + ' day' + (offDays.size === 1 ? '' : 's') + ' off, so the plan runs ' + dayChoice.target + ' day' + (dayChoice.target === 1 ? '' : 's') + ' per week on the allowed days.');
  }
  if (offDays.size) notes.push('No running is scheduled on ' + [...offDays].map(d => JS_DAY_NAMES_FULL[d]).join(', ') + '.');
  if (skipTypes.size) notes.push('Skipped workout types (' + [...skipTypes].map(t => TYPE_BADGE[t].replace('No ', '')).join(', ') + ') are replaced with easy aerobic running.');
  if (raceIdx != null && offDays.has(engineToJsDay(raceIdx)) && (ph === 'mid_season' || ph === 'championship_taper')) notes.push('The chosen race day is marked as a day off, so no race was scheduled.');

  return { weeks: planWeeks, zones, phase: ph, experience: exp, daysPerWeek: effectiveDpw, requestedDaysPerWeek: dayChoice.requested, notes, guardrail: guard, fitness, units, filterBadges: fBadges, excludedDays: [...offDays], excludedTypes: [...skipTypes] };''', 1)

# payload: duration + coach notes edits
old_pay = "  if (teamId) payload.team_id = teamId;\n"
assert s.count(old_pay) == 1
s = s.replace(old_pay, "  if (teamId) payload.team_id = teamId;\n  const dur = Number(workout.durationMinutes);\n  if (workout.durationMinutes != null && workout.durationMinutes !== '' && Number.isFinite(dur) && dur > 0) payload.target_duration_minutes = Math.round(dur);\n  if (workout.coachNotes) payload.coach_notes = [payload.coach_notes, String(workout.coachNotes).trim()].filter(Boolean).join(' ');\n", 1)

open(p, 'w').write(s)
print('ok')

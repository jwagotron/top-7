import json
card = open('/tmp/card.jsx').read()
p = 'src/components/coach/AiCoachAssistant.jsx'
s = open(p).read()

def rep(old, new, count=1):
    global s
    c = s.count(old)
    assert c == count, (c, old[:80])
    s = s.replace(old, new)

rep("CalendarPlus, Loader2, Pencil, ShieldCheck,\n} from 'lucide-react';", "CalendarPlus, Loader2, Pencil, ShieldCheck, RotateCcw, Moon,\n} from 'lucide-react';")
rep("  toDateStr, normalizeDistanceKey,\n} from '@/lib/xcCoachEngine';", "  toDateStr, normalizeDistanceKey, stripMarkup,\n} from '@/lib/xcCoachEngine';")

a = s.index('function WorkoutCard(')
b = s.index('/**\n * AI Coach Assistant')
s = s[:a] + card.strip('\n') + '\n\n' + s[b:]

rep("  const [startDate, setStartDate] = useState(todayStr);\n",
    "  const [startDate, setStartDate] = useState(todayStr);\n  const [excludedDays, setExcludedDays] = useState([]);\n  const [excludedTypes, setExcludedTypes] = useState([]);\n  const [singleOriginal, setSingleOriginal] = useState(null);\n  const [singleEdited, setSingleEdited] = useState(false);\n")

rep("""      const res = suggestWorkout({
        fitness, units, focus, date: workoutDate, experience, phase, context, recentPlanned: athletePlanned,
      });
      setSingle(res);""",
"""      const res = suggestWorkout({
        fitness, units, focus, date: workoutDate, experience, phase, context, recentPlanned: athletePlanned,
        excludedTypes, excludedDays,
      });
      setSingle(res);
      setSingleOriginal(res ? JSON.parse(JSON.stringify(res.workout)) : null);
      setSingleEdited(false);""")

rep("""        raceDay, startDate, context,
      });""", """        raceDay, startDate, context, excludedDays, excludedTypes,
      });""")

rep("  const updateSingle = (patch) => setSingle(s => (s ? { ...s, workout: { ...s.workout, ...patch } } : s));",
    "  const saveSingle = (next) => { setSingle(s => (s ? { ...s, workout: { ...next } } : s)); setSingleEdited(true); };\n  const resetSingle = () => { if (singleOriginal) setSingle(s => (s ? { ...s, workout: JSON.parse(JSON.stringify(singleOriginal)) } : s)); setSingleEdited(false); };")

rep("""    const weeksCopy = p.weeks.map((w, i) => (i !== wi ? w : { ...w, days: w.days.map((d, j) => (j !== di ? d : { ...d, ...patch })) }));
    return { ...p, weeks: weeksCopy };""",
"""    const weeksCopy = p.weeks.map((w, i) => {
      if (i !== wi) return w;
      const days = w.days.map((d, j) => (j !== di ? d : { ...patch, weekday: d.weekday, date: d.date, edited: true }));
      return { ...w, days, totalKm: days.reduce((a, d) => a + (d.rest ? 0 : (d.distanceKm || 0)), 0) };
    });
    return { ...p, weeks: weeksCopy };""")

rep("setAiText(text ? String(text).slice(0, 1200) : localCoachExplanation(anon));", "setAiText(text ? stripMarkup(String(text).slice(0, 1200)) : localCoachExplanation(anon));")
rep("{aiText && <p className=\"text-xs mt-2 rounded-lg bg-muted/40 p-3 whitespace-pre-line\">{aiText}</p>}", "{aiText && <p className=\"text-xs mt-2 rounded-lg bg-muted/40 p-3 whitespace-pre-line\">{stripMarkup(aiText)}</p>}")

filters = '''
        {/* Coach filters, applied before generating */}
        <div className="mt-3 rounded-xl border border-border bg-muted/20 p-3 space-y-3">
          <div>
            <p className="text-xs font-semibold">Days off (no running)</p>
            <p className="text-[11px] text-muted-foreground mb-1.5">Optional. Tap any day the athlete should not run, e.g., tap Sun for no Sunday runs.</p>
            <div className="flex flex-wrap gap-1.5">
              {DAY_OFF_OPTIONS.map(([d, l]) => (
                <FilterPill key={d} label={'Day off ' + l} active={excludedDays.includes(d)}
                  onClick={() => setExcludedDays(prev => (prev.includes(d) ? prev.filter(x => x !== d) : [...prev, d].sort((a, b) => a - b)))}>
                  {l}
                </FilterPill>
              ))}
            </div>
          </div>
          <div>
            <p className="text-xs font-semibold">Skip workout types</p>
            <p className="text-[11px] text-muted-foreground mb-1.5">Optional. Tap any workout type you don't want, e.g., No Tempo this week.</p>
            <div className="flex flex-wrap gap-1.5">
              {SKIP_TYPE_OPTIONS.map(([k, l]) => (
                <FilterPill key={k} label={l} active={excludedTypes.includes(k)}
                  onClick={() => setExcludedTypes(prev => (prev.includes(k) ? prev.filter(x => x !== k) : [...prev, k]))}>
                  {l}
                </FilterPill>
              ))}
            </div>
          </div>
          {mode === 'plan' && excludedDays.length > 0 && Number(daysPerWeek) > 7 - excludedDays.length && (
            <p className="text-[11px] text-amber-700 dark:text-amber-400">
              You picked {daysPerWeek} days/week with {excludedDays.length} day{excludedDays.length === 1 ? '' : 's'} off, so the plan will run {Math.max(0, 7 - excludedDays.length)} day{7 - excludedDays.length === 1 ? '' : 's'}/week on the allowed days.
            </p>
          )}
        </div>
'''
rep("        <Button className=\"mt-3 gap-2 w-full sm:w-auto\" onClick={generate} disabled={!fitness}>", filters + "\n        <Button className=\"mt-3 gap-2 w-full sm:w-auto\" onClick={generate} disabled={!fitness}>")

rep("<WorkoutCard w={{ ...single.workout, weekday: null }} units={units} onChange={updateSingle} assigned={!!assignedKeys.single} />",
    "<WorkoutCard w={{ ...single.workout, weekday: null }} units={units} mode=\"single\" onSave={saveSingle} onReset={resetSingle} edited={singleEdited} assigned={!!assignedKeys.single} />")

rep("""            <div className="rounded-xl border border-primary/20 bg-primary/5 p-3">
              <p className="text-xs font-bold flex items-center gap-1 mb-1"><Info className="w-3.5 h-3.5 text-primary" /> Why this workout?</p>""",
"""            {single.filterBadges?.length > 0 && (
              <div className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">Filters applied:
                {single.filterBadges.map((b, i) => <Badge key={i} variant="outline" className="text-[10px]">{b}</Badge>)}
              </div>
            )}
            <div className="rounded-xl border border-primary/20 bg-primary/5 p-3">
              <p className="text-xs font-bold flex items-center gap-1 mb-1"><Info className="w-3.5 h-3.5 text-primary" /> Why this workout?</p>""")

rep("""              <ul className="text-xs space-y-1 list-disc pl-4">{plan.notes.map((t, i) => <li key={i}>{t}</li>)}</ul>
            </div>""",
"""              <ul className="text-xs space-y-1 list-disc pl-4">{plan.notes.map((t, i) => <li key={i}>{t}</li>)}</ul>
              {plan.filterBadges?.length > 0 && (
                <div className="flex flex-wrap items-center gap-1 mt-2 text-[11px] text-muted-foreground">Filters applied:
                  {plan.filterBadges.map((b, i) => <Badge key={i} variant="outline" className="text-[10px]">{b}</Badge>)}
                </div>
              )}
            </div>""")

rep("""                        <WorkoutCard key={di} w={d} units={units} assigned={!!assignedKeys[wi + '-' + di]}
                          onChange={(patch) => updatePlanDay(wi, di, patch)} />""",
"""                        <WorkoutCard key={di} w={d} units={units} mode="plan" edited={!!d.edited} assigned={!!assignedKeys[wi + '-' + di]}
                          onSave={(next) => updatePlanDay(wi, di, next)} />""")

open(p, 'w').write(s)
print('ui ok')

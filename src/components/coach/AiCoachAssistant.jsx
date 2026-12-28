import React, { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  Sparkles, ChevronDown, ChevronUp, CheckCircle2, AlertTriangle, Info,
  CalendarPlus, Loader2, Pencil, ShieldCheck, RotateCcw, Moon,
} from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { useUnits } from '@/hooks/useUnits';
import { getTeamSyncedActivities, getAthleteSyncedWellness } from '@/lib/wearables/api';
import { computeReadinessSummary, formatSleep } from '@/lib/readiness';
import {
  PR_DISTANCES, KM_PER_MI, WORKOUT_FOCUSES, SEASON_PHASES, EXPERIENCE_LEVELS,
  parseTimeToSeconds, formatSeconds, estimateFitness, racePredictions, fitnessLabel,
  computePaceZones, analyzeWearableContext, suggestWorkout, buildTrainingPlan,
  toPlannedWorkoutPayload, buildAnonymizedCoachData,
  toDateStr, normalizeDistanceKey, stripMarkup,
} from '@/lib/xcCoachEngine';

const PRESETS = [
  { label: 'Varsity 5K (17:45)', distance: '5k', time: '17:45', experience: 'varsity' },
  { label: 'JV 5K (21:00)', distance: '5k', time: '21:00', experience: 'intermediate' },
  { label: 'First-Year Beginner (25:00)', distance: '5k', time: '25:00', experience: 'beginner' },
];

const ZONE_STYLES = {
  green: 'bg-green-500/10 border-green-500/30 text-green-700 dark:text-green-400',
  teal: 'bg-teal-500/10 border-teal-500/30 text-teal-700 dark:text-teal-400',
  amber: 'bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-400',
  orange: 'bg-orange-500/10 border-orange-500/30 text-orange-700 dark:text-orange-400',
  red: 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-400',
};

const KIND_DOT = {
  rest: 'bg-muted-foreground/30', recovery: 'bg-sky-400', easy: 'bg-green-500', strides: 'bg-green-400',
  long_run: 'bg-teal-500', tempo: 'bg-amber-500', fartlek: 'bg-amber-400', interval: 'bg-orange-500',
  hill_repeats: 'bg-orange-600', shakeout: 'bg-violet-400', race: 'bg-red-500',
};

// Plain-English fallback used only if the AI explanation service is unavailable,
// so a new coach always gets a readable explanation.
function localCoachExplanation(a = {}) {
  const what = a.workout_summary ? 'This session (' + a.workout_summary + ')' : 'This plan';
  const fit = a.vdot ? ' It is based on a fitness score (VDOT) of about ' + a.vdot + '.' : '';
  const watch = (a.readiness_score != null && a.readiness_score < 50) || (a.sleep_hours != null && a.sleep_hours < 6)
    ? 'Recovery looks low, so keep the effort easy and let the athlete recover.'
    : 'Watch that easy days stay truly easy and conversational, so the athlete is fresh for the harder days.';
  return what + ' is designed to build fitness gradually without overloading the athlete.' + fit + ' ' + watch + ' You do not need to be an expert: follow the paces shown, and adjust if the athlete looks unusually tired.';
}

function StepHeader({ n, title, sub }) {
  return (
    <div className="flex items-start gap-3 mb-3">
      <div className="w-7 h-7 rounded-full bg-primary text-primary-foreground text-sm font-bold flex items-center justify-center shrink-0">{n}</div>
      <div>
        <h3 className="font-bold text-base leading-tight">{title}</h3>
        {sub && <p className="text-xs text-muted-foreground mt-0.5">{sub}</p>}
      </div>
    </div>
  );
}

function distText(km, units) {
  if (!km) return '—';
  const v = units === 'km' ? km : km / KM_PER_MI;
  return (Math.round(v * 100) / 100) + ' ' + (units === 'km' ? 'km' : 'mi');
}

const TYPE_OPTIONS = [
  ['easy', 'Easy Run'], ['recovery', 'Recovery Run'], ['strides', 'Easy + Strides'], ['long_run', 'Long Run'],
  ['tempo', 'Tempo'], ['interval', 'VO2 Max Intervals'], ['fartlek', 'Fartlek'], ['hill_repeats', 'Hill Repeats'],
  ['shakeout', 'Pre-Race Shakeout'], ['race', 'Race'],
];
const KIND_RUN_TYPE = {
  easy: 'easy', recovery: 'recovery', strides: 'easy', long_run: 'long_run', tempo: 'tempo', interval: 'interval',
  fartlek: 'fartlek', hill_repeats: 'hill_repeats', shakeout: 'easy', race: 'race', rest: 'recovery',
};
const KIND_INTENSITY = {
  easy: 'easy', recovery: 'recovery', strides: 'easy', long_run: 'easy', tempo: 'moderate', interval: 'hard',
  fartlek: 'moderate', hill_repeats: 'hard', shakeout: 'easy', race: 'race_pace', rest: 'recovery',
};

const DAY_OFF_OPTIONS = [[0, 'Sun'], [1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat']];
const SKIP_TYPE_OPTIONS = [['tempo', 'No Tempo'], ['intervals', 'No VO2 Max Intervals'], ['long', 'No Long Run'], ['strides', 'No Reps / Strides']];

function estimateMinutes(w) {
  if (w.durationMinutes != null && w.durationMinutes !== '') return w.durationMinutes;
  if (!w.distanceKm) return '';
  const m = String(w.targetPace || '').match(/(\d+):(\d{2})(?:\s*[–-]\s*(\d+):(\d{2}))?\s*\/\s*(km|mi)/);
  if (!m) return '';
  let sec = Number(m[1]) * 60 + Number(m[2]);
  if (m[3]) sec = (sec + Number(m[3]) * 60 + Number(m[4])) / 2;
  const perKm = m[5] === 'mi' ? sec / KM_PER_MI : sec;
  return Math.round((w.distanceKm * perKm) / 60);
}

function FilterPill({ active, onClick, children, label }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active} aria-label={label}
      className={cn('px-2.5 py-1 rounded-full border text-xs font-medium transition-colors',
        active ? 'bg-primary text-primary-foreground border-primary' : 'bg-background border-border text-foreground hover:bg-muted')}>
      {children}
    </button>
  );
}

// Compare a generated custom target (stored in miles) with the current input (in display units).
function targetChanged(generatedMi, input, units) {
  const typed = String(input ?? '').trim() === '' ? null : Number(input);
  const typedMi = typed == null || !(typed > 0) ? null : (units === 'km' ? typed / KM_PER_MI : typed);
  const gen = generatedMi == null ? null : generatedMi;
  if (typedMi == null || gen == null) return typedMi !== gen;
  // Engine clamps custom targets, so compare loosely against the clamped value.
  return Math.abs(typedMi - gen) > 0.05 && !(typedMi > gen && gen >= 79.9) && !(typedMi < gen && gen <= 8.01);
}

const INTENSITY_OPTIONS = [['lower', 'Lower'], ['standard', 'Standard'], ['higher', 'Higher']];
const MILEAGE_OPTIONS = [['very_low', 'Very Low'], ['low', 'Low'], ['standard', 'Standard'], ['high', 'High'], ['very_high', 'Very High']];

function LevelFilter({ label, value, onChange, hints, options = INTENSITY_OPTIONS, disabled = false }) {
  return (
    <div role="group" aria-label={label}>
      <p className="text-xs font-semibold mb-1.5">{label}</p>
      <div className="flex flex-wrap gap-1.5">
        {options.map(([key, name]) => (
          <FilterPill key={key} active={!disabled && value === key} onClick={() => { if (!disabled) onChange(key); }} label={label + ': ' + name}>
            {name}{key === 'standard' ? ' (default)' : ''}
          </FilterPill>
        ))}
      </div>
      <p className="text-[11px] text-muted-foreground mt-1">{disabled ? 'Using the custom target below instead of a preset.' : hints[value]}</p>
    </div>
  );
}

function WorkoutEditor({ draft, setDraft, units, showDate }) {
  const displayDist = draft.distanceKm ? Math.round((units === 'km' ? draft.distanceKm : draft.distanceKm / KM_PER_MI) * 100) / 100 : '';
  const set = (patch) => setDraft(d => ({ ...d, ...patch }));
  return (
    <div className="grid sm:grid-cols-3 gap-2 pt-1">
      <div className="sm:col-span-2">
        <Label className="text-[11px]">Title</Label>
        <Input aria-label="Workout title" className="h-8 text-xs" value={draft.title || ''} onChange={e => set({ title: e.target.value })} />
      </div>
      <div>
        <Label className="text-[11px]">Workout type</Label>
        <Select value={draft.kind || 'easy'} onValueChange={v => set({ kind: v, run_type: KIND_RUN_TYPE[v] || 'easy', intensity: KIND_INTENSITY[v] || 'easy' })}>
          <SelectTrigger aria-label="Workout type" className="h-8 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>{TYPE_OPTIONS.map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      {showDate && (
        <div>
          <Label className="text-[11px]">Date</Label>
          <Input aria-label="Workout date" type="date" className="h-8 text-xs" value={String(draft.date || '').slice(0, 10)} onChange={e => set({ date: e.target.value })} />
        </div>
      )}
      <div>
        <Label className="text-[11px]">Distance ({units === 'km' ? 'km' : 'mi'})</Label>
        <Input aria-label="Workout distance" className="h-8 text-xs" type="number" step="0.25" min="0" value={displayDist}
          onChange={e => {
            const v = Number(e.target.value);
            set({ distanceKm: Number.isFinite(v) && v > 0 ? (units === 'km' ? v : v * KM_PER_MI) : 0 });
          }} />
      </div>
      <div>
        <Label className="text-[11px]">Est. duration (min)</Label>
        <Input aria-label="Estimated duration" className="h-8 text-xs" type="number" min="0" step="1" value={estimateMinutes(draft)}
          onChange={e => set({ durationMinutes: e.target.value === '' ? '' : Number(e.target.value) })} />
      </div>
      <div className={showDate ? 'sm:col-span-3' : 'sm:col-span-2'}>
        <Label className="text-[11px]">Target pace</Label>
        <Input aria-label="Target pace" className="h-8 text-xs" value={draft.targetPace || ''} onChange={e => set({ targetPace: e.target.value })} />
      </div>
      <div className="sm:col-span-3">
        <Label className="text-[11px]">Instructions (main set)</Label>
        <Textarea aria-label="Workout instructions" rows={2} className="text-xs" value={draft.mainSet || ''} onChange={e => set({ mainSet: e.target.value })} />
      </div>
      <div className="sm:col-span-3">
        <Label className="text-[11px]">Coach notes</Label>
        <Textarea aria-label="Coach notes" rows={2} className="text-xs" value={draft.coachNotes || ''} onChange={e => set({ coachNotes: e.target.value })} />
      </div>
    </div>
  );
}

/**
 * Workout card with a full editor.
 * mode 'single': "Edit Workout" toggle, live edits, "Reset to AI Suggestion".
 * mode 'plan': "Edit" opens an inline draft with Save / Cancel / Make Rest Day.
 */
function WorkoutCard({ w, units, assigned, mode = 'plan', onSave, onReset, edited }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(w);
  const startEdit = () => { setDraft(w.rest ? { ...w, kind: 'easy', run_type: 'easy', intensity: 'easy', title: '' } : { ...w }); setEditing(true); };
  const live = mode === 'single';

  if (w.rest && !editing) {
    return (
      <div className="flex items-center gap-2 text-xs text-muted-foreground py-1.5">
        <span className={cn('w-2 h-2 rounded-full', KIND_DOT.rest)} />
        <span className="font-medium w-20">{w.weekday || ''}</span> Rest day
        {edited && <Badge variant="outline" className="text-[10px]">Edited</Badge>}
        {onSave && mode === 'plan' && (
          <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-[11px] gap-1 ml-auto" onClick={startEdit}>
            <Pencil className="w-3 h-3" /> Edit
          </Button>
        )}
      </div>
    );
  }

  const shown = live && editing ? draft : w;

  return (
    <div className="rounded-xl border border-border bg-card p-3 space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className={cn('w-2.5 h-2.5 rounded-full shrink-0', KIND_DOT[w.kind] || 'bg-primary')} />
            {w.weekday && <span className="text-xs text-muted-foreground">{w.weekday}</span>}
            <span className="font-semibold text-sm">{w.rest ? 'Rest day' : w.title}</span>
            {!w.rest && (w.adjustmentBadges || []).map(label => <Badge key={label} variant="outline" className="text-[10px]">{label}</Badge>)}
            {edited && <Badge variant="outline" className="text-[10px] border-primary/40 text-primary">Edited</Badge>}
            {assigned && <Badge variant="secondary" className="text-[10px] gap-1"><CheckCircle2 className="w-3 h-3" /> Assigned</Badge>}
          </div>
          {!w.rest && (
            <p className="text-xs text-muted-foreground mt-1">
              {distText(w.distanceKm, units)}{w.targetPace ? ' · ' + w.targetPace : ''} · {String(w.intensity || '').replace('_', ' ')}
              {w.durationMinutes ? ' · ~' + w.durationMinutes + ' min' : ''}{w.date && mode === 'single' ? ' · ' + String(w.date).slice(0, 10) : ''}
            </p>
          )}
        </div>
        {onSave && !editing && (
          <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs gap-1 shrink-0" onClick={startEdit}>
            <Pencil className="w-3 h-3" /> {live ? 'Edit Workout' : 'Edit'}
          </Button>
        )}
      </div>

      {editing ? (
        <div className="space-y-2">
          <WorkoutEditor draft={draft} units={units} showDate={live}
            setDraft={live ? (updater) => { setDraft(prev => { const next = typeof updater === 'function' ? updater(prev) : updater; onSave(next); return next; }); } : setDraft} />
          <div className="flex flex-wrap gap-2 pt-1">
            {live ? (
              <>
                <Button type="button" size="sm" className="h-7 text-xs" onClick={() => setEditing(false)}>Done</Button>
                {edited && onReset && (
                  <Button type="button" variant="outline" size="sm" className="h-7 text-xs gap-1" onClick={() => { onReset(); setEditing(false); }}>
                    <RotateCcw className="w-3 h-3" /> Reset to AI Suggestion
                  </Button>
                )}
              </>
            ) : (
              <>
                <Button type="button" size="sm" className="h-7 text-xs" onClick={() => {
                  const next = { ...draft, rest: false };
                  if (!next.title || next.title === 'Rest Day') next.title = (TYPE_OPTIONS.find(t => t[0] === next.kind) || [null, 'Easy Run'])[1];
                  if (!(next.distanceKm > 0)) next.distanceKm = 3 * KM_PER_MI;
                  onSave(next); setEditing(false);
                }}>Save</Button>
                <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => setEditing(false)}>Cancel</Button>
                {!w.rest && (
                  <Button type="button" variant="ghost" size="sm" className="h-7 text-xs gap-1 text-muted-foreground" onClick={() => {
                    onSave({ ...w, rest: true, kind: 'rest', distanceKm: 0, title: 'Rest Day' }); setEditing(false);
                  }}><Moon className="w-3 h-3" /> Make Rest Day</Button>
                )}
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="text-xs space-y-1">
          {shown.warmup && <p><span className="font-semibold">Warm-up:</span> {shown.warmup}</p>}
          {shown.mainSet && <p><span className="font-semibold">Main set:</span> {shown.mainSet}</p>}
          {shown.cooldown && <p><span className="font-semibold">Cool-down:</span> {shown.cooldown}</p>}
          {shown.note && <p className="text-muted-foreground italic">{shown.note}</p>}
          {shown.coachNotes && <p><span className="font-semibold">Coach notes:</span> {shown.coachNotes}</p>}
          {live && edited && onReset && (
            <Button type="button" variant="link" size="sm" className="h-6 px-0 text-[11px] gap-1" onClick={onReset}>
              <RotateCcw className="w-3 h-3" /> Reset to AI Suggestion
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * AI Coach Assistant — beginner-friendly workout and training plan suggestions
 * for high school cross country coaches. All paces and plans come from the
 * deterministic engine in src/lib/xcCoachEngine.js. The optional AI explanation
 * only receives anonymized numbers.
 */
export default function AiCoachAssistant({ teamId, athletes = [], plannedWorkouts = [] }) {
  const { units } = useUnits();
  const qc = useQueryClient();
  const todayStr = toDateStr(new Date());

  const [athleteEmail, setAthleteEmail] = useState('');
  const [prDistance, setPrDistance] = useState('5k');
  const [prTime, setPrTime] = useState('');
  const [vo2, setVo2] = useState('');
  const [experience, setExperience] = useState('intermediate');
  const [prTouched, setPrTouched] = useState(false);

  const [mode, setMode] = useState('single');
  const [focus, setFocus] = useState('auto');
  const [workoutDate, setWorkoutDate] = useState(todayStr);
  const [weeks, setWeeks] = useState('4');
  const [phase, setPhase] = useState('early_build');
  const [daysPerWeek, setDaysPerWeek] = useState('5');
  const [raceDay, setRaceDay] = useState('saturday');
  const [startDate, setStartDate] = useState(todayStr);
  const [excludedDays, setExcludedDays] = useState([]);
  const [excludedTypes, setExcludedTypes] = useState([]);
  const [singleVolume, setSingleVolume] = useState('standard');
  const [singleIntensity, setSingleIntensity] = useState('standard');
  const [weeklyMileage, setWeeklyMileage] = useState('standard');
  const [planIntensity, setPlanIntensity] = useState('standard');
  const [singleTarget, setSingleTarget] = useState('');
  const [planTarget, setPlanTarget] = useState('');
  const [singleOriginal, setSingleOriginal] = useState(null);
  const [singleEdited, setSingleEdited] = useState(false);

  const [single, setSingle] = useState(null);
  const [plan, setPlan] = useState(null);
  const [openWeeks, setOpenWeeks] = useState({ 1: true });
  const [assignedKeys, setAssignedKeys] = useState({});
  const [assigning, setAssigning] = useState(false);
  const [aiText, setAiText] = useState('');
  const [aiLoading, setAiLoading] = useState(false);

  const emails = useMemo(() => athletes.map(a => a.email).filter(Boolean), [athletes]);
  const athleteName = athletes.find(a => a.email === athleteEmail)?.full_name || '';

  // Stored PRs (coach-authorized read via getAthleteRecords).
  const { data: records, isLoading: recordsLoading } = useQuery({
    queryKey: ['athlete-records', athleteEmail],
    queryFn: async () => {
      const res = await base44.functions.invoke('getAthleteRecords', { athlete_email: athleteEmail });
      return res.data || {};
    },
    enabled: !!athleteEmail,
    staleTime: 60_000,
  });

  // Consented synced runs for the team; filtered to this athlete below.
  const { data: actData } = useQuery({
    queryKey: ['team-synced-activities', teamId, emails],
    queryFn: () => getTeamSyncedActivities({ teamId, athleteEmails: emails }),
    enabled: !!teamId && emails.length > 0,
    staleTime: 30_000,
  });

  // Consented daily wellness for this athlete.
  const { data: wellness } = useQuery({
    queryKey: ['athlete-synced-wellness', athleteEmail],
    queryFn: () => getAthleteSyncedWellness({ athleteEmail }),
    enabled: !!athleteEmail,
    staleTime: 60_000,
  });

  const storedPrs = useMemo(() => (records?.personal_records || []).filter(r => normalizeDistanceKey(r.distance_key)), [records]);

  // Auto-fill PR from stored records when the athlete changes (unless the coach typed one).
  useEffect(() => {
    if (!athleteEmail || prTouched || recordsLoading) return;
    const fit = estimateFitness({ records: storedPrs });
    if (fit && fit.source === 'stored_pr') {
      setPrDistance(fit.prDistance);
      setPrTime(formatSeconds(fit.prTimeSec));
    }
  }, [athleteEmail, storedPrs, recordsLoading, prTouched]);

  const context = useMemo(() => {
    const acts = (actData?.activities || []).filter(a => a && String(a.user_email || '').toLowerCase() === String(athleteEmail).toLowerCase());
    const metrics = (wellness?.metrics || []).map(m => {
      if (m && m.readiness_score == null) {
        const r = computeReadinessSummary(m);
        return r ? { ...m, readiness_score: r.score } : m;
      }
      return m;
    });
    return analyzeWearableContext({ activities: athleteEmail ? acts : [], metrics: athleteEmail ? metrics : [] });
  }, [actData, wellness, athleteEmail]);

  const fitness = useMemo(() => {
    const sec = parseTimeToSeconds(prTime);
    return estimateFitness({
      prDistance,
      prTimeSec: sec,
      vo2Max: vo2 ? Number(vo2) : null,
      records: prTouched ? [] : storedPrs,
    });
  }, [prDistance, prTime, vo2, storedPrs, prTouched]);

  const zones = useMemo(() => (fitness ? computePaceZones(fitness.vdot, units) : []), [fitness, units]);
  const predictions = useMemo(() => (fitness ? racePredictions(fitness.vdot) : []), [fitness]);

  const athletePlanned = useMemo(
    () => plannedWorkouts.filter(w => String(w.assigned_to || '').toLowerCase() === String(athleteEmail).toLowerCase()),
    [plannedWorkouts, athleteEmail],
  );

  const resetResults = () => { setSingle(null); setPlan(null); setAiText(''); setAssignedKeys({}); };

  const chooseAthlete = (email) => {
    setAthleteEmail(email);
    setPrTouched(false);
    setPrTime('');
    setVo2('');
    resetResults();
  };

  const applyPreset = (p) => {
    setPrDistance(p.distance);
    setPrTime(p.time);
    setExperience(p.experience);
    setPrTouched(true);
    resetResults();
  };

  const generate = () => {
    if (!fitness) {
      toast.error('Enter a recent race time (for example 5K 21:00) or a Garmin VO2 max first.');
      return;
    }
    setAiText('');
    setAssignedKeys({});
    if (mode === 'single') {
      const res = suggestWorkout({
        fitness, units, focus, date: workoutDate, experience, phase, context, recentPlanned: athletePlanned,
        excludedTypes, excludedDays, volume: singleVolume, intensity: singleIntensity,
        targetDistance: singleTarget.trim() === '' ? null : Number(singleTarget),
      });
      setSingle(res);
      setSingleOriginal(res ? JSON.parse(JSON.stringify(res.workout)) : null);
      setSingleEdited(false);
      setPlan(null);
    } else {
      const res = buildTrainingPlan({
        fitness, units, weeks: Number(weeks), phase, experience, daysPerWeek: Number(daysPerWeek),
        raceDay, startDate, context, excludedDays, excludedTypes,
        weeklyMileage, workoutIntensity: planIntensity,
        // The custom peak is typed in the coach's units; the engine works in miles.
        targetWeeklyMiles: planTarget.trim() === '' || !(Number(planTarget) > 0)
          ? null
          : (units === 'km' ? Number(planTarget) / KM_PER_MI : Number(planTarget)),
      });
      setPlan(res);
      setSingle(null);
      setOpenWeeks({ 1: true });
    }
  };

  const existingKeys = useMemo(() => new Set(athletePlanned.map(w => String(w.scheduled_date).slice(0, 10) + '|' + w.title)), [athletePlanned]);

  const assignPayloads = async (items, label) => {
    if (!athleteEmail) { toast.error('Pick an athlete first.'); return; }
    const payloads = [];
    let skipped = 0;
    for (const { w, key } of items) {
      const p = toPlannedWorkoutPayload(w, { athleteEmail, teamId, units });
      if (!p) continue;
      if (existingKeys.has(p.scheduled_date + '|' + p.title) || assignedKeys[key]) { skipped++; continue; }
      payloads.push({ p, key });
    }
    if (!payloads.length) {
      toast.info(skipped ? 'These workouts are already on this athlete\'s calendar.' : 'Nothing to assign.');
      return;
    }
    setAssigning(true);
    try {
      if (payloads.length === 1) await base44.entities.PlannedWorkout.create(payloads[0].p);
      else await base44.entities.PlannedWorkout.bulkCreate(payloads.map(x => x.p));
      setAssignedKeys(prev => {
        const next = { ...prev };
        payloads.forEach(x => { next[x.key] = true; });
        return next;
      });
      qc.invalidateQueries({ queryKey: ['planned-workouts'] });
      qc.invalidateQueries({ queryKey: ['assigned-plan-workouts'], exact: false });
      qc.invalidateQueries({ queryKey: ['direct-assigned-workouts'], exact: false });
      toast.success(label + ' assigned to ' + (athleteName || 'athlete') + '!' + (skipped ? ' (' + skipped + ' already on the calendar, skipped)' : ''));
    } catch (e) {
      toast.error('Could not assign. Please try again.');
    } finally {
      setAssigning(false);
    }
  };

  const explainWithAi = async () => {
    const workout = single?.workout || null;
    const anon = buildAnonymizedCoachData({
      vdot: fitness?.vdot,
      pr_distance: fitness?.prDistance,
      pr_time_sec: fitness?.prTimeSec,
      vo2_max: vo2 ? Number(vo2) : null,
      avg_weekly_miles: context.avgWeeklyMi,
      readiness_score: context.readinessScore,
      sleep_hours: context.sleepHours,
      season_phase: plan ? plan.phase : phase,
      experience_level: experience,
      workout,
      plan_summary: plan ? plan.weeks.length + ' week plan, ' + plan.daysPerWeek + ' days per week' : null,
    });
    setAiLoading(true);
    try {
      // InvokeLLM is blocked from direct browser calls, so go through a backend function.
      const res = await base44.functions.invoke('explainCoachWorkout', { data: anon });
      const payload = res?.data ?? res;
      const text = typeof payload === 'string' ? payload : (payload?.explanation || '');
      setAiText(text ? stripMarkup(String(text).slice(0, 1200)) : localCoachExplanation(anon));
    } catch (_e) {
      setAiText(localCoachExplanation(anon));
    } finally {
      setAiLoading(false);
    }
  };

  const saveSingle = (next) => { setSingle(s => (s ? { ...s, workout: { ...next } } : s)); setSingleEdited(true); };
  const resetSingle = () => { if (singleOriginal) setSingle(s => (s ? { ...s, workout: JSON.parse(JSON.stringify(singleOriginal)) } : s)); setSingleEdited(false); };
  const updatePlanDay = (wi, di, patch) => setPlan(p => {
    if (!p) return p;
    const weeksCopy = p.weeks.map((w, i) => {
      if (i !== wi) return w;
      const days = w.days.map((d, j) => (j !== di ? d : { ...patch, weekday: d.weekday, date: d.date, edited: true }));
      return { ...w, days, totalKm: days.reduce((a, d) => a + (d.rest ? 0 : (d.distanceKm || 0)), 0) };
    });
    return { ...p, weeks: weeksCopy };
  });

  const planItems = (weekFilter = null) => {
    if (!plan) return [];
    const items = [];
    plan.weeks.forEach((w, wi) => {
      if (weekFilter != null && wi !== weekFilter) return;
      w.days.forEach((d, di) => { if (!d.rest) items.push({ w: d, key: wi + '-' + di }); });
    });
    return items;
  };

  const lowRecovery = (context.readinessScore != null && context.readinessScore < 50) || (context.sleepHours != null && context.sleepHours < 6);
  const prInvalid = prTime && !parseTimeToSeconds(prTime);

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-primary/20 bg-gradient-to-br from-primary/10 via-card to-card p-4">
        <div className="flex items-center gap-2">
          <Sparkles className="w-5 h-5 text-primary" />
          <h2 className="font-bold text-lg">AI Coach</h2>
          <Badge variant="secondary" className="text-[10px]">Beginner friendly</Badge>
        </div>
        <p className="text-sm text-muted-foreground mt-1">
          New to coaching cross country? Pick an athlete, check their pace zones, and get a ready-to-assign workout or training plan with plain-English explanations.
        </p>
      </div>

      {/* STEP 1 */}
      <section className="rounded-2xl bg-card border border-border shadow-sm p-4">
        <StepHeader n={1} title="Pick an athlete" sub="We'll fill in their saved personal best and recent Garmin training when available." />
        <div className="grid md:grid-cols-2 gap-3">
          <div>
            <Label className="text-xs">Athlete</Label>
            <Select value={athleteEmail} onValueChange={chooseAthlete}>
              <SelectTrigger className="h-9"><SelectValue placeholder={athletes.length ? 'Choose an athlete' : 'No active athletes on this team'} /></SelectTrigger>
              <SelectContent>
                {athletes.map(a => <SelectItem key={a.email} value={a.email}>{a.full_name || a.email}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs">Experience level</Label>
            <Select value={experience} onValueChange={v => { setExperience(v); resetResults(); }}>
              <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.values(EXPERIENCE_LEVELS).map(e => <SelectItem key={e.key} value={e.key}>{e.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs">Personal best distance</Label>
            <Select value={prDistance} onValueChange={v => { setPrDistance(v); setPrTouched(true); resetResults(); }}>
              <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                {['5k', '3200m', '1600m', '1mile', '800m'].map(k => <SelectItem key={k} value={k}>{PR_DISTANCES[k].label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs">Personal best time</Label>
            <Input className="h-9" placeholder="e.g. 19:30" value={prTime} onChange={e => { setPrTime(e.target.value); setPrTouched(true); resetResults(); }} />
            {prInvalid && <p className="text-[11px] text-destructive mt-1">Use minutes:seconds, like 19:30.</p>}
            {athleteEmail && !recordsLoading && !storedPrs.length && !prTime && (
              <p className="text-[11px] text-muted-foreground mt-1">No saved personal best found. Type a recent race time or use a preset.</p>
            )}
          </div>
          <div>
            <Label className="text-xs">Garmin VO2 max (optional)</Label>
            <Input className="h-9" type="number" min="20" max="90" placeholder="e.g. 48" value={vo2} onChange={e => { setVo2(e.target.value); resetResults(); }} />
            <p className="text-[11px] text-muted-foreground mt-1">Used only if no race time is available. Find it in Garmin Connect under Performance Stats.</p>
          </div>
          <div>
            <Label className="text-xs">Quick examples</Label>
            <div className="flex flex-wrap gap-1.5 mt-1">
              {PRESETS.map(p => (
                <button key={p.label} type="button" onClick={() => applyPreset(p)}
                  className="text-[11px] px-2 py-1 rounded-full border border-border bg-muted/50 hover:bg-muted">
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* STEP 2 */}
      <section className="rounded-2xl bg-card border border-border shadow-sm p-4">
        <StepHeader n={2} title="Their pace zones and fitness" sub="Calculated automatically from the race time or VO2 max." />
        {!fitness ? (
          <p className="text-sm text-muted-foreground">Enter a personal best time or VO2 max above to see personalized training paces.</p>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge className="gap-1"><ShieldCheck className="w-3 h-3" /> Fitness score {fitness.vdot.toFixed(1)}</Badge>
              <span className="text-xs text-muted-foreground">{fitnessLabel(fitness.vdot)}</span>
              <span className="text-xs text-muted-foreground">
                · Based on {fitness.source === 'vo2max' ? 'Garmin VO2 max ' + fitness.vo2Max : (PR_DISTANCES[fitness.prDistance]?.label || '') + ' ' + formatSeconds(fitness.prTimeSec) + (fitness.source === 'stored_pr' ? ' (saved PR)' : '')}
              </span>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
              {zones.map(z => (
                <div key={z.key} className={cn('rounded-xl border p-2.5', ZONE_STYLES[z.color])}>
                  <p className="text-[11px] font-bold">{z.name}</p>
                  <p className="text-sm font-bold mt-0.5">{z.display}</p>
                  <p className="text-[10px] mt-1 opacity-90 leading-snug">{z.plain}</p>
                </div>
              ))}
            </div>
            <div className="grid md:grid-cols-2 gap-2">
              <div className="rounded-xl bg-muted/40 border border-border/50 p-3">
                <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground mb-1">Equivalent race times</p>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                  {predictions.map(p => <span key={p.key}><span className="text-muted-foreground">{p.label}:</span> <span className="font-semibold">{p.display}</span></span>)}
                </div>
              </div>
              <div className="rounded-xl bg-muted/40 border border-border/50 p-3">
                <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground mb-1">Recent training and recovery</p>
                {!athleteEmail ? (
                  <p className="text-xs text-muted-foreground">Pick an athlete to load shared Garmin data.</p>
                ) : (
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                    <span><span className="text-muted-foreground">Avg weekly:</span> <span className="font-semibold">{context.avgWeeklyMi != null ? distText(context.avgWeeklyKm, units) : 'No shared runs'}</span></span>
                    <span><span className="text-muted-foreground">Longest run:</span> <span className="font-semibold">{context.longestRunKm ? distText(context.longestRunKm, units) : '—'}</span></span>
                    <span><span className="text-muted-foreground">Readiness:</span> <span className="font-semibold">{context.readinessScore != null ? Math.round(context.readinessScore) : '—'}</span></span>
                    <span><span className="text-muted-foreground">Sleep:</span> <span className="font-semibold">{context.sleepHours != null ? formatSleep(context.sleepHours * 3600) : '—'}</span></span>
                  </div>
                )}
              </div>
            </div>
            {lowRecovery && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>Recovery looks low{context.readinessScore != null && context.readinessScore < 50 ? ' (readiness ' + Math.round(context.readinessScore) + ')' : ''}{context.sleepHours != null && context.sleepHours < 6 ? ' (sleep ' + context.sleepHours.toFixed(1) + ' h)' : ''}. We'll recommend an easy or recovery day instead of hard intervals.</span>
              </div>
            )}
          </div>
        )}
      </section>

      {/* STEP 3 */}
      <section className="rounded-2xl bg-card border border-border shadow-sm p-4">
        <StepHeader n={3} title="Generate and assign" sub="Review the suggestion, tweak anything, then assign it straight to the athlete's calendar." />
        <div className="inline-flex rounded-lg bg-muted p-1 mb-3">
          {[['single', 'Single Workout'], ['plan', 'Multi-Week Plan']].map(([k, l]) => (
            <button key={k} type="button" onClick={() => { setMode(k); }}
              className={cn('px-3 py-1.5 text-xs font-medium rounded-md transition-colors', mode === k ? 'bg-background shadow text-foreground' : 'text-muted-foreground')}>
              {l}
            </button>
          ))}
        </div>

        {mode === 'single' ? (
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <Label className="text-xs">Goal / focus</Label>
              <Select value={focus} onValueChange={setFocus}>
                <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>{WORKOUT_FOCUSES.map(f => <SelectItem key={f.key} value={f.key}>{f.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">Date</Label>
              <Input type="date" className="h-9" value={workoutDate} onChange={e => setWorkoutDate(e.target.value)} />
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <div>
              <Label className="text-xs">Plan length</Label>
              <Select value={weeks} onValueChange={setWeeks}>
                <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">1 week</SelectItem>
                  <SelectItem value="2">2 weeks</SelectItem>
                  <SelectItem value="4">4 weeks</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">Season phase</Label>
              <Select value={phase} onValueChange={setPhase}>
                <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>{Object.values(SEASON_PHASES).map(p => <SelectItem key={p.key} value={p.key}>{p.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">Training days / week</Label>
              <Select value={daysPerWeek} onValueChange={setDaysPerWeek}>
                <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>{['4', '5', '6'].map(d => <SelectItem key={d} value={d}>{d} days</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">Race day (optional)</Label>
              <Select value={raceDay} onValueChange={setRaceDay}>
                <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No races</SelectItem>
                  {['wednesday', 'thursday', 'friday', 'saturday'].map(d => <SelectItem key={d} value={d}>{d[0].toUpperCase() + d.slice(1)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">Start date</Label>
              <Input type="date" className="h-9" value={startDate} onChange={e => setStartDate(e.target.value)} />
            </div>
          </div>
        )}
        {mode === 'plan' && (
          <p className="text-[11px] text-muted-foreground mt-2">{SEASON_PHASES[phase]?.plain} Plans start on the Monday of the chosen week. Race day is used for Mid-Season and Championship phases.</p>
        )}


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
          {mode === 'single' ? (
            <>
              <LevelFilter label="Workout Mileage / Volume" value={singleVolume} onChange={setSingleVolume}
                options={MILEAGE_OPTIONS} disabled={singleTarget.trim() !== ''}
                hints={{
                  very_low: 'About 35% less distance than usual. Good for a lighter day or a runner who needs less.',
                  low: 'About 18% less distance than usual, while keeping a sensible warm-up and cool-down.',
                  standard: 'The usual distance for this athlete and workout.',
                  high: 'About 25% more distance than usual, adding distance mainly to the main part of the workout.',
                  very_high: 'About 55% more distance than usual, for higher-mileage runners.',
                }} />
              <div className="flex flex-wrap items-center gap-2">
                <Label htmlFor="single-target-distance" className="text-xs font-semibold">Target distance (optional)</Label>
                <Input id="single-target-distance" type="number" inputMode="decimal" min="1" step="0.5"
                  className="h-8 w-36 text-xs" placeholder={'e.g. ' + (units === 'km' ? '13 km' : '8 mi')}
                  value={singleTarget} onChange={e => setSingleTarget(e.target.value)} />
                <span className="text-[11px] text-muted-foreground">{units === 'km' ? 'km' : 'mi'}{singleTarget.trim() !== '' ? ' · overrides the preset' : ''}</span>
                {singleTarget.trim() !== '' && (
                  <button type="button" className="text-[11px] underline text-muted-foreground" onClick={() => setSingleTarget('')}>Clear</button>
                )}
              </div>
              <LevelFilter label="Workout Intensity" value={singleIntensity} onChange={setSingleIntensity}
                hints={{
                  lower: 'Gentler effort and slower paces, with fewer hard repeats.',
                  standard: 'The usual effort for this workout.',
                  higher: 'Slightly sharper effort and denser quality work, still within safe high school limits.',
                }} />
            </>
          ) : (
            <>
              <LevelFilter label="Weekly Mileage" value={weeklyMileage} onChange={setWeeklyMileage}
                options={MILEAGE_OPTIONS} disabled={planTarget.trim() !== ''}
                hints={{
                  very_low: 'About 38% less running each week. Good for runners who need much less mileage.',
                  low: 'About 20% less running each week.',
                  standard: 'The usual weekly mileage for this athlete.',
                  high: 'About 25% more running each week, within a safe high school range.',
                  very_high: 'About 70% more running each week, for higher-mileage runners such as a varsity athlete near 60 miles per week.',
                }} />
              <div className="flex flex-wrap items-center gap-2">
                <Label htmlFor="plan-target-peak" className="text-xs font-semibold">Target peak weekly {units === 'km' ? 'kilometers' : 'miles'} (optional)</Label>
                <Input id="plan-target-peak" type="number" inputMode="decimal" min="1" step="1"
                  className="h-8 w-40 text-xs" placeholder={'Auto (or e.g. ' + (units === 'km' ? '95' : '60') + ')'}
                  value={planTarget} onChange={e => setPlanTarget(e.target.value)} />
                <span className="text-[11px] text-muted-foreground">{units === 'km' ? 'km' : 'mi'}/wk{planTarget.trim() !== '' ? ' · overrides the preset' : ''}</span>
                {planTarget.trim() !== '' && (
                  <button type="button" className="text-[11px] underline text-muted-foreground" onClick={() => setPlanTarget('')}>Clear</button>
                )}
              </div>
              <LevelFilter label="Workout Intensity" value={planIntensity} onChange={setPlanIntensity}
                hints={{
                  lower: 'Mostly easy aerobic running and relaxed strides. Good for building a base.',
                  standard: 'The usual mix of easy days and harder workouts.',
                  higher: 'Sharper quality workouts, with easy or rest days between hard days. Good for race sharpening.',
                }} />
            </>
          )}
          {((mode === 'single' && single && (single.volume !== singleVolume || single.intensity !== singleIntensity || targetChanged(single.targetDistance, singleTarget, units))) ||
            (mode === 'plan' && plan && ((plan.weeklyMileage || 'standard') !== weeklyMileage || (plan.workoutIntensity || 'standard') !== planIntensity || targetChanged(plan.targetWeeklyMiles, planTarget, units)))) && (
            <p className="text-[11px] text-amber-700 dark:text-amber-400">
              Filters changed. Click {mode === 'single' ? 'Suggest Workout' : 'Build Training Plan'} to generate an updated {mode === 'single' ? 'workout' : 'plan'}.
            </p>
          )}
          {mode === 'plan' && excludedDays.length > 0 && Number(daysPerWeek) > 7 - excludedDays.length && (
            <p className="text-[11px] text-amber-700 dark:text-amber-400">
              You picked {daysPerWeek} days/week with {excludedDays.length} day{excludedDays.length === 1 ? '' : 's'} off, so the plan will run {Math.max(0, 7 - excludedDays.length)} day{7 - excludedDays.length === 1 ? '' : 's'}/week on the allowed days.
            </p>
          )}
        </div>

        <Button className="mt-3 gap-2 w-full sm:w-auto" onClick={generate} disabled={!fitness}>
          <Sparkles className="w-4 h-4" /> {mode === 'single' ? 'Suggest Workout' : 'Build Training Plan'}
        </Button>

        {/* Single result */}
        {single && (
          <div className="mt-4 space-y-3">
            <WorkoutCard w={{ ...single.workout, weekday: null }} units={units} mode="single" onSave={saveSingle} onReset={resetSingle} edited={singleEdited} assigned={!!assignedKeys.single} />
            {single.filterBadges?.some(b => !(single.workout.adjustmentBadges || []).includes(b)) && (
              <div className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">Filters applied:
                {single.filterBadges.filter(b => !(single.workout.adjustmentBadges || []).includes(b)).map((b, i) => <Badge key={i} variant="outline" className="text-[10px]">{b}</Badge>)}
              </div>
            )}
            <div className="rounded-xl border border-primary/20 bg-primary/5 p-3">
              <p className="text-xs font-bold flex items-center gap-1 mb-1"><Info className="w-3.5 h-3.5 text-primary" /> Why this workout?</p>
              <ul className="text-xs space-y-1 list-disc pl-4">{single.why.map((t, i) => <li key={i}>{t}</li>)}</ul>
            </div>
            {single.watchFor.length > 0 && (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3">
                <p className="text-xs font-bold flex items-center gap-1 mb-1"><AlertTriangle className="w-3.5 h-3.5" /> What to watch for</p>
                <ul className="text-xs space-y-1 list-disc pl-4">{single.watchFor.map((t, i) => <li key={i}>{t}</li>)}</ul>
              </div>
            )}
            <Button className="gap-2 w-full sm:w-auto" disabled={assigning || !athleteEmail || assignedKeys.single}
              onClick={() => assignPayloads([{ w: single.workout, key: 'single' }], 'Workout')}>
              {assigning ? <Loader2 className="w-4 h-4 animate-spin" /> : <CalendarPlus className="w-4 h-4" />}
              {assignedKeys.single ? 'Assigned' : 'Assign Workout'}
            </Button>
            {!athleteEmail && <p className="text-[11px] text-muted-foreground">Pick an athlete in step 1 to assign this workout.</p>}
          </div>
        )}

        {/* Plan result */}
        {plan && (
          <div className="mt-4 space-y-3">
            <div className="rounded-xl border border-primary/20 bg-primary/5 p-3">
              <p className="text-xs font-bold flex items-center gap-1 mb-1"><Info className="w-3.5 h-3.5 text-primary" /> How this plan works</p>
              <ul className="text-xs space-y-1 list-disc pl-4">{plan.notes.map((t, i) => <li key={i}>{t}</li>)}</ul>
              <div className="flex flex-wrap items-center gap-1 mt-2 text-[11px] text-muted-foreground">Filters applied:
                {[
                  ...(!plan.weeklyMileage ? ['Weekly Mileage: Standard', 'Workout Intensity: Standard'] : []),
                  ...(plan.filterBadges || []),
                ].map((b, i) => <Badge key={i} variant="outline" className="text-[10px]">{b}</Badge>)}
              </div>
            </div>
            {plan.weeks.map((w, wi) => {
              const open = !!openWeeks[w.index];
              const weekAssigned = w.days.every((d, di) => d.rest || assignedKeys[wi + '-' + di]);
              return (
                <div key={w.index} className="rounded-xl border border-border overflow-hidden">
                  <button type="button" className="w-full flex items-center justify-between gap-2 p-3 bg-muted/30 text-left"
                    onClick={() => setOpenWeeks(o => ({ ...o, [w.index]: !o[w.index] }))}>
                    <div>
                      <p className="text-sm font-bold">Week {w.index} · {distText(w.totalKm, units)}</p>
                      <div className="flex flex-wrap gap-1 mt-1">
                        {w.badges.map((b, i) => <Badge key={i} variant="secondary" className="text-[10px]">{b}</Badge>)}
                      </div>
                    </div>
                    {open ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  </button>
                  {open && (
                    <div className="p-3 space-y-2">
                      {w.days.map((d, di) => (
                        <WorkoutCard key={di} w={d} units={units} mode="plan" edited={!!d.edited} assigned={!!assignedKeys[wi + '-' + di]}
                          onSave={(next) => updatePlanDay(wi, di, next)} />
                      ))}
                      <Button variant="outline" size="sm" className="gap-1 text-xs" disabled={assigning || !athleteEmail || weekAssigned}
                        onClick={() => assignPayloads(planItems(wi), 'Week ' + w.index)}>
                        <CalendarPlus className="w-3.5 h-3.5" /> {weekAssigned ? 'Week assigned' : 'Assign Week ' + w.index}
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
            <Button className="gap-2 w-full sm:w-auto" disabled={assigning || !athleteEmail}
              onClick={() => assignPayloads(planItems(), 'Training plan')}>
              {assigning ? <Loader2 className="w-4 h-4 animate-spin" /> : <CalendarPlus className="w-4 h-4" />} Assign Entire Plan
            </Button>
            {!athleteEmail && <p className="text-[11px] text-muted-foreground">Pick an athlete in step 1 to assign this plan.</p>}
          </div>
        )}

        {(single || plan) && (
          <div className="mt-4 border-t border-border pt-3">
            <Button variant="ghost" size="sm" className="gap-1 text-xs" onClick={explainWithAi} disabled={aiLoading}
              title={plan ? 'See a plain-English breakdown of this training plan' : 'See a plain-English breakdown of this workout'}>
              {aiLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />} {plan ? 'Plan Breakdown' : 'Workout Breakdown'}
            </Button>
            <p className="text-[10px] text-muted-foreground mt-1">Optional. Sends only anonymous training numbers (no names, emails, or personal details).</p>
            {aiText && (
              <div className="mt-2 rounded-lg bg-muted/40 p-3" aria-live="polite">
                <p className="text-xs font-bold mb-1">{plan ? 'Plan Breakdown' : 'Workout Breakdown'}</p>
                <p className="text-xs whitespace-pre-line">{stripMarkup(aiText)}</p>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

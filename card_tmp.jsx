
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
  const startEdit = () => { setDraft({ ...w }); setEditing(true); };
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
  const updateLive = (d) => { setDraft(d); };

  return (
    <div className="rounded-xl border border-border bg-card p-3 space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className={cn('w-2.5 h-2.5 rounded-full shrink-0', KIND_DOT[w.kind] || 'bg-primary')} />
            {w.weekday && <span className="text-xs text-muted-foreground">{w.weekday}</span>}
            <span className="font-semibold text-sm">{w.rest ? 'Rest day' : w.title}</span>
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

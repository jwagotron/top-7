import React, { useMemo } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { format } from 'date-fns';
import {
  CalendarDays, CheckCircle2, ChevronRight, MapPin, Users, Plus,
  AlertTriangle, Activity, Heart, Clock, Sparkles,
} from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { parseDateOnly } from '@/lib/dateUtils';
import { useUnits } from '@/hooks/useUnits';
import { getTeamSyncedActivities, getAthleteSyncedWellness } from '@/lib/wearables/api';
import { activityLocalDate } from '@/lib/athleteActivityStats';
import {
  groupTeamUpcoming, teamWeekAdherence, missedAssignments, relativeDay,
  toLocalDateStr, addDaysStr, paceFromSecPerKm,
} from '@/lib/dashboardHome';
import { computeReadinessSummary, formatSleep } from '@/lib/readiness';

const pretty = (s) => (s ? String(s).replace(/_/g, ' ') : '');

function Kpi({ icon: Icon, value, label, sub, tone = 'primary' }) {
  const tones = {
    primary: 'bg-primary/10 text-primary',
    secondary: 'bg-secondary/10 text-secondary',
    accent: 'bg-accent/10 text-accent',
    destructive: 'bg-destructive/10 text-destructive',
  };
  return (
    <div className="bg-card border border-border rounded-xl p-3 flex items-start gap-2 min-w-0">
      <div className={cn('w-8 h-8 rounded-lg flex items-center justify-center shrink-0', tones[tone])}>
        <Icon className="w-4 h-4" />
      </div>
      <div className="min-w-0">
        <p className="text-lg font-bold leading-none truncate">{value}</p>
        <p className="text-[10px] text-muted-foreground mt-0.5">{label}</p>
        {sub && <p className="text-[10px] text-muted-foreground/70 truncate">{sub}</p>}
      </div>
    </div>
  );
}

/**
 * Coach home overview: this-week team KPIs, upcoming team workouts,
 * athletes needing attention, and recent shared team runs.
 */
export default function CoachHomeOverview({
  teamId,
  athletes = [],
  plannedWorkouts = [],
  completions = [],
  onAssign,
  onViewDate,
  onEditWorkout,
  onOpenAiCoach,
}) {
  const navigate = useNavigate();
  const { units, toDisplay, label } = useUnits();
  const today = new Date();
  const todayStr = toLocalDateStr(today);
  const emails = useMemo(() => athletes.map(a => a.email).filter(Boolean), [athletes]);
  const nameOf = (email) => athletes.find(a => String(a.email).toLowerCase() === String(email).toLowerCase())?.full_name || email;

  // Shared (consented) team activities for mileage + recent runs.
  const { data: actData, isLoading: actsLoading } = useQuery({
    queryKey: ['team-synced-activities', teamId, emails],
    queryFn: () => getTeamSyncedActivities({ teamId, athleteEmails: emails }),
    enabled: !!teamId && emails.length > 0,
    staleTime: 30_000,
  });
  const activities = useMemo(
    () => (actData?.activities || []).filter(a => a && (!a.import_status || a.import_status === 'imported')),
    [actData]
  );

  // Team feedback (soreness flags).
  const { data: feedback = [] } = useQuery({
    queryKey: ['athlete-feedback', teamId, 'all'],
    queryFn: async () => {
      const res = await base44.functions.invoke('getTeamFeedback', { team_id: teamId });
      return res.data?.feedback || [];
    },
    enabled: !!teamId,
    staleTime: 30_000,
  });

  // Consented wellness per athlete (server filters by each athlete's share consent).
  const wellness = useQueries({
    queries: emails.slice(0, 40).map(email => ({
      queryKey: ['athlete-synced-wellness', email],
      queryFn: () => getAthleteSyncedWellness({ athleteEmail: email }),
      enabled: !!teamId,
      staleTime: 60_000,
    })),
  });

  const adherence = teamWeekAdherence(plannedWorkouts, completions, today);
  const upcoming = groupTeamUpcoming(plannedWorkouts, completions, { today, days: 14, limit: 6 });

  const weekStart = adherence.weekStart;
  const weekActs = activities.filter(a => {
    const d = activityLocalDate(a);
    return d && d >= weekStart && d <= todayStr;
  });
  const teamKm = weekActs.reduce((s, a) => s + (Number(a.distance_m) || 0) / 1000, 0);
  const activeAthletes = new Set(weekActs.map(a => String(a.user_email || '').toLowerCase()).filter(Boolean)).size;

  // ── Needs attention ──
  const attention = [];
  const missed = missedAssignments(plannedWorkouts, completions, { today, lookbackDays: 7 });
  const missedByAthlete = new Map();
  for (const w of missed) {
    const e = String(w.assigned_to || '').toLowerCase();
    if (!e) continue;
    missedByAthlete.set(e, (missedByAthlete.get(e) || 0) + 1);
  }
  for (const [e, n] of missedByAthlete) {
    attention.push({ key: `missed-${e}`, name: nameOf(e), reason: `${n} workout${n > 1 ? 's' : ''} not marked complete in the last 7 days`, tone: 'warn' });
  }
  const recentFrom = addDaysStr(todayStr, -3);
  for (const f of feedback) {
    if (!f || !['moderate', 'severe'].includes(f.soreness)) continue;
    const when = String(f.created_date || '').slice(0, 10);
    if (when && when < recentFrom) continue;
    attention.push({ key: `sore-${f.id}`, name: nameOf(f.athlete_email), reason: `Reported ${f.soreness} soreness${f.notes ? `: "${String(f.notes).slice(0, 60)}"` : ''}`, tone: f.soreness === 'severe' ? 'bad' : 'warn' });
  }
  wellness.forEach((q, i) => {
    const rows = (q.data?.metrics || []).filter(m => m && m.date);
    if (!rows.length) return;
    const latest = [...rows].sort((a, b) => (a.date < b.date ? 1 : -1))[0];
    if (String(latest.date).slice(0, 10) < addDaysStr(todayStr, -2)) return;
    const r = computeReadinessSummary(latest);
    const sleep = formatSleep(latest.sleep_seconds);
    if (r && r.score < 50) {
      attention.push({ key: `ready-${emails[i]}`, name: nameOf(emails[i]), reason: `Low Top 7 Readiness (${r.score}/100)${sleep ? `, slept ${sleep}` : ''}`, tone: 'warn' });
    } else if (latest.sleep_seconds != null && latest.sleep_seconds > 0 && latest.sleep_seconds < 6 * 3600) {
      attention.push({ key: `sleep-${emails[i]}`, name: nameOf(emails[i]), reason: `Short sleep (${sleep})`, tone: 'warn' });
    }
  });

  const recentRuns = [...activities]
    .sort((a, b) => new Date(b.started_at) - new Date(a.started_at))
    .slice(0, 6);

  return (
    <div className="space-y-4">
      {/* This week KPIs */}
      <div>
        <p className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground/60 mb-2">Team this week</p>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
          <Kpi
            icon={CheckCircle2}
            tone="secondary"
            value={adherence.rate == null ? '—' : `${adherence.rate}%`}
            label="Adherence (due so far)"
            sub={adherence.due ? `${adherence.completed}/${adherence.due} done · ${adherence.assignedThisWeek} assigned this week` : 'Nothing due yet this week'}
          />
          <Kpi icon={MapPin} value={actsLoading ? '…' : `${toDisplay(teamKm).toFixed(1)} ${label}`} label="Team mileage" sub="Shared watch activities" />
          <Kpi icon={Users} tone="accent" value={actsLoading ? '…' : `${activeAthletes}/${emails.length}`} label="Active athletes" sub="Synced a run this week" />
          <Kpi icon={AlertTriangle} tone={adherence.missed ? 'destructive' : 'primary'} value={adherence.missed} label="Not completed (due)" sub="Scheduled earlier this week" />
        </div>
      </div>

      {onOpenAiCoach && (
        <button
          type="button"
          onClick={onOpenAiCoach}
          className="w-full flex items-center gap-3 rounded-2xl border border-primary/25 bg-primary/5 hover:bg-primary/10 p-3 text-left transition-colors"
        >
          <div className="w-9 h-9 rounded-xl bg-primary/15 text-primary flex items-center justify-center shrink-0">
            <Sparkles className="w-5 h-5" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-bold">Not sure what to assign? Try AI Coach</p>
            <p className="text-xs text-muted-foreground">Get workouts and training plans built from each athlete's personal bests and Garmin data, explained in plain English.</p>
          </div>
          <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
        </button>
      )}

      <div className="grid lg:grid-cols-2 gap-4">
        {/* Upcoming team workouts */}
        <section className="rounded-2xl bg-card border border-border shadow-sm">
          <div className="px-4 pt-4 pb-2 flex items-center justify-between gap-2">
            <h3 className="text-base font-bold tracking-tight flex items-center gap-2">
              <CalendarDays className="w-4 h-4 text-primary" /> Upcoming Team Workouts
            </h3>
            <Button size="sm" variant="outline" className="h-7 text-xs gap-1" onClick={() => onAssign?.()}>
              <Plus className="w-3.5 h-3.5" /> Assign
            </Button>
          </div>
          <div className="px-3 pb-3 space-y-2">
            {upcoming.length === 0 ? (
              <div className="text-center py-5 px-2">
                <p className="text-sm font-medium">No team workouts scheduled in the next 14 days</p>
                <p className="text-xs text-muted-foreground mt-1">Assign a workout so athletes see it on their home screen.</p>
              </div>
            ) : upcoming.map(g => {
              const rel = relativeDay(g.date, todayStr);
              const d = parseDateOnly(g.date);
              return (
                <div key={g.key} className="flex items-start gap-3 p-2.5 rounded-xl bg-muted/40 border border-border/40">
                  <div className={cn(
                    'w-11 shrink-0 rounded-lg flex flex-col items-center justify-center py-1 border',
                    rel === 'today' ? 'bg-primary text-primary-foreground border-primary' : 'bg-background text-foreground border-border/50'
                  )}>
                    <span className="text-[10px] font-bold uppercase leading-none">{format(d, 'EEE')}</span>
                    <span className="text-base font-bold leading-tight">{format(d, 'd')}</span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold truncate">{g.title}</p>
                    <div className="flex flex-wrap gap-x-2 text-[11px] text-muted-foreground">
                      {(rel === 'today' || rel === 'tomorrow') && <span className="font-bold uppercase text-primary">{rel}</span>}
                      {g.run_type && <span className="capitalize">{pretty(g.run_type)}</span>}
                      {g.target_distance_km > 0 && <span>{toDisplay(g.target_distance_km).toFixed(1)} {label}</span>}
                      {g.target_duration_minutes > 0 && <span>{g.target_duration_minutes} min</span>}
                      <span>{g.athleteCount} athlete{g.athleteCount === 1 ? '' : 's'}</span>
                      {rel === 'today' && <span className="font-semibold text-secondary">{g.completed}/{g.assigned} done</span>}
                    </div>
                  </div>
                  <div className="flex flex-col gap-1 shrink-0">
                    <button type="button" onClick={() => onViewDate?.(d)} className="text-[11px] font-semibold text-primary hover:underline">View</button>
                    {g.ids.length === 1 && (
                      <button type="button" onClick={() => onEditWorkout?.(g.sample)} className="text-[11px] font-semibold text-muted-foreground hover:underline">Edit</button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Needs attention */}
        <section className="rounded-2xl bg-card border border-border shadow-sm">
          <div className="px-4 pt-4 pb-2">
            <h3 className="text-base font-bold tracking-tight flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-accent" /> Athletes Needing Attention
            </h3>
          </div>
          <div className="px-3 pb-3 space-y-2">
            {emails.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-5">Invite athletes to start tracking.</p>
            ) : attention.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-5">Nothing flagged. No missed workouts, soreness reports, or low recovery in shared data.</p>
            ) : attention.slice(0, 8).map(a => (
              <div key={a.key} className={cn('flex items-start gap-2 p-2.5 rounded-xl border', a.tone === 'bad' ? 'bg-destructive/5 border-destructive/30' : 'bg-accent/5 border-accent/30')}>
                <AlertTriangle className={cn('w-4 h-4 shrink-0 mt-0.5', a.tone === 'bad' ? 'text-destructive' : 'text-accent')} />
                <div className="min-w-0">
                  <p className="text-sm font-semibold truncate">{a.name}</p>
                  <p className="text-xs text-muted-foreground break-words">{a.reason}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Recent team runs */}
      <section className="rounded-2xl bg-card border border-border shadow-sm">
        <div className="px-4 pt-4 pb-2 flex items-center justify-between">
          <h3 className="text-base font-bold tracking-tight flex items-center gap-2">
            <Activity className="w-4 h-4 text-primary" /> Recent Team Runs
          </h3>
          <Badge variant="outline" className="text-[10px]">Shared only</Badge>
        </div>
        <div className="px-3 pb-3 space-y-2">
          {actsLoading ? (
            <p className="text-sm text-muted-foreground py-4 text-center">Loading…</p>
          ) : recentRuns.length === 0 ? (
            <p className="text-sm text-muted-foreground py-4 text-center">No shared watch activities yet. Runs appear here when athletes connect a watch and share workouts with you.</p>
          ) : recentRuns.map(a => {
            const km = (Number(a.distance_m) || 0) / 1000;
            const secs = Number(a.moving_sec) > 0 ? Number(a.moving_sec) : Number(a.elapsed_sec) || 0;
            const pace = a.avg_pace_sec_per_km ? `${paceFromSecPerKm(a.avg_pace_sec_per_km, units)} ${units === 'mi' ? '/mi' : '/km'}` : null;
            const d = activityLocalDate(a);
            return (
              <button
                key={a.id}
                type="button"
                onClick={() => navigate(`/activities/${a.id}`)}
                className="w-full flex items-center gap-3 p-2.5 rounded-xl bg-muted/40 border border-border/40 hover:bg-muted/70 text-left"
              >
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold truncate">{nameOf(a.user_email)}</p>
                    <span className="text-[11px] text-muted-foreground shrink-0">{d ? format(parseDateOnly(d), 'MMM d') : ''}</span>
                  </div>
                  <p className="text-[11px] text-muted-foreground truncate">{a.title || pretty(a.sport) || 'Activity'}</p>
                  <div className="flex flex-wrap gap-x-3 text-[11px] text-muted-foreground/80 mt-0.5">
                    {km > 0 && <span className="flex items-center gap-1"><MapPin className="w-3 h-3" />{toDisplay(km).toFixed(2)} {label}</span>}
                    {secs > 0 && <span className="flex items-center gap-1"><Clock className="w-3 h-3" />{Math.round(secs / 60)}m</span>}
                    {pace && <span>{pace}</span>}
                    {a.avg_hr && <span className="flex items-center gap-1"><Heart className="w-3 h-3" />{Math.round(a.avg_hr)} bpm</span>}
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-muted-foreground/40 shrink-0" />
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}

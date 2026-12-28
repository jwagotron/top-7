import React, { useCallback, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import TopBar from '@/components/layout/TopBar';
import StatCard from '@/components/dashboard/StatCard';
import JoinTeamCTA from '@/components/dashboard/JoinTeamCTA';
import WorkoutDetailDrawer from '@/components/dashboard/WorkoutDetailDrawer.jsx';
import UpcomingWorkouts from '@/components/dashboard/UpcomingWorkouts';
import ReadinessSnapshot from '@/components/dashboard/ReadinessSnapshot';
import MileageTrend from '@/components/dashboard/MileageTrend';
import {
  Activity, MapPin, Clock, CheckCircle2, ChevronRight,
  Footprints, Bike, Waves, Dumbbell, CircleDot,
  Moon, Heart, Mountain, Flame
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useUnits } from '@/hooks/useUnits';
import { useRole } from '@/lib/RoleContext';
import { useAssignedPlan } from '@/hooks/useAssignedPlan';
import { useCompletions } from '@/hooks/useCompletions';
import { startOfWeek, endOfWeek, format, isSameDay } from 'date-fns';
import { parseDateOnly } from '@/lib/dateUtils';
import { useAuth } from '@/lib/AuthContext';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { useAthleteStats } from '@/hooks/useAthleteStats';
import usePullToRefresh from '@/hooks/usePullToRefresh';
import PullToRefreshIndicator from '@/components/ui/PullToRefreshIndicator';
import { weeklyMileageSummary, consistencySummary, paceFromSecPerKm } from '@/lib/dashboardHome';

const sportIcons = {
  run: Footprints, bike: Bike, swim: Waves, strength: Dumbbell, other: CircleDot,
};

const intensityColors = {
  easy: 'bg-secondary/10 text-secondary border-secondary/20',
  moderate: 'bg-primary/10 text-primary border-primary/20',
  hard: 'bg-accent/10 text-accent border-accent/20',
  race_pace: 'bg-destructive/10 text-destructive border-destructive/20',
  recovery: 'bg-muted text-muted-foreground border-border',
};

function activityDetailId(w) {
  const idStr = String(w?.id || '');
  if (idStr.startsWith('act-')) return idStr.slice(4);
  return w?.activity_id || null;
}

export default function Dashboard() {
  const { role } = useRole();
  const { user, refetchUser, isLoadingAuth } = useAuth();
  const { athleteEmail, plannedWorkouts, isLoading } = useAssignedPlan();
  const { completions } = useCompletions(athleteEmail);
  const [selectedWorkout, setSelectedWorkout] = useState(null);
  const [showTodayWorkout, setShowTodayWorkout] = useState(false);
  const navigate = useNavigate();
  const qc = useQueryClient();

  const handleRefresh = useCallback(async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['athlete-memberships'], exact: false }),
      qc.invalidateQueries({ queryKey: ['athlete-memberships-dash'], exact: false }),
      qc.invalidateQueries({ queryKey: ['assigned-plans'], exact: false }),
      qc.invalidateQueries({ queryKey: ['assigned-plan-workouts'], exact: false }),
      qc.invalidateQueries({ queryKey: ['direct-assigned-workouts'], exact: false }),
      qc.invalidateQueries({ queryKey: ['completions'], exact: false }),
      qc.invalidateQueries({ queryKey: ['workouts'], exact: false }),
      qc.invalidateQueries({ queryKey: ['athlete-activities'], exact: false }),
      qc.invalidateQueries({ queryKey: ['daily-metrics-home'], exact: false }),
    ]);
  }, [qc]);
  const ptr = usePullToRefresh(handleRefresh, { path: '/' });

  const { units, toDisplay, label, convertPaceLabel, paceLabel } = useUnits();

  // ── Single shared data source (manual logs + completions + synced activities, deduped) ──
  const {
    weeklyWorkouts,
    weeklyDistKm,
    recentCompletedWorkouts: recentWorkouts,
    completedWorkoutItems,
  } = useAthleteStats(athleteEmail);

  const mileage = weeklyMileageSummary(completedWorkoutItems);
  const consistency = consistencySummary(completedWorkoutItems);

  const { data: memberships = [], isLoading: isLoadingMemberships } = useQuery({
    queryKey: ['athlete-memberships-dash', athleteEmail],
    queryFn: () => base44.entities.TeamMembership.filter({ athlete_email: athleteEmail, status: 'active' }),
    enabled: !!athleteEmail,
    staleTime: 0,
    refetchOnMount: 'always',
  });
  // Suppress JoinTeamCTA while auth or memberships are still loading to avoid false "no team" flash
  const hasTeam = isLoadingAuth || isLoadingMemberships || memberships.length > 0 || !!user?.team_id || !!user?.coach_email;

  const now = new Date();
  const weekStart = startOfWeek(now, { weekStartsOn: 1 });
  const weekEnd   = endOfWeek(now,   { weekStartsOn: 1 });

  const today = new Date(); today.setHours(0, 0, 0, 0);

  const todayWorkout = plannedWorkouts.find(w => isSameDay(parseDateOnly(w.scheduled_date), today));
  const todayCompletion = todayWorkout ? completions.find(c => c.planned_workout_id === todayWorkout.id) : null;
  const todayDone = !!todayCompletion && todayCompletion.status !== 'skipped' ? todayCompletion.status === 'completed' || !todayCompletion.status : false;

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background">
        <TopBar title="My Progress" />
        <div className="flex justify-center py-24">
          <div className="w-7 h-7 border-4 border-primary/20 border-t-primary rounded-full animate-spin" />
        </div>
      </div>
    );
  }

  const deltaDisplay = toDisplay(Math.abs(mileage.deltaKm));
  const deltaText = mileage.lastWeekToDateKm > 0 || mileage.thisWeekKm > 0
    ? `${mileage.deltaKm > 0 ? '+' : mileage.deltaKm < 0 ? '−' : ''}${deltaDisplay.toFixed(1)} ${label} vs last week to date`
    : 'No runs logged last week';

  return (
    <div>
      <PullToRefreshIndicator {...ptr} />
      <TopBar title="My Progress" />
      <div className="p-4 lg:p-6 max-w-7xl mx-auto space-y-5 lg:space-y-6 pb-24 lg:pb-8">

        {/* ── TODAY'S WORKOUT — always prominent ── */}
        {todayWorkout ? (
          <div className={cn(
            'rounded-2xl border-2 shadow-lg overflow-hidden transition-all duration-200',
            todayDone
              ? 'bg-secondary/5 border-secondary/30'
              : 'bg-gradient-to-br from-primary/15 via-primary/8 to-transparent border-primary/40'
          )}>
            <div className="px-5 py-4 flex items-center gap-3">
              <div
                className={cn(
                  'w-8 h-8 rounded-full border-2 flex items-center justify-center shrink-0',
                  todayDone
                    ? 'bg-secondary border-secondary text-white'
                    : 'border-primary/40 bg-primary/5 text-primary'
                )}
                aria-label={todayDone ? 'Workout completed' : 'Workout scheduled'}
              >
                {todayDone
                  ? <CheckCircle2 className="w-4 h-4" />
                  : <Footprints className="w-4 h-4" />
                }
              </div>

              <button
                type="button"
                onClick={() => setShowTodayWorkout(v => !v)}
                className="flex-1 min-w-0 text-left"
              >
                <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/60 mb-0.5">
                  {todayDone ? "✓ Today's Workout — Complete!" : "Today's Workout"}
                </p>
                <p className={cn('font-bold text-lg leading-tight truncate', todayDone ? 'text-secondary' : 'text-foreground')}>
                  {todayWorkout.title}
                </p>
                <div className="flex flex-wrap items-center gap-x-2 mt-0.5">
                  {todayWorkout.run_type && (
                    <span className="text-xs text-muted-foreground capitalize">{todayWorkout.run_type.replace(/_/g, ' ')}</span>
                  )}
                  {todayWorkout.target_distance_km > 0 && (
                    <span className="text-xs text-muted-foreground">{toDisplay(todayWorkout.target_distance_km).toFixed(1)} {label}</span>
                  )}
                  {todayWorkout.target_duration_minutes > 0 && (
                    <span className="text-xs text-muted-foreground">{todayWorkout.target_duration_minutes} min</span>
                  )}
                  {todayWorkout.intensity && (
                    <Badge variant="outline" className={cn('text-[10px] capitalize py-0', intensityColors[todayWorkout.intensity])}>
                      {todayWorkout.intensity.replace('_', ' ')}
                    </Badge>
                  )}
                </div>
              </button>

              <ChevronRight
                className={cn('w-5 h-5 text-muted-foreground/40 shrink-0 transition-transform duration-200', showTodayWorkout && 'rotate-90')}
                onClick={() => setShowTodayWorkout(v => !v)}
              />
            </div>

            {showTodayWorkout && (
              <div className="px-5 pb-4 pt-1 space-y-3 border-t border-border/20">
                {todayWorkout.warmup_description && (
                  <div className="p-3 rounded-xl bg-secondary/5 border border-secondary/20">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-secondary/70 mb-1">Warm-Up</p>
                    <p className="text-sm text-foreground/80">{todayWorkout.warmup_description}</p>
                  </div>
                )}
                {todayWorkout.main_set_description && (
                  <div className="p-3 rounded-xl bg-primary/5 border border-primary/20">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-primary/70 mb-1">Main Set</p>
                    <p className="text-sm text-foreground/80">{todayWorkout.main_set_description}</p>
                  </div>
                )}
                {todayWorkout.cooldown_description && (
                  <div className="p-3 rounded-xl bg-muted border border-border/30">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground/60 mb-1">Cool-Down</p>
                    <p className="text-sm text-foreground/80">{todayWorkout.cooldown_description}</p>
                  </div>
                )}
                {todayWorkout.athlete_message && (
                  <p className="text-xs text-muted-foreground">Coach: {todayWorkout.athlete_message}</p>
                )}
                {todayDone && todayCompletion?.notes && (
                  <p className="text-xs text-muted-foreground italic">"{todayCompletion.notes}"</p>
                )}
              </div>
            )}

            {role === 'athlete' && (
              <div className="px-5 pb-5">
                <button
                  type="button"
                  onClick={() => navigate('/my-plan')}
                  className={cn(
                    'w-full rounded-xl px-4 py-3 text-sm font-semibold flex items-center justify-center gap-2 transition-colors',
                    todayDone
                      ? 'bg-secondary/15 text-secondary hover:bg-secondary/20 border border-secondary/20'
                      : 'bg-primary text-primary-foreground hover:bg-primary/90'
                  )}
                >
                  {todayDone ? 'Review Workout & Send Coach Feedback' : 'Open Workout & Mark Complete'}
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-2xl border border-border/30 bg-muted/30 px-5 py-4 flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-muted flex items-center justify-center shrink-0">
              <Moon className="w-5 h-5 text-muted-foreground" />
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/50 mb-0.5">Today's Workout</p>
              <p className="font-semibold text-muted-foreground">Rest Day — no workout scheduled</p>
            </div>
          </div>
        )}

        {/* JoinTeam CTA — athletes only */}
        {role === 'athlete' && !hasTeam && <JoinTeamCTA onSuccess={refetchUser} />}

        {/* This week stats */}
        <div>
          <p className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground/50 mb-2">
            This Week · {format(weekStart, 'MMM d')} – {format(weekEnd, 'MMM d')}
          </p>
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-3 sm:col-span-1 rounded-2xl p-4 bg-card shadow-lg border border-border/40">
              <div className="flex items-center gap-2 mb-2">
                <div className="w-9 h-9 rounded-xl bg-secondary/15 text-secondary flex items-center justify-center"><MapPin className="w-4 h-4" /></div>
                <p className="text-[11px] font-medium text-muted-foreground/70 uppercase tracking-wide">Weekly mileage</p>
              </div>
              <p className="text-2xl lg:text-3xl font-bold tracking-tight leading-none">
                {toDisplay(weeklyDistKm).toFixed(1)}<span className="text-xs font-normal text-muted-foreground/70 ml-1">{label}</span>
              </p>
              <p className={cn('text-[11px] mt-1.5 font-medium', mileage.deltaKm > 0 ? 'text-secondary' : 'text-muted-foreground')}>
                {deltaText}
              </p>
              {mileage.lastWeekKm > 0 && (
                <p className="text-[11px] text-muted-foreground/70">Last week total: {toDisplay(mileage.lastWeekKm).toFixed(1)} {label}</p>
              )}
            </div>
            <StatCard title="Activities" value={weeklyWorkouts} icon={Activity} color="primary" />
            <StatCard title="Active days (7d)" value={`${consistency.activeLast7}/7`} icon={Flame} color="accent" />
          </div>
          {consistency.streakDays > 1 && (
            <p className="text-xs text-muted-foreground mt-2 flex items-center gap-1">
              <Flame className="w-3.5 h-3.5 text-accent" /> {consistency.streakDays}-day activity streak
            </p>
          )}
        </div>

        {/* Recovery & readiness */}
        <ReadinessSnapshot athleteEmail={athleteEmail} />

        {/* Upcoming workouts */}
        <UpcomingWorkouts plannedWorkouts={plannedWorkouts} completions={completions} />

        {/* 4-week mileage trend */}
        <MileageTrend items={completedWorkoutItems} weeks={4} />

        {/* Recent Activity */}
        <div className="rounded-2xl bg-muted/40 border border-border/30 shadow-sm">
          <div className="px-5 pt-5 pb-2 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold tracking-tight">Recent Runs</h3>
              <p className="text-xs text-muted-foreground mt-0.5">Tap a workout to see full details & analytics</p>
            </div>
            <Link to="/activities" className="text-xs font-semibold text-primary flex items-center gap-0.5 shrink-0 hover:underline">
              All activities <ChevronRight className="w-3.5 h-3.5" />
            </Link>
          </div>
          <div className="px-4 pb-4 space-y-2">
            {recentWorkouts.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-6">No workouts logged yet</p>
            ) : recentWorkouts.map(w => {
              const SportIcon = sportIcons[w.sport] || CircleDot;
              const detailId = activityDetailId(w);
              const pace = w.avg_pace
                ? `${convertPaceLabel(w.avg_pace)} ${paceLabel}`
                : (w.avg_pace_sec_per_km ? `${paceFromSecPerKm(w.avg_pace_sec_per_km, units)} ${paceLabel}` : null);
              const elev = w.elevation_gain_m ?? w.elevation_gain;
              const elevText = elev != null && elev > 0
                ? `${Math.round(units === 'mi' ? elev * 3.28084 : elev)} ${units === 'mi' ? 'ft' : 'm'}`
                : null;
              return (
                <button key={w.id} type="button" onClick={() => {
                  if (detailId) navigate(`/activities/${detailId}`);
                  else setSelectedWorkout(w);
                }}
                  className="w-full flex items-start gap-3 p-3 rounded-xl bg-background/60 border border-border/30 hover:bg-background/90 active:scale-[0.99] transition-all duration-150 text-left">
                  <div className="w-9 h-9 rounded-lg bg-secondary/10 flex items-center justify-center shrink-0 mt-0.5">
                    <SportIcon className="w-4 h-4 text-secondary" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-semibold text-foreground truncate flex-1">{w.title}</p>
                      <span className="text-[11px] text-muted-foreground/60 shrink-0 whitespace-nowrap">
                        {w.date ? format(parseDateOnly(w.date), 'MMM d') : '—'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-0.5">
                      {w.distance_km > 0 && <span className="text-[11px] text-muted-foreground/70 flex items-center gap-1"><MapPin className="w-3 h-3" />{toDisplay(w.distance_km).toFixed(2)} {label}</span>}
                      {w.duration_minutes > 0 && <span className="text-[11px] text-muted-foreground/70 flex items-center gap-1"><Clock className="w-3 h-3" />{Math.round(w.duration_minutes)}m</span>}
                      {pace && <span className="text-[11px] text-muted-foreground/70">{pace}</span>}
                      {(w.avg_hr || w.avg_heart_rate) && <span className="text-[11px] text-muted-foreground/70 flex items-center gap-1"><Heart className="w-3 h-3" />{Math.round(w.avg_hr || w.avg_heart_rate)} bpm</span>}
                      {elevText && <span className="text-[11px] text-muted-foreground/70 flex items-center gap-1"><Mountain className="w-3 h-3" />{elevText}</span>}
                      {w._fromCompletion && <span className="text-[11px] text-muted-foreground/60 italic">planned target</span>}
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-muted-foreground/40 shrink-0 mt-2" />
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {selectedWorkout && (
        <WorkoutDetailDrawer workout={selectedWorkout} onClose={() => setSelectedWorkout(null)} />
      )}
    </div>
  );
}

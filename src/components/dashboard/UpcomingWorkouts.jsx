import React from 'react';
import { Badge } from '@/components/ui/badge';
import { format } from 'date-fns';
import { Bike, Footprints, Waves, Dumbbell, CircleDot, CheckCircle2, ChevronRight, CalendarDays } from 'lucide-react';
import { Link } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { parseDateOnly } from '@/lib/dateUtils';
import { useUnits } from '@/hooks/useUnits';
import { selectUpcomingWorkouts, countUpcomingWorkouts, toLocalDateStr, relativeDay } from '@/lib/dashboardHome';

const sportIcons = { run: Footprints, bike: Bike, swim: Waves, strength: Dumbbell, other: CircleDot };

const intensityColors = {
  easy: 'bg-secondary/10 text-secondary border-secondary/20',
  moderate: 'bg-primary/10 text-primary border-primary/20',
  hard: 'bg-accent/10 text-accent border-accent/20',
  race_pace: 'bg-destructive/10 text-destructive border-destructive/20',
  recovery: 'bg-muted text-muted-foreground border-border',
};

const pretty = (s) => (s ? String(s).replace(/_/g, ' ') : '');

/**
 * Athlete home: today's + upcoming scheduled workouts (next 14 days, up to 6),
 * chronological, with Today/Tomorrow badges and completion status.
 */
export default function UpcomingWorkouts({ plannedWorkouts = [], completions = [], limit = 6, days = 14 }) {
  const { toDisplay, label, convertPaceLabel } = useUnits();
  const today = new Date();
  const todayStr = toLocalDateStr(today);
  const upcoming = selectUpcomingWorkouts(plannedWorkouts, completions, { today, days, limit });
  const total = countUpcomingWorkouts(plannedWorkouts, completions, { today, days });

  return (
    <section className="rounded-2xl bg-muted/40 border border-border/30 shadow-sm" aria-labelledby="upcoming-workouts-heading">
      <div className="px-5 pt-5 pb-2 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 id="upcoming-workouts-heading" className="text-base font-bold tracking-tight flex items-center gap-2">
            <CalendarDays className="w-4 h-4 text-primary" /> Upcoming Workouts
          </h3>
          <p className="text-xs text-muted-foreground mt-0.5">Today and the next {days} days</p>
        </div>
        <Link to="/my-plan" className="text-xs font-semibold text-primary flex items-center gap-0.5 shrink-0 hover:underline">
          {total > upcoming.length ? `View all (${total})` : 'My Plan'} <ChevronRight className="w-3.5 h-3.5" />
        </Link>
      </div>
      <div className="px-4 pb-4 space-y-2">
        {upcoming.length === 0 ? (
          <div className="text-center py-6 px-3">
            <p className="text-sm font-medium text-foreground">No upcoming workouts scheduled yet</p>
            <p className="text-xs text-muted-foreground mt-1">When your coach assigns workouts, they'll show up here.</p>
          </div>
        ) : upcoming.map((w) => {
          const SportIcon = sportIcons[w.sport] || CircleDot;
          const rel = relativeDay(w._date, todayStr);
          const d = parseDateOnly(w._date);
          const note = w.athlete_message || w.main_set_description || w.description || '';
          return (
            <Link
              key={w.id}
              to="/my-plan"
              className={cn(
                'flex items-start gap-3 p-3 rounded-xl border transition-all duration-150 active:scale-[0.99]',
                w._done ? 'bg-secondary/5 border-secondary/30' : 'bg-background/60 border-border/30 hover:bg-background/90'
              )}
            >
              <div className={cn(
                'w-12 shrink-0 rounded-lg flex flex-col items-center justify-center py-1.5 border',
                rel === 'today' ? 'bg-primary text-primary-foreground border-primary'
                  : rel === 'tomorrow' ? 'bg-primary/10 text-primary border-primary/20'
                  : 'bg-muted text-foreground border-border/40'
              )}>
                <span className="text-[10px] font-bold uppercase leading-none">{format(d, 'EEE')}</span>
                <span className="text-base font-bold leading-tight">{format(d, 'd')}</span>
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-start gap-2 justify-between">
                  <p className="text-sm font-semibold text-foreground leading-tight flex-1 min-w-0 break-words">{w.title}</p>
                  {w._done ? (
                    <span className="text-[10px] font-semibold text-secondary flex items-center gap-1 shrink-0">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Done
                    </span>
                  ) : w.intensity ? (
                    <Badge variant="outline" className={cn('text-[10px] capitalize shrink-0', intensityColors[w.intensity])}>
                      {pretty(w.intensity)}
                    </Badge>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5 text-[11px] text-muted-foreground/80">
                  {(rel === 'today' || rel === 'tomorrow') && (
                    <span className="font-bold uppercase tracking-wide text-primary">{rel}</span>
                  )}
                  {w.run_type && <span className="capitalize">{pretty(w.run_type)}</span>}
                  {w.target_distance_km > 0 && <span>{toDisplay(w.target_distance_km).toFixed(1)} {label}</span>}
                  {w.target_duration_minutes > 0 && <span>{w.target_duration_minutes} min</span>}
                  {w.target_pace && <span>{convertPaceLabel(w.target_pace)}</span>}
                </div>
                {note && <p className="text-[11px] text-muted-foreground mt-1 line-clamp-2">{note}</p>}
              </div>
              <ChevronRight className="w-4 h-4 text-muted-foreground/40 shrink-0 mt-2" />
            </Link>
          );
        })}
      </div>
    </section>
  );
}

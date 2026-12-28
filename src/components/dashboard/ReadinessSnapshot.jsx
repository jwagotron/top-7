import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { format } from 'date-fns';
import { HeartPulse, Moon, Heart, Activity, Watch, ChevronRight } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { parseDateOnly } from '@/lib/dateUtils';
import { latestMetric, toLocalDateStr, daysBetween } from '@/lib/dashboardHome';
import { computeReadinessSummary, readinessBand, formatSleep } from '@/lib/readiness';
import { cn } from '@/lib/utils';

const toneClasses = {
  good: 'bg-secondary/15 text-secondary border-secondary/30',
  ok: 'bg-primary/10 text-primary border-primary/30',
  warn: 'bg-accent/15 text-accent border-accent/30',
  low: 'bg-destructive/10 text-destructive border-destructive/30',
};

function Tile({ icon: Icon, label, value }) {
  if (value == null) return null;
  return (
    <div className="rounded-xl bg-background/60 border border-border/30 px-3 py-2 min-w-0">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/70 flex items-center gap-1">
        <Icon className="w-3 h-3" /> {label}
      </p>
      <p className="text-base font-bold leading-tight mt-0.5 truncate">{value}</p>
    </div>
  );
}

/** Athlete home: latest recovery snapshot (readiness, sleep, resting HR, HRV). */
export default function ReadinessSnapshot({ athleteEmail }) {
  const { data: metrics = [], isLoading } = useQuery({
    queryKey: ['daily-metrics-home', athleteEmail],
    queryFn: async () => {
      try {
        const rows = await base44.entities.DailyMetric.filter({ user_email: athleteEmail }, '-date', 14);
        return Array.isArray(rows) ? rows : [];
      } catch {
        return [];
      }
    },
    enabled: !!athleteEmail,
    staleTime: 60_000,
  });

  if (isLoading) return null;

  const metric = latestMetric(metrics);
  const readiness = computeReadinessSummary(metric);

  if (!metric || (!readiness && metric.sleep_seconds == null && metric.resting_hr == null && metric.hrv_ms == null)) {
    return (
      <Link to="/garmin" className="flex items-center gap-3 rounded-2xl border border-border/30 bg-muted/30 px-4 py-3 hover:bg-muted/50 transition-colors">
        <div className="w-9 h-9 rounded-xl bg-primary/10 flex items-center justify-center shrink-0">
          <Watch className="w-4 h-4 text-primary" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold">See your readiness & recovery</p>
          <p className="text-xs text-muted-foreground">Connect Garmin or Apple Watch to show sleep, HRV and resting HR here.</p>
        </div>
        <ChevronRight className="w-4 h-4 text-muted-foreground/50 shrink-0" />
      </Link>
    );
  }

  const band = readiness ? readinessBand(readiness.score) : null;
  const age = daysBetween(String(metric.date).slice(0, 10), toLocalDateStr(new Date()));
  const when = age <= 0 ? 'Today' : age === 1 ? 'Yesterday' : format(parseDateOnly(String(metric.date).slice(0, 10)), 'EEE, MMM d');
  const sleep = formatSleep(metric.sleep_seconds);

  return (
    <section className="rounded-2xl bg-muted/40 border border-border/30 shadow-sm p-4" aria-labelledby="recovery-heading">
      <div className="flex items-center justify-between gap-2 mb-3">
        <h3 id="recovery-heading" className="text-base font-bold tracking-tight flex items-center gap-2">
          <HeartPulse className="w-4 h-4 text-primary" /> Recovery
        </h3>
        <span className="text-xs text-muted-foreground">{when}{age > 1 ? ' · not current' : ''}</span>
      </div>
      {readiness && (
        <div className="flex items-center gap-3 mb-3">
          <div className={cn('rounded-xl border px-3 py-2 text-center shrink-0', toneClasses[band.tone])}>
            <p className="text-2xl font-bold leading-none">{readiness.score}</p>
            <p className="text-[10px] font-semibold uppercase tracking-wide mt-0.5">/ 100</p>
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold">Top 7 Readiness · {band.label}</p>
            <p className="text-[11px] text-muted-foreground">Based on {readiness.inputs_used.map(k => k.replace(/_/g, ' ')).join(', ')}.</p>
          </div>
        </div>
      )}
      <div className="grid grid-cols-3 gap-2">
        <Tile icon={Moon} label="Sleep" value={sleep ? `${sleep}${metric.sleep_score != null ? ` · ${Math.round(metric.sleep_score)}` : ''}` : (metric.sleep_score != null ? `Score ${Math.round(metric.sleep_score)}` : null)} />
        <Tile icon={Heart} label="Resting HR" value={metric.resting_hr != null ? `${Math.round(metric.resting_hr)} bpm` : null} />
        <Tile icon={Activity} label="HRV" value={metric.hrv_ms != null ? `${Math.round(metric.hrv_ms)} ms` : null} />
      </div>
    </section>
  );
}

import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { Activity, HeartPulse, Moon, Watch, ShieldCheck, ChevronRight, MapPin, CloudSun } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useUnits } from '@/hooks/useUnits';
import { getTeamSyncedActivities, getAthleteSyncedWellness } from '@/lib/wearables/api';

function formatDuration(sec) {
  if (!sec || sec <= 0) return '—';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.round(sec % 60);
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatSleepHours(sec) {
  if (!sec || sec <= 0) return null;
  const hrs = Math.round((sec / 3600) * 10) / 10;
  return `${hrs}h`;
}

export default function SyncedWearablesPanel({ teamId, athletes = [], selectedAthleteEmail = null }) {
  const { toDisplay, label } = useUnits();
  const navigate = useNavigate();
  const [localAthlete, setLocalAthlete] = useState(selectedAthleteEmail || 'all');

  const activeSelection = selectedAthleteEmail || localAthlete;
  const athleteNameByEmail = useMemo(() => {
    const map = new Map();
    for (const a of athletes) {
      if (a.email) map.set(String(a.email).toLowerCase(), a.full_name || a.email);
    }
    return map;
  }, [athletes]);

  const targetEmails = useMemo(() => {
    if (activeSelection && activeSelection !== 'all') return [activeSelection];
    return athletes.map((a) => a.email).filter(Boolean);
  }, [activeSelection, athletes]);

  const { data: actData, isLoading: loadingActs, error: actError } = useQuery({
    queryKey: ['team-synced-activities', teamId, targetEmails],
    queryFn: () => getTeamSyncedActivities({ teamId, athleteEmails: targetEmails }),
    enabled: !!teamId && targetEmails.length > 0,
    staleTime: 30_000,
  });

  const wellnessEmail = activeSelection && activeSelection !== 'all'
    ? activeSelection
    : (athletes.length === 1 ? athletes[0].email : null);

  const { data: wellData, isLoading: loadingWell, error: wellError } = useQuery({
    queryKey: ['athlete-synced-wellness', wellnessEmail],
    queryFn: () => getAthleteSyncedWellness({ athleteEmail: wellnessEmail }),
    enabled: !!wellnessEmail,
    staleTime: 30_000,
  });

  const activities = actData?.activities || [];
  const metrics = wellData?.metrics || [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <ShieldCheck className="w-4 h-4 text-primary shrink-0" />
          <span>Shows only data athletes (and guardians, if under 18) chose to share. Nothing is shared by default; GPS routes are never collected.</span>
        </div>
        {!selectedAthleteEmail && athletes.length > 0 && (
          <Select value={localAthlete} onValueChange={setLocalAthlete}>
            <SelectTrigger className="w-52 h-8 text-xs">
              <SelectValue placeholder="Filter athlete" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Consented Athletes</SelectItem>
              {athletes.map((a) => (
                <SelectItem key={a.email} value={a.email}>
                  {a.full_name || a.email}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      {/* Synced Activities */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Activity className="w-4 h-4 text-primary" />
            Synced Garmin Activities
            <Badge variant="outline" className="text-[10px] ml-auto">{activities.length}</Badge>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {actError && <p className="text-xs text-destructive">{actError.message || 'Could not load synced activities.'}</p>}
          {loadingActs ? (
            <p className="text-sm text-muted-foreground py-4">Loading synced activities…</p>
          ) : activities.length === 0 ? (
            <p className="text-sm text-muted-foreground py-4">
              No shared watch activities yet. Athletes appear here once they connect Garmin and turn on coach sharing in Device Sync.
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {activities.slice(0, 200).map((a) => {
                const emailKey = String(a.user_email || '').toLowerCase();
                const athleteLabel = athleteNameByEmail.get(emailKey) || a.user_email || 'Athlete';
                const distKm = (a.distance_m || 0) / 1000;
                const distDisplay = distKm > 0 ? `${(Math.round(toDisplay(distKm) * 10) / 10).toFixed(1)} ${label}` : null;
                const started = a.started_at ? format(new Date(a.started_at), 'MMM d, h:mm a') : '';
                return (
                  <li
                    key={a.id || `${a.user_email}-${a.started_at}`}
                    onClick={() => a.id && navigate(`/activities/${a.id}`)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => { if (a.id && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); navigate(`/activities/${a.id}`); } }}
                    className="py-3 px-2 -mx-2 rounded-lg hover:bg-muted/60 transition-colors cursor-pointer flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-medium text-sm">{athleteLabel}</span>
                        {a.sport && <Badge variant="secondary" className="text-[10px] capitalize">{a.sport}</Badge>}
                        {a.provider && <Badge variant="outline" className="text-[10px] capitalize">{a.provider}</Badge>}
                        {a.location_label && (
                          <span className="text-[11px] text-muted-foreground inline-flex items-center gap-0.5">
                            <MapPin className="w-3 h-3" />{a.location_label}
                          </span>
                        )}
                        {a.weather?.temp_f != null && (
                          <span className="text-[11px] text-muted-foreground inline-flex items-center gap-0.5">
                            <CloudSun className="w-3 h-3" />{Math.round(a.weather.temp_f)}°F
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5 truncate">
                        {a.title || 'Synced Workout'}{started ? ` · ${started}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-3 text-xs font-medium shrink-0">
                      {distDisplay && <span>{distDisplay}</span>}
                      {a.elapsed_sec ? <span className="text-muted-foreground">{formatDuration(a.elapsed_sec)}</span> : null}
                      {a.avg_hr ? <span className="text-muted-foreground">{Math.round(a.avg_hr)} bpm</span> : null}
                      <ChevronRight className="w-4 h-4 text-muted-foreground" />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Daily Wellness */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <HeartPulse className="w-4 h-4 text-primary" />
            Daily Wellness
            {wellnessEmail && (
              <span className="text-xs font-normal text-muted-foreground">
                — {athleteNameByEmail.get(String(wellnessEmail).toLowerCase()) || wellnessEmail}
              </span>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {!wellnessEmail ? (
            <p className="text-sm text-muted-foreground py-3">
              Select a specific athlete above to view their consented daily wellness metrics (sleep, HRV, resting HR, readiness).
            </p>
          ) : wellError ? (
            <p className="text-xs text-destructive">{wellError.message || 'Could not load wellness metrics.'}</p>
          ) : loadingWell ? (
            <p className="text-sm text-muted-foreground py-3">Loading daily wellness…</p>
          ) : metrics.length === 0 ? (
            <p className="text-sm text-muted-foreground py-3">
              No shared daily wellness metrics for this athlete yet.
            </p>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {metrics.slice(0, 14).map((m) => {
                const sleep = formatSleepHours(m.sleep_seconds);
                return (
                  <div key={m.id || m.date} className="rounded-xl border border-border p-3 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-sm">{m.date}</span>
                      <Watch className="w-3.5 h-3.5 text-muted-foreground" />
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 text-muted-foreground">
                      {sleep && (
                        <div className="flex items-center gap-1">
                          <Moon className="w-3 h-3" /> Sleep: <strong className="text-foreground">{sleep}</strong>
                        </div>
                      )}
                      {m.sleep_score != null && (
                        <div>Sleep score: <strong className="text-foreground">{Math.round(m.sleep_score)}</strong></div>
                      )}
                      {m.resting_hr != null && (
                        <div>Resting HR: <strong className="text-foreground">{Math.round(m.resting_hr)} bpm</strong></div>
                      )}
                      {m.hrv_ms != null && (
                        <div>HRV: <strong className="text-foreground">{Math.round(m.hrv_ms)} ms</strong></div>
                      )}
                      {m.body_battery != null && (
                        <div>Body Battery: <strong className="text-foreground">{Math.round(m.body_battery)}</strong></div>
                      )}
                      {m.stress_score != null && (
                        <div>Stress: <strong className="text-foreground">{Math.round(m.stress_score)}</strong></div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

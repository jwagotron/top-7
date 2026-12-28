import React, { useMemo, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  MapPin,
  CloudSun,
  Wind,
  Droplets,
  Thermometer,
  Watch,
  Activity as ActivityIcon,
  Heart,
  Moon,
  Zap,
  Gauge,
  Mountain,
  Flame,
  Footprints,
  Battery,
  Info,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { getActivityDetail } from '@/lib/wearables/api';
import { useUnits } from '@/hooks/useUnits';
import WorkoutOverlayChart from '@/components/workouts/WorkoutOverlayChart';
import WorkoutIntervalLaps from '@/components/workouts/WorkoutIntervalLaps';
import {
  formatPacePerMile,
  formatDuration,
  formatDistanceMiles,
  formatElevationFeet,
  formatCadence,
  formatStrideLength,
  formatGct,
  formatVerticalOscillation,
  formatVerticalRatio,
  formatPower,
  formatTempF,
  formatWindMph,
  formatSleepDuration,
} from '@/lib/workoutIntervals';

function formatActivityLocalDateTime(startedAt, utcOffsetSec) {
  if (!startedAt) return '';
  const ms = Date.parse(startedAt);
  if (!Number.isFinite(ms)) return '';
  const offset = Number.isFinite(Number(utcOffsetSec)) ? Number(utcOffsetSec) : 0;
  const shifted = new Date(ms + offset * 1000);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const dow = days[shifted.getUTCDay()];
  const mon = months[shifted.getUTCMonth()];
  const dom = shifted.getUTCDate();
  const yr = shifted.getUTCFullYear();
  let hr = shifted.getUTCHours();
  const min = String(shifted.getUTCMinutes()).padStart(2, '0');
  const ampm = hr >= 12 ? 'PM' : 'AM';
  hr = hr % 12 || 12;
  return `${dow}, ${mon} ${dom}, ${yr} · ${hr}:${min} ${ampm}`;
}

function readinessColor(score) {
  if (score >= 75) return 'text-emerald-600 bg-emerald-500/10 border-emerald-500/30';
  if (score >= 50) return 'text-amber-600 bg-amber-500/10 border-amber-500/30';
  return 'text-rose-600 bg-rose-500/10 border-rose-500/30';
}

export default function ActivityDetail() {
  const { id } = useParams();
  const navigate = useNavigate();

  const { data, isLoading, error } = useQuery({
    queryKey: ['activity-detail', id],
    queryFn: () => getActivityDetail({ activityId: id }),
    enabled: !!id,
  });

  const activity = data?.activity || null;
  const detail = data?.detail || null;
  const prevMetric = data?.previousNightMetric || null;
  const readiness = data?.readinessSummary || null;
  const viewerRole = data?.viewerRole || 'athlete';
  const sharing = data?.sharing || {};

  const samples = useMemo(() => (Array.isArray(detail?.samples) ? detail.samples : []), [detail]);
  const isAppleHealth = activity?.provider === 'apple_health';
  const providerLabel = isAppleHealth ? 'Apple Watch' : 'Garmin';
  const { units } = useUnits();
  const laps = useMemo(() => (Array.isArray(detail?.laps) ? detail.laps : []), [detail]);
  const [highlightedSplit, setHighlightedSplit] = useState(null);

  const handleBack = () => {
    if (window.history.length > 1) navigate(-1);
    else navigate(viewerRole === 'coach' ? '/coach' : '/activities');
  };

  if (isLoading) {
    return (
      <div className="max-w-5xl mx-auto p-4 md:p-6 space-y-4">
        <div className="h-8 w-40 bg-muted rounded animate-pulse" />
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-24 bg-muted rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="h-64 bg-muted rounded-xl animate-pulse" />
      </div>
    );
  }

  if (error || !activity) {
    return (
      <div className="max-w-3xl mx-auto p-4 md:p-6 space-y-4">
        <Button variant="ghost" size="sm" onClick={handleBack} className="gap-1.5">
          <ArrowLeft className="w-4 h-4" /> Back
        </Button>
        <Card>
          <CardContent className="p-8 text-center space-y-2">
            <ActivityIcon className="w-10 h-10 mx-auto text-muted-foreground opacity-40" />
            <p className="font-semibold">Unable to load workout details</p>
            <p className="text-sm text-muted-foreground">
              {error?.message || 'This workout could not be found or you do not have permission to view it.'}
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const weather = activity.weather && typeof activity.weather === 'object' ? activity.weather : null;
  const durationSec = activity.moving_sec || activity.elapsed_sec;

  const runningDynamicsItems = [
    { label: 'Avg Cadence', value: activity.avg_cadence != null ? formatCadence(activity.avg_cadence) : null },
    { label: 'Max Cadence', value: activity.max_cadence != null ? formatCadence(activity.max_cadence) : null },
    { label: 'Best Pace', value: activity.best_pace_sec_per_km != null ? formatPacePerMile(activity.best_pace_sec_per_km) : null },
    { label: 'Avg GAP', value: activity.avg_gap_sec_per_km != null ? formatPacePerMile(activity.avg_gap_sec_per_km) : null },
    { label: 'Stride Length', value: activity.avg_stride_length_m != null ? formatStrideLength(activity.avg_stride_length_m) : null },
    { label: 'Ground Contact Time', value: activity.avg_ground_contact_ms != null ? formatGct(activity.avg_ground_contact_ms) : null },
    { label: 'Vertical Oscillation', value: activity.avg_vertical_oscillation_cm != null ? formatVerticalOscillation(activity.avg_vertical_oscillation_cm) : null },
    { label: 'Vertical Ratio', value: activity.avg_vertical_ratio != null ? formatVerticalRatio(activity.avg_vertical_ratio) : null },
    { label: 'Avg Power', value: activity.avg_power_w != null ? formatPower(activity.avg_power_w) : null },
    { label: 'Max Power', value: activity.max_power_w != null ? formatPower(activity.max_power_w) : null },
    { label: 'Normalized Power', value: activity.normalized_power_w != null ? formatPower(activity.normalized_power_w) : null },
    { label: 'Training Stress (TSS)', value: activity.training_stress_score != null && activity.training_stress_score > 0 ? String(activity.training_stress_score) : null },
    { label: 'Min Elevation', value: activity.min_elevation_m != null ? formatElevationFeet(activity.min_elevation_m) : null },
    { label: 'Max Elevation', value: activity.max_elevation_m != null ? formatElevationFeet(activity.max_elevation_m) : null },
    { label: 'Steps', value: activity.steps != null ? Number(activity.steps).toLocaleString() : null },
    { label: 'Body Battery Drain', value: activity.body_battery_drain != null ? `${activity.body_battery_drain > 0 ? '-' : ''}${Math.abs(activity.body_battery_drain)}` : null },
    { label: 'Laps', value: activity.lap_count != null ? String(activity.lap_count) : null },
    { label: 'Best Lap', value: activity.best_lap_sec != null ? formatDuration(activity.best_lap_sec) : null },
  ].filter((item) => item.value !== null);

  return (
    <div className="max-w-5xl mx-auto p-4 md:p-6 space-y-6 pb-12">
      {/* Header */}
      <div className="space-y-3">
        <Button variant="ghost" size="sm" onClick={handleBack} className="gap-1.5 -ml-2 text-muted-foreground hover:text-foreground">
          <ArrowLeft className="w-4 h-4" /> Back
        </Button>

        <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-3">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl md:text-3xl font-bold tracking-tight">
                {activity.title || `${providerLabel} Workout`}
              </h1>
              {activity.sport && (
                <Badge variant="secondary" className="capitalize">
                  {activity.sport}
                </Badge>
              )}
              <Badge variant="outline" className="gap-1 capitalize">
                <Watch className="w-3 h-3" />
                {activity.device_name || providerLabel}
              </Badge>
              {viewerRole === 'coach' && (
                <Badge variant="outline" className="text-primary border-primary/40">
                  Coach View
                </Badge>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-muted-foreground">
              <span>{formatActivityLocalDateTime(activity.started_at, activity.utc_offset_sec)}</span>
              {activity.location_label && (
                <span className="inline-flex items-center gap-1 text-foreground font-medium">
                  <MapPin className="w-3.5 h-3.5 text-primary" />
                  {activity.location_label}
                </span>
              )}
            </div>
          </div>

          {/* Weather Strip */}
          {weather && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-muted/40 px-3.5 py-2.5 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-sm text-foreground">
                <CloudSun className="w-4 h-4 text-amber-500" />
                <span>{formatTempF(weather.temp_f)}</span>
                {weather.condition && <span className="text-muted-foreground font-normal">· {weather.condition}</span>}
              </div>
              {weather.feels_like_f != null && (
                <span className="inline-flex items-center gap-1 text-muted-foreground">
                  <Thermometer className="w-3.5 h-3.5" /> Feels {formatTempF(weather.feels_like_f)}
                </span>
              )}
              {weather.humidity_pct != null && (
                <span className="inline-flex items-center gap-1 text-muted-foreground">
                  <Droplets className="w-3.5 h-3.5" /> {weather.humidity_pct}%
                </span>
              )}
              {weather.wind_mph != null && (
                <span className="inline-flex items-center gap-1 text-muted-foreground">
                  <Wind className="w-3.5 h-3.5" /> {formatWindMph(weather.wind_mph)}
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Core KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Distance</p>
            <p className="text-xl font-bold mt-0.5">{formatDistanceMiles(activity.distance_m)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Duration</p>
            <p className="text-xl font-bold mt-0.5">{formatDuration(durationSec)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Avg Pace</p>
            <p className="text-xl font-bold mt-0.5">{formatPacePerMile(activity.avg_pace_sec_per_km)}</p>
            {activity.avg_gap_sec_per_km != null && (
              <p className="text-[11px] text-muted-foreground mt-0.5">
                GAP {formatPacePerMile(activity.avg_gap_sec_per_km)}
              </p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground flex items-center gap-1">
              <Heart className="w-3.5 h-3.5 text-rose-500" /> Heart Rate
            </p>
            <p className="text-xl font-bold mt-0.5">
              {activity.avg_hr != null ? `${Math.round(activity.avg_hr)} bpm` : '—'}
            </p>
            {activity.max_hr != null && (
              <p className="text-[11px] text-muted-foreground mt-0.5">
                Max {Math.round(activity.max_hr)} bpm
              </p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground flex items-center gap-1">
              <Mountain className="w-3.5 h-3.5 text-emerald-600" /> Elevation
            </p>
            <p className="text-xl font-bold mt-0.5">
              {activity.elevation_gain_m != null ? `+${formatElevationFeet(activity.elevation_gain_m)}` : '—'}
            </p>
            {activity.elevation_loss_m != null && (
              <p className="text-[11px] text-muted-foreground mt-0.5">
                -{formatElevationFeet(activity.elevation_loss_m)} loss
              </p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground flex items-center gap-1">
              <Flame className="w-3.5 h-3.5 text-orange-500" /> Calories
            </p>
            <p className="text-xl font-bold mt-0.5">
              {activity.calories != null ? `${Math.round(activity.calories).toLocaleString()} kcal` : '—'}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground flex items-center gap-1">
              <Zap className="w-3.5 h-3.5 text-amber-500" /> Aerobic TE
            </p>
            <p className="text-xl font-bold mt-0.5">
              {activity.aerobic_te != null ? Number(activity.aerobic_te).toFixed(1) : '—'}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground flex items-center gap-1">
              <Footprints className="w-3.5 h-3.5 text-violet-500" /> Cadence
            </p>
            <p className="text-xl font-bold mt-0.5">
              {activity.avg_cadence != null ? formatCadence(activity.avg_cadence) : '—'}
            </p>
            {activity.max_cadence != null && (
              <p className="text-[11px] text-muted-foreground mt-0.5">
                Max {formatCadence(activity.max_cadence)}
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Previous Night's Health & Readiness */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <Moon className="w-4 h-4 text-primary" />
                Previous Night&apos;s Health &amp; Readiness
              </CardTitle>
              <CardDescription>
                {prevMetric?.date
                  ? `${providerLabel} recovery metrics leading into this workout (${prevMetric.date})`
                  : 'Sleep, HRV, stress, Body Battery, and readiness heading into this workout'}
              </CardDescription>
            </div>
            {readiness && (
              <div className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full border text-sm font-semibold ${readinessColor(readiness.score)}`}>
                <Gauge className="w-4 h-4" />
                <span>{readiness.label}: {readiness.score}/100</span>
              </div>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {!prevMetric ? (
            <div className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground flex items-start gap-2.5">
              <Info className="w-4 h-4 mt-0.5 shrink-0 text-primary" />
              <div>
                <p className="font-medium text-foreground">No overnight health metrics synced for this date yet</p>
                <p className="text-xs mt-0.5">
                  {viewerRole === 'coach' && !sharing.sleep && !sharing.hrv && !sharing.readiness
                    ? 'The athlete has not enabled Sleep, HRV, or Readiness sharing with coaches.'
                    : (isAppleHealth
                      ? 'Apple Watch syncs daily sleep, HRV, and resting HR from Apple Health inside the Top 7 iPhone app.'
                      : 'Garmin pushes daily sleep, HRV, stress, Body Battery, and resting HR automatically after each morning sync.')}
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                <div className="rounded-xl border border-border p-3">
                  <p className="text-xs text-muted-foreground">Sleep Score</p>
                  <p className="text-lg font-bold mt-0.5">
                    {prevMetric.sleep_score != null ? Math.round(prevMetric.sleep_score) : '—'}
                  </p>
                  {prevMetric.sleep_seconds != null && (
                    <p className="text-[11px] text-muted-foreground">{formatSleepDuration(prevMetric.sleep_seconds)}</p>
                  )}
                </div>
                <div className="rounded-xl border border-border p-3">
                  <p className="text-xs text-muted-foreground">Overnight HRV</p>
                  <p className="text-lg font-bold mt-0.5">
                    {prevMetric.hrv_ms != null ? `${Math.round(prevMetric.hrv_ms)} ms` : '—'}
                  </p>
                </div>
                <div className="rounded-xl border border-border p-3">
                  <p className="text-xs text-muted-foreground">Stress Score</p>
                  <p className="text-lg font-bold mt-0.5">
                    {prevMetric.stress_score != null ? Math.round(prevMetric.stress_score) : '—'}
                  </p>
                </div>
                <div className="rounded-xl border border-border p-3">
                  <p className="text-xs text-muted-foreground flex items-center gap-1">
                    <Battery className="w-3.5 h-3.5 text-emerald-500" /> Body Battery
                  </p>
                  <p className="text-lg font-bold mt-0.5">
                    {prevMetric.body_battery != null ? Math.round(prevMetric.body_battery) : '—'}
                  </p>
                </div>
                <div className="rounded-xl border border-border p-3">
                  <p className="text-xs text-muted-foreground">Resting HR</p>
                  <p className="text-lg font-bold mt-0.5">
                    {prevMetric.resting_hr != null ? `${Math.round(prevMetric.resting_hr)} bpm` : '—'}
                  </p>
                </div>
              </div>
              {readiness && (
                <p className="text-[11px] text-muted-foreground">
                  Top 7 Readiness combines {providerLabel}&apos;s native {readiness.inputs_used.map((k) => k.replace('_', ' ')).join(', ')}.
                </p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Final Surge-style overlay chart & interval laps analyzer */}
      <Card>
        <CardContent className="p-4 sm:p-5 space-y-6">
          {samples.length > 1 ? (
            <WorkoutOverlayChart
              samples={samples}
              units={units}
              deviceName={activity.device_name || ''}
              highlight={highlightedSplit}
            />
          ) : null}

          {samples.length > 1 || laps.length > 0 ? (
            <div className={samples.length > 1 ? 'border-t border-border pt-5' : ''}>
              <WorkoutIntervalLaps
                samples={samples}
                laps={laps}
                units={units}
                watchLabel={isAppleHealth ? 'Watch Laps' : 'Garmin Laps'}
                onSelectSplit={setHighlightedSplit}
              />
            </div>
          ) : null}

          {samples.length <= 1 && (
            <div className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground flex items-start gap-2.5">
              <Info className="w-4 h-4 mt-0.5 shrink-0 text-primary" />
              <div className="space-y-1">
                <p className="font-medium text-foreground">Summary-only historical activity</p>
                <p className="text-xs">
                  Per-second splits &amp; overlay chart are available for watch-synced workouts from Garmin or Apple Watch.
                  {laps.length > 0 ? ' Recorded watch laps are shown above.' : ''}
                </p>
                {(activity.lap_count != null || activity.best_lap_sec != null) && (
                  <p className="text-xs text-foreground pt-1">
                    {activity.lap_count != null ? `Laps recorded: ${activity.lap_count}` : ''}
                    {activity.lap_count != null && activity.best_lap_sec != null ? ' · ' : ''}
                    {activity.best_lap_sec != null ? `Best lap: ${formatDuration(activity.best_lap_sec)}` : ''}
                  </p>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* All Garmin Running Metrics Grid */}
      {runningDynamicsItems.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <ActivityIcon className="w-4 h-4 text-primary" />
              {providerLabel} Running Metrics &amp; Dynamics
            </CardTitle>
            <CardDescription>
              Full biomechanics, power, elevation, and pacing summary from {providerLabel}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {runningDynamicsItems.map((item) => (
                <div key={item.label} className="rounded-xl border border-border/80 bg-muted/20 p-3">
                  <p className="text-[11px] text-muted-foreground">{item.label}</p>
                  <p className="text-sm font-semibold mt-0.5">{item.value}</p>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

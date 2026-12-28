import React, { useMemo, useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceArea,
  Brush,
} from 'recharts';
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
  SlidersHorizontal,
  Info,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { getActivityDetail } from '@/lib/wearables/api';
import {
  METERS_PER_MILE,
  FEET_PER_METER,
  computeSplitsFromSamples,
  normalizeGarminLapsForDisplay,
  summarizeSampleRange,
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

const CHART_METRICS = [
  {
    key: 'pace',
    label: 'Pace',
    unit: '/mi',
    color: '#2563eb',
    reversed: true,
    transform: (v) => (v && v > 0 ? Math.round((v * (METERS_PER_MILE / 1000)) * 10) / 10 : null),
    formatTick: (secPerMi) => {
      if (!secPerMi || secPerMi <= 0) return '';
      const m = Math.floor(secPerMi / 60);
      const s = Math.round(secPerMi - m * 60);
      return `${m}:${String(s === 60 ? 0 : s).padStart(2, '0')}`;
    },
    formatValue: (secPerMi) => {
      if (!secPerMi || secPerMi <= 0) return '—';
      const m = Math.floor(secPerMi / 60);
      const s = Math.round(secPerMi - m * 60);
      return `${m}:${String(s === 60 ? 0 : s).padStart(2, '0')} /mi`;
    },
  },
  {
    key: 'hr',
    label: 'Heart Rate',
    unit: 'bpm',
    color: '#dc2626',
    reversed: false,
    transform: (v) => (v != null ? Math.round(v) : null),
    formatTick: (v) => `${Math.round(v)}`,
    formatValue: (v) => `${Math.round(v)} bpm`,
  },
  {
    key: 'cadence',
    label: 'Cadence',
    unit: 'spm',
    color: '#7c3aed',
    reversed: false,
    transform: (v) => (v != null ? Math.round(v) : null),
    formatTick: (v) => `${Math.round(v)}`,
    formatValue: (v) => `${Math.round(v)} spm`,
  },
  {
    key: 'elev',
    label: 'Elevation',
    unit: 'ft',
    color: '#059669',
    reversed: false,
    transform: (v) => (v != null ? Math.round(v * FEET_PER_METER) : null),
    formatTick: (v) => `${Math.round(v)} ft`,
    formatValue: (v) => `${Math.round(v).toLocaleString()} ft`,
  },
  {
    key: 'power',
    label: 'Power',
    unit: 'W',
    color: '#d97706',
    reversed: false,
    transform: (v) => (v != null ? Math.round(v) : null),
    formatTick: (v) => `${Math.round(v)} W`,
    formatValue: (v) => `${Math.round(v)} W`,
  },
  {
    key: 'stride_m',
    label: 'Stride Length',
    unit: 'm',
    color: '#0891b2',
    reversed: false,
    transform: (v) => (v != null ? Math.round(v * 100) / 100 : null),
    formatTick: (v) => `${Number(v).toFixed(2)}`,
    formatValue: (v) => `${Number(v).toFixed(2)} m`,
  },
  {
    key: 'gct_ms',
    label: 'Ground Contact',
    unit: 'ms',
    color: '#db2777',
    reversed: true,
    transform: (v) => (v != null ? Math.round(v) : null),
    formatTick: (v) => `${Math.round(v)}`,
    formatValue: (v) => `${Math.round(v)} ms`,
  },
  {
    key: 'vo_cm',
    label: 'Vert. Oscillation',
    unit: 'cm',
    color: '#4f46e5',
    reversed: true,
    transform: (v) => (v != null ? Math.round(v * 10) / 10 : null),
    formatTick: (v) => `${Number(v).toFixed(1)}`,
    formatValue: (v) => `${Number(v).toFixed(1)} cm`,
  },
];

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
  const garminLaps = useMemo(() => normalizeGarminLapsForDisplay(detail?.laps || []), [detail]);

  const availableMetrics = useMemo(() => {
    if (!samples.length) return [];
    return CHART_METRICS.filter((m) => samples.some((pt) => pt[m.key] != null));
  }, [samples]);

  const [selectedMetricKey, setSelectedMetricKey] = useState('pace');
  const [intervalMode, setIntervalMode] = useState('mile');
  const [highlightedSplitIdx, setHighlightedSplitIdx] = useState(null);
  const [customStartPct, setCustomStartPct] = useState(0);
  const [customEndPct, setCustomEndPct] = useState(100);

  useEffect(() => {
    if (availableMetrics.length && !availableMetrics.some((m) => m.key === selectedMetricKey)) {
      setSelectedMetricKey(availableMetrics[0].key);
    }
  }, [availableMetrics, selectedMetricKey]);

  useEffect(() => {
    if (garminLaps.length > 0) setIntervalMode('laps');
    else setIntervalMode('mile');
    setHighlightedSplitIdx(null);
    setCustomStartPct(0);
    setCustomEndPct(100);
  }, [id, garminLaps.length]);

  const activeMetric = availableMetrics.find((m) => m.key === selectedMetricKey) || availableMetrics[0] || CHART_METRICS[0];

  const hasDistanceSamples = useMemo(
    () => samples.some((s) => s.d != null && Number(s.d) > 0),
    [samples],
  );

  const maxDistM = useMemo(() => {
    if (!hasDistanceSamples) return 0;
    return Math.max(...samples.map((s) => Number(s.d) || 0));
  }, [samples, hasDistanceSamples]);

  const maxTimeSec = useMemo(() => {
    if (!samples.length) return 0;
    return Math.max(...samples.map((s) => Number(s.t) || 0));
  }, [samples]);

  const customRange = useMemo(() => {
    const lo = Math.min(customStartPct, customEndPct);
    const hi = Math.max(customStartPct, customEndPct);
    if (hasDistanceSamples && maxDistM > 0) {
      return {
        startDistM: (lo / 100) * maxDistM,
        endDistM: (hi / 100) * maxDistM,
      };
    }
    return {
      startSec: (lo / 100) * maxTimeSec,
      endSec: (hi / 100) * maxTimeSec,
    };
  }, [customStartPct, customEndPct, hasDistanceSamples, maxDistM, maxTimeSec]);

  const customSummary = useMemo(
    () => (samples.length > 1 ? summarizeSampleRange(samples, customRange) : null),
    [samples, customRange],
  );

  const splits = useMemo(() => {
    if (intervalMode === 'laps') return garminLaps;
    if (intervalMode === 'custom') return customSummary ? [customSummary] : [];
    return computeSplitsFromSamples(samples, intervalMode);
  }, [intervalMode, garminLaps, customSummary, samples]);

  const chartData = useMemo(() => {
    if (!samples.length || !activeMetric) return [];
    return samples.map((pt) => {
      const distMi = pt.d != null ? Math.round((Number(pt.d) / METERS_PER_MILE) * 1000) / 1000 : null;
      return {
        x: hasDistanceSamples ? distMi : Number(pt.t) || 0,
        t: Number(pt.t) || 0,
        d: pt.d != null ? Number(pt.d) : null,
        distMi,
        val: activeMetric.transform(pt[activeMetric.key]),
      };
    });
  }, [samples, activeMetric, hasDistanceSamples]);

  const highlightBounds = useMemo(() => {
    if (intervalMode === 'custom' && customSummary) {
      if (hasDistanceSamples && customRange.startDistM != null && customRange.endDistM != null) {
        return {
          x1: Math.round((customRange.startDistM / METERS_PER_MILE) * 1000) / 1000,
          x2: Math.round((customRange.endDistM / METERS_PER_MILE) * 1000) / 1000,
        };
      }
      return { x1: customRange.startSec, x2: customRange.endSec };
    }
    if (highlightedSplitIdx == null) return null;
    const sp = splits[highlightedSplitIdx];
    if (!sp) return null;
    if (hasDistanceSamples && sp.startDistM != null && sp.endDistM != null) {
      return {
        x1: Math.round((sp.startDistM / METERS_PER_MILE) * 1000) / 1000,
        x2: Math.round((sp.endDistM / METERS_PER_MILE) * 1000) / 1000,
      };
    }
    return { x1: sp.startSec, x2: sp.endSec };
  }, [intervalMode, customSummary, customRange, highlightedSplitIdx, splits, hasDistanceSamples]);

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

      {/* Interactive Charts & Interval Breakdown */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-primary" />
                Performance Charts &amp; Interval Breakdown
              </CardTitle>
              <CardDescription>
                {samples.length > 1
                  ? `Toggle any ${providerLabel} metric and break the workout into laps, mile/km/400m splits, or a custom interval.`
                  : 'Detailed summary metrics for this activity'}
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          {samples.length > 1 ? (
            <>
              {/* Metric toggles */}
              <div className="flex flex-wrap gap-1.5">
                {availableMetrics.map((m) => (
                  <Button
                    key={m.key}
                    size="sm"
                    variant={selectedMetricKey === m.key ? 'default' : 'outline'}
                    onClick={() => setSelectedMetricKey(m.key)}
                    className="h-8 text-xs"
                  >
                    {m.label}
                  </Button>
                ))}
              </div>

              {/* Chart */}
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartData} margin={{ top: 8, right: 16, left: 0, bottom: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                    <XAxis
                      dataKey="x"
                      type="number"
                      domain={['dataMin', 'dataMax']}
                      tickFormatter={(v) => (hasDistanceSamples ? `${Number(v).toFixed(1)} mi` : formatDuration(v))}
                      tick={{ fontSize: 11 }}
                    />
                    <YAxis
                      reversed={activeMetric.reversed}
                      domain={['auto', 'auto']}
                      tickFormatter={activeMetric.formatTick}
                      tick={{ fontSize: 11 }}
                      width={52}
                    />
                    <Tooltip
                      labelFormatter={(x) =>
                        hasDistanceSamples ? `Distance: ${Number(x).toFixed(2)} mi` : `Time: ${formatDuration(x)}`
                      }
                      formatter={(val) => [activeMetric.formatValue(val), activeMetric.label]}
                    />
                    {highlightBounds && (
                      <ReferenceArea
                        x1={highlightBounds.x1}
                        x2={highlightBounds.x2}
                        fill={activeMetric.color}
                        fillOpacity={0.18}
                        stroke={activeMetric.color}
                        strokeOpacity={0.5}
                      />
                    )}
                    <Area
                      type="monotone"
                      dataKey="val"
                      stroke={activeMetric.color}
                      fill={activeMetric.color}
                      fillOpacity={0.15}
                      strokeWidth={2}
                      dot={false}
                      connectNulls
                    />
                    <Brush
                      dataKey="x"
                      height={22}
                      stroke={activeMetric.color}
                      tickFormatter={(v) => (hasDistanceSamples ? `${Number(v).toFixed(1)}m` : formatDuration(v))}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>

              {/* Interval mode tabs */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-1.5 border-b border-border pb-2">
                  {[
                    ...(garminLaps.length > 0 ? [{ key: 'laps', label: `${isAppleHealth ? 'Watch' : 'Garmin'} Laps (${garminLaps.length})` }] : []),
                    { key: 'mile', label: '1 Mile' },
                    { key: 'km', label: '1 km' },
                    { key: '400m', label: '400m' },
                    { key: 'custom', label: 'Custom Interval' },
                  ].map((tab) => (
                    <Button
                      key={tab.key}
                      size="sm"
                      variant={intervalMode === tab.key ? 'secondary' : 'ghost'}
                      onClick={() => {
                        setIntervalMode(tab.key);
                        setHighlightedSplitIdx(null);
                      }}
                      className="h-8 text-xs"
                    >
                      {tab.label}
                    </Button>
                  ))}
                </div>

                {/* Custom Interval Range Controls */}
                {intervalMode === 'custom' && (
                  <div className="rounded-xl border border-border bg-muted/30 p-4 space-y-3">
                    <div className="grid sm:grid-cols-2 gap-4">
                      <div>
                        <label className="text-xs font-medium flex justify-between mb-1">
                          <span>Start</span>
                          <span className="text-muted-foreground">
                            {hasDistanceSamples
                              ? formatDistanceMiles((Math.min(customStartPct, customEndPct) / 100) * maxDistM)
                              : formatDuration((Math.min(customStartPct, customEndPct) / 100) * maxTimeSec)}
                          </span>
                        </label>
                        <input
                          type="range"
                          min={0}
                          max={98}
                          value={customStartPct}
                          onChange={(e) => setCustomStartPct(Number(e.target.value))}
                          className="w-full accent-primary"
                        />
                      </div>
                      <div>
                        <label className="text-xs font-medium flex justify-between mb-1">
                          <span>End</span>
                          <span className="text-muted-foreground">
                            {hasDistanceSamples
                              ? formatDistanceMiles((Math.max(customStartPct, customEndPct) / 100) * maxDistM)
                              : formatDuration((Math.max(customStartPct, customEndPct) / 100) * maxTimeSec)}
                          </span>
                        </label>
                        <input
                          type="range"
                          min={2}
                          max={100}
                          value={customEndPct}
                          onChange={(e) => setCustomEndPct(Number(e.target.value))}
                          className="w-full accent-primary"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* Splits Table */}
                {splits.length > 0 && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-border text-muted-foreground text-left">
                          <th className="py-2 pr-3 font-medium">Split</th>
                          <th className="py-2 px-2 font-medium">Dist</th>
                          <th className="py-2 px-2 font-medium">Time</th>
                          <th className="py-2 px-2 font-medium">Pace</th>
                          <th className="py-2 px-2 font-medium">Avg / Max HR</th>
                          <th className="py-2 px-2 font-medium">Cadence</th>
                          <th className="py-2 px-2 font-medium">Power</th>
                          <th className="py-2 pl-2 font-medium">Elev +/-</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/60">
                        {splits.map((sp, i) => {
                          const selected = highlightedSplitIdx === i;
                          return (
                            <tr
                              key={`${sp.label}-${i}`}
                              onClick={() => setHighlightedSplitIdx(selected ? null : i)}
                              className={`cursor-pointer transition-colors hover:bg-muted/60 ${selected ? 'bg-primary/10 font-medium' : ''}`}
                            >
                              <td className="py-2 pr-3 font-medium text-foreground">{sp.label}</td>
                              <td className="py-2 px-2">{sp.distanceM != null ? formatDistanceMiles(sp.distanceM) : '—'}</td>
                              <td className="py-2 px-2">{formatDuration(sp.durationSec)}</td>
                              <td className="py-2 px-2 font-semibold">{formatPacePerMile(sp.avgPaceSecPerKm)}</td>
                              <td className="py-2 px-2">
                                {sp.avgHr != null ? `${sp.avgHr}${sp.maxHr != null ? ` / ${sp.maxHr}` : ''} bpm` : '—'}
                              </td>
                              <td className="py-2 px-2">{sp.avgCadence != null ? formatCadence(sp.avgCadence) : '—'}</td>
                              <td className="py-2 px-2">{sp.avgPowerW != null ? formatPower(sp.avgPowerW) : '—'}</td>
                              <td className="py-2 pl-2">
                                {sp.elevationGainM != null
                                  ? `+${formatElevationFeet(sp.elevationGainM)}${sp.elevationLossM != null ? ` / -${formatElevationFeet(sp.elevationLossM)}` : ''}`
                                  : '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    <p className="text-[11px] text-muted-foreground mt-2">
                      Tip: Click any split row to highlight that segment on the chart above.
                    </p>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground flex items-start gap-2.5">
              <Info className="w-4 h-4 mt-0.5 shrink-0 text-primary" />
              <div className="space-y-1">
                <p className="font-medium text-foreground">Summary-only historical activity</p>
                <p className="text-xs">
                  {isAppleHealth
                    ? 'This Apple Watch workout includes summary running dynamics. Workouts synced with HealthKit time-series samples include interactive interval charts and lap breakdowns.'
                    : 'Historical CSV imports include all Garmin summary running dynamics, weather, and coarse location. New live workouts synced automatically from Garmin include second-by-second interval charts and lap breakdowns.'}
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

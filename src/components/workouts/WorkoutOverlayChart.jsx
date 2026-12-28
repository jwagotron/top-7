import React, { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  ComposedChart,
  Area,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceArea,
} from 'recharts';
import { prepareSamples, formatClock, formatPaceClock, formatElevationNumber, METERS_PER_MILE } from '@/lib/activitySplits';

export const OVERLAY_SERIES = [
  { key: 'pace', label: 'Pace', color: '#3b82f6' },
  { key: 'power', label: 'Power', color: '#f59e0b' },
  { key: 'cadence', label: 'Cadence', color: '#a855f7' },
  { key: 'hr', label: 'HR', color: '#ef4444' },
  { key: 'elev', label: 'Elevation', color: '#9ca3af' },
];

function percentileDomain(values, loP = 0.02, hiP = 0.98) {
  const v = values.filter((x) => x != null && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  let lo = v[Math.floor((v.length - 1) * loP)];
  let hi = v[Math.ceil((v.length - 1) * hiP)];
  if (hi - lo < 1e-9) {
    lo -= 1;
    hi += 1;
  }
  return { lo, hi };
}

function normalize(v, dom, invert = false) {
  if (v == null || !dom) return null;
  let n = (v - dom.lo) / (dom.hi - dom.lo);
  n = Math.max(-0.05, Math.min(1.05, n));
  // Keep lines inside a padded 0..1 band so overlapping series stay readable.
  n = 0.04 + n * 0.92;
  return invert ? 1 - n : n;
}

function OverlayTooltip({ active, payload, units, xMode }) {
  if (!active || !payload || !payload.length) return null;
  const p = payload[0]?.payload;
  if (!p) return null;
  const paceUnit = units === 'km' ? 'min/km' : 'min/mi';
  const rows = [
    p.pace != null && { key: 'pace', label: 'Pace', color: '#3b82f6', value: `${formatPaceClock(p.pace, units)} ${paceUnit}` },
    p.power != null && { key: 'power', label: 'Power', color: '#f59e0b', value: `${Math.round(p.power)} W` },
    p.cadence != null && { key: 'cadence', label: 'Cadence', color: '#a855f7', value: `${Math.round(p.cadence)} spm` },
    p.hr != null && { key: 'hr', label: 'HR', color: '#ef4444', value: `${Math.round(p.hr)} bpm` },
    p.elev != null && {
      key: 'elev',
      label: 'Elevation',
      color: '#9ca3af',
      value: `${formatElevationNumber(p.elev, units)} ${units === 'km' ? 'm' : 'ft'}`,
    },
  ].filter(Boolean);
  const distLabel =
    p.d != null ? `${(units === 'km' ? p.d / 1000 : p.d / METERS_PER_MILE).toFixed(2)} ${units === 'km' ? 'km' : 'mi'}` : null;
  return (
    <div className="rounded-lg bg-sky-600 text-white shadow-lg px-3 py-2 text-xs leading-tight pointer-events-none">
      <div className="font-semibold text-center">
        {p.pace != null ? `${formatPaceClock(p.pace, units)} ${paceUnit}` : formatClock(p.t)}
      </div>
      <div className="text-center opacity-90">
        {xMode === 'distance' && distLabel ? `${distLabel} · ${formatClock(p.t)}` : formatClock(p.t)}
        {xMode !== 'distance' && distLabel ? ` · ${distLabel}` : ''}
      </div>
      {rows.length > 1 && (
        <div className="mt-1.5 pt-1.5 border-t border-white/30 space-y-0.5">
          {rows.map((r) => (
            <div key={r.key} className="flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full inline-block" style={{ background: r.color }} />
                {r.label}
              </span>
              <span className="tabular-nums font-medium">{r.value}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Final Surge-style unified overlay chart. All enabled metrics are drawn on one
 * plot, each normalized to its own range (pace inverted so faster is higher).
 *
 * highlight: split row ({ startSec, endSec, startDistM, endDistM }) or null.
 */
export default function WorkoutOverlayChart({ samples = [], units = 'mi', deviceName = '', highlight = null }) {
  const pts = useMemo(() => prepareSamples(samples), [samples]);
  const hasDistance = useMemo(() => pts.some((p) => p.d != null) && pts.length > 1 && pts[pts.length - 1].d > pts[0].d, [pts]);

  const available = useMemo(() => {
    const map = {};
    for (const s of OVERLAY_SERIES) {
      map[s.key] = pts.some((p) => p[s.key] != null && (s.key === 'elev' || s.key === 'power' || p[s.key] > 0));
    }
    return map;
  }, [pts]);

  const [enabled, setEnabled] = useState({ pace: true, power: true, cadence: true, hr: true, elev: true });
  const [xMode, setXMode] = useState('duration');
  const useDistance = xMode === 'distance' && hasDistance;

  const data = useMemo(() => {
    const domains = {};
    for (const s of OVERLAY_SERIES) {
      const vals = pts
        .map((p) => p[s.key])
        .filter((v) => v != null && (s.key !== 'pace' || (v > 0 && v < 1200)));
      domains[s.key] = percentileDomain(vals);
    }
    const baseD = pts.find((p) => p.d != null)?.d ?? 0;
    return pts
      .filter((p) => !useDistance || p.d != null)
      .map((p) => {
        const paceVal = p.pace != null && p.pace > 0 && p.pace < 1200 ? p.pace : null;
        return {
          ...p,
          x: useDistance
            ? Math.round(((p.d - baseD) / (units === 'km' ? 1000 : METERS_PER_MILE)) * 1000) / 1000
            : p.t,
          n_pace: normalize(paceVal, domains.pace, true),
          n_power: normalize(p.power, domains.power),
          n_cadence: normalize(p.cadence, domains.cadence),
          n_hr: normalize(p.hr, domains.hr),
          n_elev: normalize(p.elev, domains.elev),
        };
      });
  }, [pts, useDistance, units]);

  const highlightBounds = useMemo(() => {
    if (!highlight) return null;
    if (useDistance) {
      if (highlight.startDistM == null || highlight.endDistM == null) return null;
      const baseD = pts.find((p) => p.d != null)?.d ?? 0;
      const div = units === 'km' ? 1000 : METERS_PER_MILE;
      return { x1: (highlight.startDistM - baseD) / div, x2: (highlight.endDistM - baseD) / div };
    }
    if (highlight.startSec == null || highlight.endSec == null) return null;
    return { x1: highlight.startSec, x2: highlight.endSec };
  }, [highlight, useDistance, pts, units]);

  const on = (key) => enabled[key] && available[key];
  const anyOn = OVERLAY_SERIES.some((s) => on(s.key));

  return (
    <div className="space-y-3">
      {deviceName && <p className="text-xs text-muted-foreground">{deviceName}</p>}
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-lg font-bold tracking-tight">Charts</h3>
        <div className="inline-flex rounded-md text-sm" role="group" aria-label="Chart X axis">
          {[
            { key: 'duration', label: 'Duration' },
            { key: 'distance', label: 'Distance' },
          ].map((opt) => {
            const disabled = opt.key === 'distance' && !hasDistance;
            const active = (opt.key === 'distance') === useDistance;
            return (
              <button
                key={opt.key}
                type="button"
                disabled={disabled}
                onClick={() => setXMode(opt.key)}
                aria-pressed={active}
                className={`px-2 py-1 transition-colors disabled:opacity-40 ${
                  active ? 'text-red-500 font-semibold' : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="h-64 sm:h-72 w-full -ml-2">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 4 }}>
            <CartesianGrid strokeDasharray="4 4" opacity={0.18} vertical />
            <XAxis
              dataKey="x"
              type="number"
              domain={['dataMin', 'dataMax']}
              tickFormatter={(v) => (useDistance ? Number(v).toFixed(2) : formatClock(v))}
              tick={{ fontSize: 11, fill: 'currentColor' }}
              tickLine={false}
              axisLine={false}
              minTickGap={40}
            />
            <YAxis yAxisId="n" domain={[0, 1]} hide />
            <Tooltip
              content={<OverlayTooltip units={units} xMode={useDistance ? 'distance' : 'duration'} />}
              cursor={{ stroke: '#38bdf8', strokeWidth: 1.5 }}
              isAnimationActive={false}
            />
            {highlightBounds && (
              <ReferenceArea
                yAxisId="n"
                x1={highlightBounds.x1}
                x2={highlightBounds.x2}
                fill="#38bdf8"
                fillOpacity={0.14}
                stroke="#38bdf8"
                strokeOpacity={0.45}
              />
            )}
            {on('elev') && (
              <Area
                yAxisId="n"
                type="monotone"
                dataKey="n_elev"
                stroke="#9ca3af"
                strokeOpacity={0.5}
                fill="#9ca3af"
                fillOpacity={0.22}
                dot={false}
                activeDot={false}
                connectNulls
                isAnimationActive={false}
              />
            )}
            {on('pace') && (
              <Line
                yAxisId="n"
                type="linear"
                dataKey="n_pace"
                stroke="#3b82f6"
                strokeWidth={1.6}
                dot={false}
                activeDot={{ r: 4, fill: '#22c55e', stroke: '#fff', strokeWidth: 1.5 }}
                connectNulls
                isAnimationActive={false}
              />
            )}
            {on('power') && (
              <Line
                yAxisId="n"
                type="linear"
                dataKey="n_power"
                stroke="#f59e0b"
                strokeWidth={1.4}
                dot={false}
                activeDot={{ r: 3 }}
                connectNulls
                isAnimationActive={false}
              />
            )}
            {on('hr') && (
              <Line
                yAxisId="n"
                type="linear"
                dataKey="n_hr"
                stroke="#ef4444"
                strokeWidth={1.6}
                dot={false}
                activeDot={{ r: 3 }}
                connectNulls
                isAnimationActive={false}
              />
            )}
            {on('cadence') && (
              <Line
                yAxisId="n"
                type="linear"
                dataKey="n_cadence"
                stroke="#a855f7"
                strokeWidth={0}
                dot={{ r: 1.6, fill: '#a855f7', strokeWidth: 0 }}
                activeDot={{ r: 3.5, fill: '#a855f7' }}
                connectNulls
                isAnimationActive={false}
              />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      {!anyOn && (
        <p className="text-xs text-muted-foreground text-center -mt-2">Turn on a metric below to see it on the chart.</p>
      )}

      {/* Metric toggle switches */}
      <div className="grid grid-cols-3 gap-y-4 pt-1">
        {OVERLAY_SERIES.map((s, i) => {
          const avail = available[s.key];
          const isOn = on(s.key);
          return (
            <div
              key={s.key}
              className={`flex flex-col items-center gap-2 py-1 ${i % 3 !== 0 ? 'border-l border-border/60' : ''}`}
            >
              <span className={`text-sm ${avail ? 'text-foreground' : 'text-muted-foreground/60'}`}>{s.label}</span>
              <button
                type="button"
                role="switch"
                aria-checked={isOn}
                aria-label={`${s.label} ${avail ? '' : '(not recorded)'}`}
                disabled={!avail}
                title={avail ? undefined : `${s.label} was not recorded for this workout`}
                onClick={() => setEnabled((prev) => ({ ...prev, [s.key]: !prev[s.key] }))}
                className="relative inline-flex h-7 w-[52px] items-center rounded-full border-2 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                style={{
                  borderColor: isOn ? s.color : 'hsl(var(--muted-foreground) / 0.5)',
                  background: isOn ? `${s.color}22` : 'transparent',
                }}
              >
                <span
                  className="absolute h-5 w-5 rounded-full border-2 flex items-center justify-center transition-all"
                  style={{
                    borderColor: isOn ? s.color : 'hsl(var(--muted-foreground) / 0.6)',
                    left: isOn ? 26 : 2,
                  }}
                >
                  {isOn && (
                    <svg viewBox="0 0 12 12" className="w-3 h-3" aria-hidden="true">
                      <path d="M2.5 6.5l2.2 2.2 4.8-5" fill="none" stroke={s.color} strokeWidth="1.8" strokeLinecap="round" />
                    </svg>
                  )}
                </span>
              </button>
              {!avail && <span className="text-[10px] text-muted-foreground/60 -mt-1">Not recorded</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

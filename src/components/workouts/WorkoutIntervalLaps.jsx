import React, { useEffect, useMemo, useState } from 'react';
import {
  INTERVAL_PRESETS,
  buildIntervalSplits,
  computeSplitsTotal,
  customDistanceToMeters,
  customTimeToSeconds,
  formatClock,
  formatPaceClock,
  formatDistanceNumber,
  formatElevationNumber,
  hasDistanceStream,
} from '@/lib/activitySplits';

const VIEWS = [
  { key: 'pace', label: 'Distance/Pace' },
  { key: 'elev', label: 'Elevation' },
  { key: 'cadence', label: 'Cadence' },
];

const dash = (v, fmt = (x) => x) => (v == null ? '—' : fmt(v));

/**
 * Final Surge-style interval laps analyzer.
 * onSelectSplit(split | null) lets the parent highlight the tapped lap on the overlay chart.
 */
export default function WorkoutIntervalLaps({
  samples = [],
  laps = [],
  units = 'mi',
  watchLabel = 'Watch Laps',
  onSelectSplit,
}) {
  const hasSamples = Array.isArray(samples) && samples.length > 1;
  const hasDistance = useMemo(() => hasDistanceStream(samples), [samples]);
  const hasLaps = Array.isArray(laps) && laps.length > 0;

  const options = useMemo(
    () =>
      INTERVAL_PRESETS.map((p) => {
        let disabled = false;
        if (p.kind === 'laps') disabled = !hasLaps;
        else if (p.kind === 'custom_time') disabled = !hasSamples;
        else disabled = !hasDistance;
        return { ...p, label: p.kind === 'laps' ? watchLabel : p.label, disabled };
      }),
    [hasLaps, hasSamples, hasDistance, watchLabel],
  );

  const [mode, setMode] = useState(() => (hasLaps ? 'watch_laps' : hasDistance ? '1mi' : 'custom_time'));
  const [view, setView] = useState('pace');
  const [selectedIdx, setSelectedIdx] = useState(null);
  const [customDist, setCustomDist] = useState('');
  const [customDistUnit, setCustomDistUnit] = useState(units === 'km' ? 'km' : 'mi');
  const [customMin, setCustomMin] = useState('2');
  const [customSec, setCustomSec] = useState('0');

  useEffect(() => {
    setMode(hasLaps ? 'watch_laps' : hasDistance ? '1mi' : 'custom_time');
    setSelectedIdx(null);
  }, [hasLaps, hasDistance, samples, laps]);

  useEffect(() => {
    onSelectSplit?.(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  const customDistanceM = customDistanceToMeters(customDist, customDistUnit);
  const customSeconds = customTimeToSeconds(customMin, customSec);

  const splits = useMemo(
    () =>
      buildIntervalSplits({
        samples,
        laps,
        mode,
        custom: { distanceM: customDistanceM, seconds: customSeconds },
      }),
    [samples, laps, mode, customDistanceM, customSeconds],
  );
  const total = useMemo(() => computeSplitsTotal(splits), [splits]);

  const distUnit = units === 'km' ? 'km' : 'mi';
  const elevUnit = units === 'km' ? 'm' : 'ft';
  const hasPower = splits.some((s) => s.avgPower != null);

  const columns = useMemo(() => {
    const base = [
      { key: 'lap', label: 'Lap', render: (s) => (s.isTotal ? 'Total' : s.lapIndex) },
      { key: 'dist', label: 'Dist', unit: distUnit, render: (s) => formatDistanceNumber(s.distance_m, units) },
      { key: 'time', label: 'Time', render: (s) => formatClock(s.duration_sec) },
    ];
    if (view === 'elev') {
      return [
        ...base,
        { key: 'gain', label: 'Elev Gain', unit: elevUnit, render: (s) => dash(s.elevGainM, (v) => `+${formatElevationNumber(v, units)}`) },
        { key: 'loss', label: 'Elev Loss', unit: elevUnit, render: (s) => dash(s.elevLossM, (v) => `-${formatElevationNumber(v, units)}`) },
        { key: 'grade', label: 'Avg Grade', unit: '%', render: (s) => dash(s.avgGradePct, (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}`) },
      ];
    }
    if (view === 'cadence') {
      return [
        ...base,
        { key: 'avgcad', label: 'Avg Cadence', unit: 'spm', render: (s) => dash(s.avgCadence) },
        { key: 'maxcad', label: 'Max Cadence', unit: 'spm', render: (s) => dash(s.maxCadence) },
        { key: 'stride', label: 'Stride', unit: 'm', render: (s) => dash(s.avgStrideM, (v) => Number(v).toFixed(2)) },
      ];
    }
    return [
      ...base,
      { key: 'pace', label: 'Pace', unit: `min/${distUnit}`, render: (s) => formatPaceClock(s.avgPaceSecPerKm, units) },
      { key: 'hr', label: 'Avg HR', unit: 'bpm', render: (s) => dash(s.avgHr) },
      hasPower
        ? { key: 'pwr', label: 'Avg Pwr', unit: 'W', render: (s) => dash(s.avgPower) }
        : { key: 'maxhr', label: 'Max HR', unit: 'bpm', render: (s) => dash(s.maxHr) },
    ];
  }, [view, units, distUnit, elevUnit, hasPower]);

  const handleRow = (sp, i) => {
    const next = selectedIdx === i ? null : i;
    setSelectedIdx(next);
    onSelectSplit?.(next == null ? null : sp);
  };

  const needsCustomDistance = mode === 'custom_distance';
  const needsCustomTime = mode === 'custom_time';

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-lg font-bold tracking-tight">Laps</h3>
        <label className="inline-flex items-center gap-1 text-sm">
          <span className="sr-only">Interval</span>
          <select
            value={mode}
            onChange={(e) => setMode(e.target.value)}
            className="bg-transparent text-foreground font-medium text-right pr-1 py-1 rounded focus:outline-none focus:ring-1 focus:ring-primary cursor-pointer"
            aria-label="Interval size"
          >
            {options.map((o) => (
              <option key={o.key} value={o.key} disabled={o.disabled} className="bg-background text-foreground">
                {o.label}
                {o.disabled ? ' (unavailable)' : ''}
              </option>
            ))}
          </select>
        </label>
      </div>

      {(needsCustomDistance || needsCustomTime) && (
        <div className="flex flex-wrap items-end gap-2 rounded-lg border border-border bg-muted/30 p-3">
          {needsCustomDistance && (
            <>
              <label className="text-xs text-muted-foreground">
                Interval distance
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="any"
                  value={customDist}
                  onChange={(e) => setCustomDist(e.target.value)}
                  placeholder="e.g. 1.5"
                  className="mt-1 block w-28 h-8 rounded-md border border-input bg-background px-2 text-sm text-foreground"
                />
              </label>
              <select
                value={customDistUnit}
                onChange={(e) => setCustomDistUnit(e.target.value)}
                aria-label="Custom distance unit"
                className="h-8 rounded-md border border-input bg-background px-2 text-sm"
              >
                <option value="mi">mi</option>
                <option value="km">km</option>
                <option value="m">m</option>
              </select>
              {customDist !== '' && !customDistanceM && (
                <span className="text-xs text-destructive">Enter a distance greater than 0.</span>
              )}
            </>
          )}
          {needsCustomTime && (
            <>
              <div className="flex gap-1 mr-1">
                {[1, 2, 3, 5].map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      setCustomMin(String(m));
                      setCustomSec('0');
                    }}
                    className={`h-8 px-2.5 rounded-full border text-xs ${
                      Number(customMin) === m && Number(customSec || 0) === 0
                        ? 'bg-foreground text-background border-foreground'
                        : 'border-border text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {m} min
                  </button>
                ))}
              </div>
              <label className="text-xs text-muted-foreground">
                Min
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  value={customMin}
                  onChange={(e) => setCustomMin(e.target.value)}
                  className="mt-1 block w-16 h-8 rounded-md border border-input bg-background px-2 text-sm text-foreground"
                />
              </label>
              <label className="text-xs text-muted-foreground">
                Sec
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  max="59"
                  value={customSec}
                  onChange={(e) => setCustomSec(e.target.value)}
                  className="mt-1 block w-16 h-8 rounded-md border border-input bg-background px-2 text-sm text-foreground"
                />
              </label>
            </>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Lap columns">
        {VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            role="tab"
            aria-selected={view === v.key}
            onClick={() => setView(v.key)}
            className={`px-3.5 py-1.5 rounded-full text-sm font-semibold transition-colors ${
              view === v.key ? 'bg-foreground text-background' : 'bg-muted text-muted-foreground hover:text-foreground'
            }`}
          >
            {v.label}
          </button>
        ))}
      </div>

      {splits.length === 0 ? (
        <p className="text-sm text-muted-foreground py-3">
          {needsCustomDistance && !customDistanceM
            ? 'Enter a custom interval distance to split this workout.'
            : needsCustomTime && !customSeconds
              ? 'Enter a custom interval time to split this workout.'
              : 'No intervals available for this selection.'}
        </p>
      ) : (
        <div className="overflow-x-auto -mx-1">
          <table className="w-full text-sm tabular-nums">
            <thead>
              <tr className="text-muted-foreground">
                {columns.map((c, ci) => (
                  <th
                    key={c.key}
                    className={`py-1.5 px-2 font-semibold align-bottom ${ci === 0 ? 'text-left' : 'text-right'}`}
                  >
                    <div>{c.label}</div>
                    {c.unit && <div className="text-xs font-normal">{c.unit}</div>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {splits.map((sp, i) => {
                const selected = selectedIdx === i;
                return (
                  <tr
                    key={`${mode}-${sp.lapIndex}-${i}`}
                    onClick={() => handleRow(sp, i)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleRow(sp, i);
                      }
                    }}
                    tabIndex={0}
                    aria-selected={selected}
                    className={`cursor-pointer border-t border-border/40 transition-colors hover:bg-muted/50 ${
                      selected ? 'bg-sky-500/15' : ''
                    }`}
                  >
                    {columns.map((c, ci) => (
                      <td key={c.key} className={`py-2.5 px-2 ${ci === 0 ? 'text-left' : 'text-right'}`}>
                        {c.render(sp)}
                        {ci === 0 && sp.partial ? <span className="text-[10px] text-muted-foreground ml-1">partial</span> : null}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
            {total && (
              <tfoot>
                <tr className="border-t border-border font-bold bg-muted/40">
                  {columns.map((c, ci) => (
                    <td key={c.key} className={`py-2.5 px-2 ${ci === 0 ? 'text-left' : 'text-right'}`}>
                      {c.render(total)}
                    </td>
                  ))}
                </tr>
              </tfoot>
            )}
          </table>
          <p className="text-[11px] text-muted-foreground mt-2 px-1">Tap a lap to highlight it on the chart.</p>
        </div>
      )}
    </div>
  );
}

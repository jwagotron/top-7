import React from 'react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Cell } from 'recharts';
import { format } from 'date-fns';
import { useUnits } from '@/hooks/useUnits';
import { parseDateOnly } from '@/lib/dateUtils';
import { weeklyTrend } from '@/lib/dashboardHome';

/** 4-week mileage trend (distance only, one axis) for the athlete home screen. */
export default function MileageTrend({ items = [], weeks = 4 }) {
  const { toDisplay, label } = useUnits();
  const data = weeklyTrend(items, new Date(), weeks).map(w => ({
    week: w.current ? 'This wk' : format(parseDateOnly(w.start), 'MMM d'),
    distance: Number(toDisplay(w.km).toFixed(1)),
    runs: w.count,
    current: w.current,
  }));
  const total = data.reduce((s, d) => s + d.distance, 0);

  return (
    <section className="rounded-2xl bg-muted/40 border border-border/30 shadow-sm">
      <div className="px-5 pt-5 pb-1 flex items-baseline justify-between gap-2">
        <h3 className="text-base font-bold tracking-tight">{weeks}-Week Mileage</h3>
        <span className="text-xs text-muted-foreground">{total.toFixed(1)} {label} total</span>
      </div>
      <div className="px-3 pb-4">
        <div className="h-[180px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} barCategoryGap="25%">
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
              <XAxis dataKey="week" axisLine={false} tickLine={false} tick={{ fontSize: 11 }} />
              <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 11 }} width={32} />
              <Tooltip
                formatter={(v, _n, p) => [`${v} ${label} · ${p?.payload?.runs ?? 0} activities`, 'Distance']}
                contentStyle={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: '12px', fontSize: '12px' }}
              />
              <Bar dataKey="distance" name={`Distance (${label})`} radius={[6, 6, 0, 0]}>
                {data.map((d, i) => (
                  <Cell key={i} fill={d.current ? 'hsl(var(--primary))' : 'hsl(var(--secondary))'} fillOpacity={d.current ? 1 : 0.7} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </section>
  );
}

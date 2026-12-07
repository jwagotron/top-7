import React from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { format, parseISO } from 'date-fns';
import { Flame, Medal, TrendingUp } from 'lucide-react';
import { formatTime } from '@/components/analytics/PersonalRecords';

const safeDate = (d, fmt = 'MMM d, yyyy') => {
  try { return d ? format(parseISO(d), fmt) : null; } catch { return null; }
};

/**
 * Read-only records summary for the coach's athlete profile.
 * `records` is the payload of the getAthleteRecords function:
 * { personal_records, race_predictions, streaks, badges, goals, benchmark_efforts }.
 */
export default function AthleteRecordsCard({ records }) {
  const prs = [...(records?.personal_records || [])].sort((a, b) => (a.time_seconds || 0) - (b.time_seconds || 0));
  const predictions = records?.race_predictions || [];
  const streaks = records?.streaks || [];
  const badges = records?.badges || [];
  const goals = records?.goals || [];

  if (!prs.length && !predictions.length && !streaks.length && !badges.length && !goals.length) {
    return <p className="text-muted-foreground text-sm text-center py-4">No personal records or goals yet.</p>;
  }

  return (
    <div className="space-y-3">
      {prs.length > 0 && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm flex items-center gap-2"><Medal className="w-4 h-4" /> Personal records</CardTitle></CardHeader>
          <CardContent className="space-y-1.5">
            {prs.map(p => (
              <div key={p.id} className="flex items-center justify-between text-sm">
                <span className="font-medium">{p.distance_key}</span>
                <span className="text-right">
                  <span className="font-bold text-primary">{formatTime(p.time_seconds)}</span>
                  {safeDate(p.date_set) && <span className="text-[10px] text-muted-foreground ml-2">{safeDate(p.date_set)}</span>}
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {predictions.length > 0 && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm flex items-center gap-2"><TrendingUp className="w-4 h-4" /> Race predictions</CardTitle></CardHeader>
          <CardContent className="space-y-1.5">
            {predictions.map(p => (
              <div key={p.id} className="flex items-center justify-between text-sm">
                <span className="font-medium">{p.distance}</span>
                <span className="text-right">
                  <span className="font-bold">{formatTime(p.predicted_time_sec)}</span>
                  {p.confidence && <Badge variant="outline" className="text-[10px] ml-2">{p.confidence}</Badge>}
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {(streaks.length > 0 || badges.length > 0) && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm flex items-center gap-2"><Flame className="w-4 h-4" /> Streaks &amp; badges</CardTitle></CardHeader>
          <CardContent className="space-y-1.5">
            {streaks.map(s => (
              <div key={s.id} className="flex items-center justify-between text-sm">
                <span className="font-medium capitalize">{String(s.streak_type || '').replace(/_/g, ' ')}</span>
                <span><span className="font-bold">{s.current_count ?? 0}</span><span className="text-[10px] text-muted-foreground ml-1">current · best {s.best_count ?? 0}</span></span>
              </div>
            ))}
            {badges.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {badges.map(b => <Badge key={b.id} variant="secondary" className="text-[10px]">{b.label || b.badge_type}</Badge>)}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {goals.length > 0 && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Goals</CardTitle></CardHeader>
          <CardContent className="space-y-1.5">
            {goals.map(g => (
              <div key={g.id} className="flex items-center justify-between text-sm gap-2">
                <span className="font-medium">{g.title}</span>
                {g.status && <Badge variant="outline" className="text-[10px] shrink-0">{String(g.status).replace(/_/g, ' ')}</Badge>}
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

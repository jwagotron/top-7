import React, { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Watch, ChevronRight } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { getTeamSyncedActivities } from '@/lib/wearables/api';
import { useUnits } from '@/hooks/useUnits';

/**
 * Coach view: an athlete's shared watch-synced workouts, each opening the
 * workout detail page (overlay chart + interval laps analyzer).
 * getTeamActivities only returns activities the athlete consented to share.
 */
export default function AthleteSyncedActivities({ teamId, athleteEmail }) {
  const navigate = useNavigate();
  const { toDisplay, label } = useUnits();

  const { data, isLoading, error } = useQuery({
    queryKey: ['athlete-profile-synced-activities', teamId, athleteEmail],
    queryFn: () => getTeamSyncedActivities({ teamId, athleteEmails: [athleteEmail] }),
    enabled: !!teamId && !!athleteEmail,
    staleTime: 30_000,
  });

  const activities = useMemo(() => {
    const rows = Array.isArray(data?.activities) ? data.activities : [];
    const key = String(athleteEmail || '').toLowerCase();
    return rows
      .filter((a) => !a.user_email || String(a.user_email).toLowerCase() === key)
      .sort((a, b) => Date.parse(b.started_at || 0) - Date.parse(a.started_at || 0))
      .slice(0, 20);
  }, [data, athleteEmail]);

  if (!teamId || !athleteEmail) return null;

  const open = (id) => id && navigate(`/activities/${id}`);

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <Watch className="w-4 h-4 text-primary" />
          Synced Watch Workouts
          {activities.length > 0 && (
            <Badge variant="outline" className="text-[10px] ml-auto">{activities.length}</Badge>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {error ? (
          <p className="text-xs text-muted-foreground">Synced workouts are not available for this athlete.</p>
        ) : isLoading ? (
          <p className="text-sm text-muted-foreground py-2">Loading synced workouts…</p>
        ) : activities.length === 0 ? (
          <p className="text-sm text-muted-foreground py-2">
            No shared watch workouts yet. They appear here once the athlete connects a watch and shares workouts with coaches.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {activities.map((a) => {
              const distKm = (a.distance_m || 0) / 1000;
              const when = a.started_at ? new Date(a.started_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
              return (
                <li
                  key={a.id || `${a.started_at}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => open(a.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      open(a.id);
                    }
                  }}
                  className="py-2.5 px-2 -mx-2 rounded-lg flex items-center justify-between gap-3 cursor-pointer hover:bg-muted/60 transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">{a.title || 'Workout'}</p>
                    <p className="text-xs text-muted-foreground">
                      {[when, distKm > 0 ? `${toDisplay(distKm).toFixed(1)} ${label}` : null].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 text-xs text-primary shrink-0">
                    Analyze <ChevronRight className="w-4 h-4" />
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

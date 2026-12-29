import React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck, Flag } from 'lucide-react';
import { format } from 'date-fns';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useAuth } from '@/lib/AuthContext';
import { useRole } from '@/lib/RoleContext';
import { useSafety, SAFETY_QUERY_KEY } from '@/components/safety/SafetyActions';
import { blockRecordsFrom, parseSafetyBody, unblockUser, loadReportsForReview, REPORT_REASONS } from '@/lib/moderation';

const reasonLabel = (v) => REPORT_REASONS.find((r) => r.value === v)?.label || v || 'Not given';

/** Blocked users (with Unblock) and, for coaches and admins, reports to review. Shown on Messages. */
export default function SafetyPanel() {
  const { user } = useAuth();
  const { role } = useRole();
  const qc = useQueryClient();
  const { records } = useSafety(user?.email);
  const blocks = blockRecordsFrom(records);
  const canReview = role === 'coach' || user?.role === 'admin';

  const { data: reports = [] } = useQuery({
    queryKey: ['safety-reports', user?.email],
    queryFn: () => loadReportsForReview(user),
    enabled: !!user?.email && canReview,
  });

  if (!blocks.length && !(canReview && reports.length)) return null;

  const handleUnblock = async (rec) => {
    try {
      await unblockUser(rec.id);
      qc.invalidateQueries({ queryKey: [SAFETY_QUERY_KEY] });
      qc.invalidateQueries({ queryKey: ['messages'] });
      toast.success('User unblocked.');
    } catch (e) {
      toast.error(e?.message || 'Could not unblock. Please try again.');
    }
  };

  return (
    <div className="mt-6 space-y-4">
      {blocks.length > 0 && (
        <div className="bg-card border border-border rounded-2xl p-4">
          <h3 className="text-sm font-semibold flex items-center gap-2 mb-3"><ShieldCheck className="w-4 h-4" /> Blocked users ({blocks.length})</h3>
          <ul className="space-y-2">
            {blocks.map((rec) => {
              const b = parseSafetyBody(rec);
              return (
                <li key={rec.id} className="flex items-center justify-between gap-3 text-sm">
                  <span className="truncate">{b.blocked_name || b.blocked_email}</span>
                  <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => handleUnblock(rec)}>Unblock</Button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {canReview && reports.length > 0 && (
        <div className="bg-card border border-border rounded-2xl p-4">
          <h3 className="text-sm font-semibold flex items-center gap-2 mb-3"><Flag className="w-4 h-4" /> Reports to review ({reports.length})</h3>
          <ul className="space-y-3">
            {reports.map((rec) => {
              const r = parseSafetyBody(rec);
              return (
                <li key={rec.id} className="text-xs border border-border/60 rounded-xl p-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{r.content_type === 'workout_comment' ? 'Workout comment' : 'Message'} reported</span>
                    <Badge variant="outline" className="text-[10px]">{reasonLabel(r.reason)}</Badge>
                  </div>
                  <p className="text-muted-foreground">Reported by {r.reporter_email} · about {r.reported_user_name || r.reported_user_email || 'unknown user'}</p>
                  {r.snapshot && <p className="italic">"{r.snapshot}"</p>}
                  {r.details && <p>Details: {r.details}</p>}
                  <p className="text-muted-foreground/70">{r.reported_at ? format(new Date(r.reported_at), 'MMM d, yyyy h:mm a') : ''}</p>
                </li>
              );
            })}
          </ul>
          <p className="text-[11px] text-muted-foreground mt-3">Reports are reviewed within 24 hours. Contact: dan@stratagemims.com</p>
        </div>
      )}
    </div>
  );
}

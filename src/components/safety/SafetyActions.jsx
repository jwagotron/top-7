import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Flag, Ban, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { useAuth } from '@/lib/AuthContext';
import { useRole } from '@/lib/RoleContext';
import {
  REPORT_REASONS,
  loadMySafetyRecords,
  blockedEmailsFrom,
  blockUser,
  reportContent,
} from '@/lib/moderation';

export const SAFETY_QUERY_KEY = 'safety-records';

/** The signed-in user's safety records and blocked-email set. */
export function useSafety(userEmail) {
  const q = useQuery({
    queryKey: [SAFETY_QUERY_KEY, userEmail],
    queryFn: () => loadMySafetyRecords(userEmail),
    enabled: !!userEmail,
    staleTime: 15000,
  });
  const records = q.data || [];
  return { records, blocked: blockedEmailsFrom(records), isLoading: q.isLoading };
}

/**
 * "Report" and "Block user" actions for a message or comment written by someone else.
 */
export default function SafetyActions({ contentType, contentId, authorEmail, authorName, snapshot, onBlocked, compact = false }) {
  const { user } = useAuth();
  const { role } = useRole();
  const qc = useQueryClient();
  const [reportOpen, setReportOpen] = useState(false);
  const [reason, setReason] = useState('harassment');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const { blocked } = useSafety(user?.email);

  if (!user?.email || !authorEmail || authorEmail.toLowerCase() === user.email.toLowerCase()) return null;
  const isBlocked = blocked.has(authorEmail.toLowerCase());
  const who = authorName || authorEmail;
  const size = compact ? 'text-[11px] h-6 px-1.5' : 'text-xs h-8 px-2';

  const submitReport = async (alsoBlock) => {
    setBusy(true);
    try {
      await reportContent({
        user, role, contentType, contentId,
        reportedUserEmail: authorEmail, reportedUserName: authorName,
        reason, details, snapshot,
      });
      if (alsoBlock && !isBlocked) {
        await blockUser({ user, blockedEmail: authorEmail, blockedName: authorName });
      }
      qc.invalidateQueries({ queryKey: [SAFETY_QUERY_KEY] });
      qc.invalidateQueries({ queryKey: ['safety-reports'] });
      qc.invalidateQueries({ queryKey: ['messages'] });
      setReportOpen(false);
      setDetails('');
      toast.success(alsoBlock ? 'Report sent and user blocked. We review reports within 24 hours.' : 'Report sent. We review reports within 24 hours.');
      if (alsoBlock) onBlocked?.();
    } catch (e) {
      toast.error(e?.message || 'Could not send the report. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleBlock = async () => {
    if (!window.confirm(`Block ${who}? You won't see their messages or comments anymore, and you won't be able to message them. You can unblock them from Messages.`)) return;
    setBusy(true);
    try {
      await blockUser({ user, blockedEmail: authorEmail, blockedName: authorName });
      qc.invalidateQueries({ queryKey: [SAFETY_QUERY_KEY] });
      qc.invalidateQueries({ queryKey: ['messages'] });
      toast.success(`${who} is blocked.`);
      onBlocked?.();
    } catch (e) {
      toast.error(e?.message || 'Could not block this user. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="flex items-center gap-1">
        <Button type="button" variant="ghost" size="sm" className={`gap-1 text-muted-foreground ${size}`} onClick={() => setReportOpen(true)} aria-label="Report">
          <Flag className="w-3.5 h-3.5" /> Report
        </Button>
        {!isBlocked && (
          <Button type="button" variant="ghost" size="sm" className={`gap-1 text-muted-foreground ${size}`} onClick={handleBlock} disabled={busy} aria-label="Block user">
            <Ban className="w-3.5 h-3.5" /> Block user
          </Button>
        )}
      </div>

      <Dialog open={reportOpen} onOpenChange={setReportOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Report {contentType === 'workout_comment' ? 'comment' : 'message'}</DialogTitle>
            <DialogDescription>
              Tell us what is wrong with this {contentType === 'workout_comment' ? 'comment' : 'message'} from {who}. Our team reviews every report within 24 hours.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Reason</Label>
              <div className="space-y-1.5">
                {REPORT_REASONS.map((r) => (
                  <label key={r.value} className="flex items-center gap-2 text-sm cursor-pointer">
                    <input type="radio" name={`report-reason-${contentId}`} value={r.value} checked={reason === r.value} onChange={() => setReason(r.value)} />
                    {r.label}
                  </label>
                ))}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Details (optional)</Label>
              <Textarea value={details} onChange={(e) => setDetails(e.target.value)} rows={3} placeholder="Anything else we should know?" className="text-sm" />
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setReportOpen(false)} disabled={busy}>Cancel</Button>
              {!isBlocked && (
                <Button type="button" variant="outline" onClick={() => submitReport(true)} disabled={busy}>Report &amp; block</Button>
              )}
              <Button type="button" onClick={() => submitReport(false)} disabled={busy} className="gap-1.5">
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Submit report
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

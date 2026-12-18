import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { useAuth } from '@/lib/AuthContext';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { UserCheck, Check, X, Loader2 } from 'lucide-react';
import { pendingInvitesForAthlete } from '@/lib/coachLinks';

/**
 * Athlete-side card for pending Coach-Athlete invitations.
 * Coaches cannot silently link athletes; the athlete must explicitly accept here.
 */
export default function CoachInvitationsCard() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [busyId, setBusyId] = useState(null);
  const [feedback, setFeedback] = useState('');

  const { data: invites = [] } = useQuery({
    queryKey: ['athlete-coach-invites', user?.email],
    queryFn: async () => {
      if (!user?.email) return [];
      const all = await base44.entities.AthleteInvitation.list('-invited_at', 50);
      return pendingInvitesForAthlete(all, user.email);
    },
    enabled: !!user?.email && user?.user_type !== 'coach',
  });

  if (!invites.length && !feedback) return null;

  const respond = async (inv, decision) => {
    setFeedback('');
    setBusyId(inv.id);
    try {
      const res = await base44.functions.invoke('respondToCoachInvite', {
        invitation_id: inv.id,
        decision,
      });
      const data = res?.data ?? res;
      if (data?.error) throw new Error(data.error);
      setFeedback(
        decision === 'accept'
          ? `Accepted coach link from ${inv.coach_email}. Watch data remains private unless you opt in on Device Sync.`
          : `Declined invitation from ${inv.coach_email}.`
      );
      qc.invalidateQueries({ queryKey: ['athlete-coach-invites', user?.email] });
      qc.invalidateQueries({ queryKey: ['coach-athletes'] });
    } catch (err) {
      setFeedback(err?.message || 'Could not update invitation right now.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card className="border-primary/30 bg-primary/5">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm flex items-center gap-2">
          <UserCheck className="w-4 h-4 text-primary" />
          Coach Invitations ({invites.length})
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-xs text-muted-foreground">
          Accepting links this coach to assign workouts and plans. Your watch or health data is never shared unless you separately opt in on Device Sync.
        </p>
        {invites.map((inv) => (
          <div
            key={inv.id}
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-border bg-background p-3"
          >
            <div className="min-w-0">
              <p className="font-medium text-sm truncate">{inv.coach_email}</p>
              <p className="text-xs text-muted-foreground">
                Invited {inv.invited_at ? new Date(inv.invited_at).toLocaleDateString() : 'recently'}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                size="sm"
                disabled={busyId === inv.id}
                onClick={() => respond(inv, 'accept')}
                className="gap-1"
              >
                {busyId === inv.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                Accept
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busyId === inv.id}
                onClick={() => respond(inv, 'decline')}
                className="gap-1"
              >
                <X className="w-3.5 h-3.5" />
                Decline
              </Button>
            </div>
          </div>
        ))}
        {feedback && <p className="text-xs text-muted-foreground" role="status">{feedback}</p>}
      </CardContent>
    </Card>
  );
}

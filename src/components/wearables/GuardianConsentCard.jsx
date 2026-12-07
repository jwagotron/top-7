import React, { useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { validateGuardianRequest } from '@/lib/wearables/consent';
import { buildGuardianEmail } from '@/lib/wearables/guardianEmail';
import { requestGuardianReview } from '@/lib/wearables/api';

const LABELS = {
  none: 'Not requested',
  pending: 'Waiting for guardian',
  completed: 'Guardian responded',
  declined: 'Declined',
  expired: 'Link expired',
};

/**
 * Minor athletes: ask a parent or guardian to review. The guardian makes their own,
 * separate collect and share choices on their own page; the athlete cannot approve
 * on their behalf. Email sending is NOT wired (see wearables-drafts/README.md).
 */
export default function GuardianConsentCard({ step, athleteEmail, athleteName, status = 'none', onStatusChange }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showDraft, setShowDraft] = useState(false);
  const draft = useMemo(() => buildGuardianEmail({ guardianName: name, athleteName }), [name, athleteName]);

  const send = async (e) => {
    e.preventDefault();
    const check = validateGuardianRequest({ athleteEmail, guardianEmail: email, guardianName: name });
    if (!check.ok) { setError(check.error); return; }
    setError('');
    setBusy(true);
    try {
      await requestGuardianReview({ guardianName: name, guardianEmail: email });
      onStatusChange('pending');
    } catch (err) {
      setError(err?.message || 'Could not send the request.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="text-base">{step ? `${step}. ` : ''}Parent or guardian permission</CardTitle>
        <Badge variant="outline">{LABELS[status] || status}</Badge>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          Because you're under 18, nothing is collected from a watch until both you and a parent or guardian agree.
          They choose separately what may be collected and what, if anything, your coach can see.
        </p>
        {status !== 'pending' && status !== 'completed' && (
          <form onSubmit={send} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="g-name">Parent or guardian name</Label>
              <Input id="g-name" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="g-email">Parent or guardian email</Label>
              <Input id="g-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            {error && <p className="text-destructive" role="alert">{error}</p>}
            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={busy}>{busy ? 'Sending…' : 'Ask for permission'}</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setShowDraft((v) => !v)}>
                {showDraft ? 'Hide email preview' : 'Preview email'}
              </Button>
            </div>
          </form>
        )}
        {status === 'pending' && <p>We'll let you know when your parent or guardian responds. The link lasts 7 days.</p>}
        {showDraft && (
          <pre className="whitespace-pre-wrap text-xs bg-muted rounded p-3">{`Subject: ${draft.subject}\n\n${draft.body}`}</pre>
        )}
      </CardContent>
    </Card>
  );
}

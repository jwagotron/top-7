import React, { useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { validateGuardianRequest } from '@/lib/wearables/consent';
import { buildGuardianEmail } from '@/lib/wearables/guardianEmail';
import { requestGuardianConsent, revokeConsent } from '@/lib/wearables/api';

const STATUS_COPY = {
  none: { label: 'Not requested', tone: 'outline' },
  pending: { label: 'Waiting for guardian', tone: 'secondary' },
  granted: { label: 'Approved', tone: 'default' },
  revoked: { label: 'Withdrawn', tone: 'destructive' },
  expired: { label: 'Link expired', tone: 'destructive' },
  declined: { label: 'Declined', tone: 'destructive' },
};

/**
 * Step 2 for athletes 13-17: ask a parent or guardian to approve.
 * The guardian approves from a link in their email (see GuardianConfirm page).
 * Props: athleteEmail, athleteName, sharing, state ('none'|'pending'|...), onStateChange(state)
 */
export default function GuardianConsentCard({ athleteEmail, athleteName, sharing, state = 'none', onStateChange }) {
  const [guardianName, setGuardianName] = useState('');
  const [guardianEmail, setGuardianEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [showEmail, setShowEmail] = useState(false);

  const preview = useMemo(
    () => buildGuardianEmail({ guardianName, athleteName, confirmUrl: 'https://top-7.app/guardian-confirm?token=…', sharing }),
    [guardianName, athleteName, sharing],
  );

  const send = async (e) => {
    e.preventDefault();
    setError('');
    setNote('');
    const check = validateGuardianRequest({ athleteEmail, guardianEmail, guardianName });
    if (!check.ok) {
      setError(check.error);
      return;
    }
    setBusy(true);
    try {
      const res = await requestGuardianConsent({ guardianName, guardianEmail, sharing });
      onStateChange?.('pending');
      setNote(res?.previewOnly
        ? 'Preview only: no email was sent. Guardian emails will start once Top 7 turns on device sync.'
        : `We emailed ${guardianEmail.trim()}. The link works for 7 days.`);
    } catch (err) {
      setError(err?.message || 'Could not send the request. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const withdraw = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await revokeConsent({ reason: 'athlete_withdrew' });
      onStateChange?.('revoked');
      setNote(res?.previewOnly ? 'Preview only: nothing was changed.' : 'Permission withdrawn. Watch syncing has stopped.');
    } catch (err) {
      setError(err?.message || 'Could not withdraw permission. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const s = STATUS_COPY[state] || STATUS_COPY.none;
  const canRequest = ['none', 'revoked', 'expired', 'declined'].includes(state);

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
        <CardTitle className="text-base">2. Parent or guardian approval</CardTitle>
        <Badge variant={s.tone}>{s.label}</Badge>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          A parent or guardian must approve before Top 7 collects any data from your watch. They can withdraw permission at any time.
        </p>
        {canRequest && (
          <form onSubmit={send} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="guardian-name">Parent or guardian name</Label>
                <Input id="guardian-name" value={guardianName} onChange={(e) => setGuardianName(e.target.value)} autoComplete="off" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="guardian-email">Parent or guardian email</Label>
                <Input id="guardian-email" type="email" value={guardianEmail} onChange={(e) => setGuardianEmail(e.target.value)} autoComplete="off" />
              </div>
            </div>
            <div className="flex gap-2 flex-wrap">
              <Button type="submit" size="sm" disabled={busy}>{busy ? 'Sending…' : 'Send approval request'}</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setShowEmail((v) => !v)}>
                {showEmail ? 'Hide email' : 'See the email they get'}
              </Button>
            </div>
          </form>
        )}
        {(state === 'pending' || state === 'granted') && (
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={withdraw}>
            {state === 'pending' ? 'Cancel request' : 'Withdraw permission'}
          </Button>
        )}
        {showEmail && (
          <pre className="whitespace-pre-wrap text-xs bg-muted/50 border border-border rounded-lg p-3 max-h-72 overflow-auto">
            {`Subject: ${preview.subject}\n\n${preview.body}`}
          </pre>
        )}
        {note && <p className="text-xs text-muted-foreground" role="status">{note}</p>}
        {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
      </CardContent>
    </Card>
  );
}

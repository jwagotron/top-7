import React, { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Copy, Check, ExternalLink } from 'lucide-react';
import { validateGuardianRequest, normalizeRosterCode } from '@/lib/wearables/consent';
import { buildGuardianEmail } from '@/lib/wearables/guardianEmail';
import { requestGuardianReview } from '@/lib/wearables/api';
import { WEARABLES_BACKEND_ENABLED } from '@/lib/wearables/config';

/**
 * Step 3 for athletes aged 13-17: ask a parent or guardian to review and consent.
 * The guardian's email can't be the athlete's own email, and the guardian verifies
 * their relationship using the team roster invite code on /guardian-consent.
 */
export default function GuardianConsentCard({ step = 3, athleteEmail, athleteName, status = 'none', onStatusChange }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [rosterCode, setRosterCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(null);
  const [reviewUrl, setReviewUrl] = useState('');
  const [copied, setCopied] = useState(false);

  const send = async (e) => {
    e.preventDefault();
    setError('');
    setCopied(false);
    const check = validateGuardianRequest({ athleteEmail, guardianEmail: email, guardianName: name });
    if (!check.ok) { setError(check.error); return; }
    setBusy(true);
    try {
      const normCode = normalizeRosterCode(rosterCode);
      const res = await requestGuardianReview({ guardianName: name, guardianEmail: email, rosterCode: normCode });
      if (res.previewOnly) {
        setPreview(
          buildGuardianEmail({
            guardianName: name,
            athleteName,
            confirmUrl: 'https://top-7.app/guardian-consent?token=[7-day-link]',
            withdrawUrl: 'https://top-7.app/guardian-consent?token=[7-day-link]&mode=withdraw',
            rosterCodeHint: normCode,
          })
        );
      } else if (res.reviewUrl) {
        setReviewUrl(res.reviewUrl);
      }
      onStatusChange?.('pending');
    } catch (err) {
      setError(err?.message || 'Could not create the guardian review link.');
    } finally {
      setBusy(false);
    }
  };

  const copyReviewLink = async () => {
    if (!reviewUrl) return;
    try {
      await navigator.clipboard.writeText(reviewUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setError('Could not copy automatically — select and copy the link below.');
    }
  };

  if (status === 'completed') {
    return (
      <Card>
        <CardHeader><CardTitle className="text-base">{step}. Parent or guardian permission</CardTitle></CardHeader>
        <CardContent className="text-sm text-muted-foreground">Parent or guardian consent is on file.</CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">{step}. Parent or guardian permission</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p>Because you are under 18, a parent or guardian must also agree before Top 7 connects to any watch service. They will verify your team roster code, choose what is collected and shared, accept the Terms of Use, and receive a one-tap withdrawal link.</p>
        {status === 'pending' && !reviewUrl && (
          <p className="text-amber-700 dark:text-amber-300 text-xs">
            Waiting for your parent or guardian to respond.{!WEARABLES_BACKEND_ENABLED && ' (Preview mode: no email was sent.)'}
          </p>
        )}
        <form onSubmit={send} className="space-y-3">
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="guardian-name">Parent or guardian name</Label>
              <Input id="guardian-name" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div>
              <Label htmlFor="guardian-email">Parent or guardian email</Label>
              <Input id="guardian-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </div>
          </div>
          <div>
            <Label htmlFor="guardian-roster-hint">Team roster invite code (optional here; your guardian enters this to verify)</Label>
            <Input
              id="guardian-roster-hint"
              value={rosterCode}
              onChange={(e) => setRosterCode(e.target.value.toUpperCase())}
              placeholder="e.g. TESTT7A1"
              className="uppercase max-w-xs"
            />
          </div>
          {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
          <Button type="submit" size="sm" disabled={busy}>
            {status === 'pending' ? 'Create a new review link' : 'Create parent/guardian review link'}
          </Button>
        </form>
        {reviewUrl && (
          <div className="rounded-lg border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 dark:border-emerald-800 p-3 space-y-2">
            <p className="text-xs font-medium text-emerald-900 dark:text-emerald-200">
              Send this 7-day review link to your parent or guardian (or hand them this device to open it):
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Input readOnly value={reviewUrl} className="text-xs bg-background flex-1 min-w-[200px]" onFocus={(e) => e.target.select()} />
              <Button type="button" size="sm" variant="default" onClick={copyReviewLink} className="gap-1.5 shrink-0">
                {copied ? <><Check className="w-3.5 h-3.5" /> Copied</> : <><Copy className="w-3.5 h-3.5" /> Copy Link</>}
              </Button>
              <a
                href={reviewUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs underline text-foreground px-1"
              >
                Open <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>
        )}
        {preview && (
          <details className="text-xs border rounded p-2 bg-muted/40" open>
            <summary className="cursor-pointer font-medium">Preview of email (not sent)</summary>
            <p className="mt-2 font-medium">Subject: {preview.subject}</p>
            <pre className="whitespace-pre-wrap mt-1 font-sans text-muted-foreground">{preview.body}</pre>
          </details>
        )}
      </CardContent>
    </Card>
  );
}

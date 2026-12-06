import React, { useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { confirmGuardianConsent } from '@/lib/wearables/api';
import PreviewBanner from '@/components/wearables/PreviewBanner';
import { WEARABLES_BACKEND_ENABLED } from '@/lib/wearables/config';

/**
 * Public page a parent or guardian opens from the approval email:
 *   /guardian-confirm?token=...
 * NOT ROUTED YET: registering the route needs a one-line change in src/App.jsx,
 * which the p0-fixes branch is editing. Add it after p0-fixes merges:
 *   <Route path="/guardian-confirm" element={<GuardianConfirm />} />  (public, outside ProtectedRoute)
 * The token is sent to the confirmGuardianConsent server function, which looks up
 * the ConsentRecord by the token's SHA-256 hash. The guardian does not need a Top 7 account.
 */
export default function GuardianConfirm() {
  const token = useMemo(() => new URLSearchParams(window.location.search).get('token') || '', []);
  const [typedName, setTypedName] = useState('');
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  const decide = async (decision) => {
    setError('');
    if (decision === 'approve' && (!agree || typedName.trim().length < 2)) {
      setError('Type your full name and tick the box to approve.');
      return;
    }
    setBusy(true);
    try {
      const res = await confirmGuardianConsent({ token, guardianTypedName: typedName, decision });
      setResult(res);
    } catch (err) {
      setError(err?.message || 'Something went wrong. Please try the link again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-background p-4 flex items-start justify-center">
      <Card className="w-full max-w-lg mt-8">
        <CardHeader><CardTitle>Approve watch data for your athlete</CardTitle></CardHeader>
        <CardContent className="space-y-4 text-sm">
          {!WEARABLES_BACKEND_ENABLED && <PreviewBanner>Preview: approvals are not recorded yet.</PreviewBanner>}
          {!token && <p className="text-destructive">This link is missing its code. Open the link from the email again.</p>}
          {result ? (
            <p role="status">
              {result.status === 'granted'
                ? 'Thank you. Your approval is recorded. You can withdraw it any time by contacting Top 7 through the Support page at top-7.app/support.'
                : 'Got it. Nothing will be collected from the watch.'}
            </p>
          ) : (
            <>
              <p>
                Your athlete asked to connect a sports watch or fitness app to Top 7, the training app their cross country coach uses.
                Approving lets Top 7 collect workout data from that watch and show workout summaries to the coach.
                Sleep, heart rate variability and readiness are shared only if your athlete turns them on, and GPS routes are off by default.
              </p>
              <p>
                You can withdraw permission at any time. Withdrawing stops new data from being collected. Read the{' '}
                <a className="underline" href="/privacy">privacy policy</a>.
              </p>
              <div className="space-y-1.5">
                <Label htmlFor="guardian-typed-name">Your full name</Label>
                <Input id="guardian-typed-name" value={typedName} onChange={(e) => setTypedName(e.target.value)} />
              </div>
              <label className="flex items-start gap-2">
                <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-1" />
                <span>I am this athlete's parent or legal guardian and I approve.</span>
              </label>
              <div className="flex gap-2">
                <Button disabled={busy || !token} onClick={() => decide('approve')}>Approve</Button>
                <Button variant="outline" disabled={busy || !token} onClick={() => decide('decline')}>Decline</Button>
              </div>
            </>
          )}
          {error && <p className="text-destructive" role="alert">{error}</p>}
        </CardContent>
      </Card>
    </div>
  );
}

import React, { useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import ConsentStep from '@/components/wearables/ConsentStep';
import PreviewBanner from '@/components/wearables/PreviewBanner';
import { confirmGuardianConsent, getGuardianRequest } from '@/lib/wearables/api';
import { noticeHash } from '@/lib/wearables/consentText';
import { WEARABLES_BACKEND_ENABLED } from '@/lib/wearables/config';

/**
 * Public page a parent or guardian opens from the review email: /guardian-consent?token=...
 * NOT ROUTED YET: registering it needs one line in src/App.jsx, which the p0-fixes
 * branch is editing. Add after p0-fixes merges (public, outside ProtectedRoute):
 *   <Route path="/guardian-consent" element={<GuardianConfirm />} />
 * The guardian gives two SEPARATE consents (collect, then optionally share) and signs
 * with their typed name. Open decision (Counsel memo §2.4): the memo prefers guardians
 * use their own Top 7 account linked by a roster invite code instead of an email link.
 */
export default function GuardianConfirm() {
  const token = useMemo(() => new URLSearchParams(window.location.search).get('token') || '', []);
  const [info, setInfo] = useState(null);
  const [collect, setCollect] = useState(null);
  const [share, setShare] = useState(null); // null = not answered, {} = declined sharing
  const [typedName, setTypedName] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!token) return;
    getGuardianRequest(token).then(setInfo).catch((e) => setError(e?.message || 'This link is not valid.'));
  }, [token]);

  const submit = async (decision) => {
    setError('');
    if (decision === 'approve' && typedName.trim().length < 2) { setError('Type your full name to sign.'); return; }
    setBusy(true);
    try {
      const res = await confirmGuardianConsent({
        token, typedName, decision, collect: collect || {}, share: share || {},
        collectNoticeHash: await noticeHash('collect', 'guardian'), shareNoticeHash: await noticeHash('share', 'guardian'),
      });
      setResult(res.status);
    } catch (err) {
      setError(err?.message || 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  if (!token) return <div className="p-6 max-w-xl mx-auto text-sm">This link is missing its code. Open the link from the email again.</div>;
  if (result) {
    return (
      <div className="p-6 max-w-xl mx-auto"><Card><CardContent className="p-5 text-sm">
        {result === 'completed' ? 'Thank you. Your choices are saved. You can withdraw at any time using the link in the email or by contacting us.' : 'Understood. Nothing will be collected.'}
      </CardContent></Card></div>
    );
  }
  const athlete = info?.athleteName || 'your athlete';

  return (
    <div className="p-4 lg:p-6 max-w-2xl mx-auto space-y-4">
      {!WEARABLES_BACKEND_ENABLED && <PreviewBanner>Preview: nothing is saved.</PreviewBanner>}
      <h1 className="text-xl font-semibold">Permission for {athlete} to use watch sync in Top 7</h1>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      {!collect && (
        <ConsentStep step={1} kind="collect" audience="guardian" busy={busy}
          onSubmit={setCollect} onDecline={() => submit('decline')} />
      )}
      {collect && share === null && (
        <ConsentStep step={2} kind="share" audience="guardian" coachNames={info?.coachNames || []} allowed={collect} busy={busy}
          onSubmit={setShare} onDecline={() => setShare({})} />
      )}
      {collect && share !== null && (
        <Card>
          <CardHeader><CardTitle className="text-base">3. Sign</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p>Typing your name confirms you are {athlete}'s parent or legal guardian and agree to the choices above.</p>
            <div className="space-y-1.5">
              <Label htmlFor="g-sign">Your full name</Label>
              <Input id="g-sign" value={typedName} onChange={(e) => setTypedName(e.target.value)} />
            </div>
            <div className="flex gap-2">
              <Button size="sm" disabled={busy} onClick={() => submit('approve')}>Sign and save</Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => submit('decline')}>Decline</Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

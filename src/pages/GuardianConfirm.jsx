import React, { useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import ConsentStep from '@/components/wearables/ConsentStep';
import PreviewBanner from '@/components/wearables/PreviewBanner';
import { confirmGuardianConsent, getGuardianRequest, withdrawGuardianConsent } from '@/lib/wearables/api';
import { noticeHash, GUARDIAN_TERMS_SUMMARY } from '@/lib/wearables/consentText';
import { validateGuardianVerification } from '@/lib/wearables/consent';
import { WEARABLES_BACKEND_ENABLED, TERMS_VERSION, OPERATOR_NAME, OPERATOR_CONTACT_EMAIL, DELETION_SLA_DAYS } from '@/lib/wearables/config';

/**
 * Public page a parent or guardian opens from the review or withdrawal email:
 *  - Review & consent: /guardian-consent?token=...
 *  - One-tap withdrawal: /guardian-consent?token=...&mode=withdraw
 *
 * Routed in src/App.jsx as a public standalone route (outside AuthProvider).
 * Implements Counsel memo §2.1.5, §2.3, §2.4:
 *  1. Separate collection consent (nothing pre-ticked)
 *  2. Separate coach-sharing consent (nothing pre-ticked; nothing shared by default)
 *  3. Guardian relationship + team roster code verification + separate Terms of Use acceptance + signature
 *  4. One-tap guardian withdrawal (cuts coach access immediately, revokes Garmin/Google tokens, optional 45-day deletion)
 */
export default function GuardianConfirm() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const token = useMemo(() => params.get('token') || '', [params]);
  const initialWithdraw = useMemo(() => params.get('mode') === 'withdraw', [params]);

  const [mode, setMode] = useState(initialWithdraw ? 'withdraw' : 'review'); // 'review' | 'withdraw'
  const [info, setInfo] = useState(null);
  const [collect, setCollect] = useState(null);
  const [share, setShare] = useState(null); // null = not answered, {} = declined sharing
  const [relationship, setRelationship] = useState('parent');
  const [authorityConfirmed, setAuthorityConfirmed] = useState(false);
  const [rosterCode, setRosterCode] = useState('');
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [typedName, setTypedName] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null); // { kind, status, previewOnly, message }
  const [error, setError] = useState('');

  useEffect(() => {
    if (!token) return;
    getGuardianRequest(token).then(setInfo).catch((e) => setError(e?.message || 'This link is not valid.'));
  }, [token]);

  const verificationCheck = useMemo(
    () =>
      validateGuardianVerification({
        rosterCode,
        expectedRosterCode: info?.expectedRosterCode || null,
        relationship,
        authorityConfirmed,
        typedName,
        termsAccepted,
        termsVersion: TERMS_VERSION,
      }),
    [rosterCode, info?.expectedRosterCode, relationship, authorityConfirmed, typedName, termsAccepted]
  );

  const submit = async (decision) => {
    setError('');
    if (decision === 'approve' && !verificationCheck.ok) {
      setError(verificationCheck.error);
      return;
    }
    setBusy(true);
    try {
      const res = await confirmGuardianConsent({
        token,
        typedName,
        decision,
        collect: collect || {},
        share: share || {},
        collectNoticeHash: await noticeHash('collect', 'guardian'),
        shareNoticeHash: await noticeHash('share', 'guardian'),
        rosterCode,
        relationship,
        authorityConfirmed,
        termsAccepted: decision === 'approve' ? termsAccepted : false,
        termsVersion: TERMS_VERSION,
      });
      const isPreview = !WEARABLES_BACKEND_ENABLED || !!res?.previewOnly;
      setResult({
        kind: 'consent',
        status: res.status,
        previewOnly: isPreview,
        message:
          res.status === 'completed'
            ? isPreview
              ? 'Preview complete. Nothing was saved to the database because watch sync is still in preview mode. When watch sync launches, your verified choices and Terms acceptance will be recorded and you can withdraw in one tap anytime.'
              : 'Thank you. Your verified choices and Terms acceptance have been recorded. You can withdraw in one tap at any time using the withdrawal link in your email.'
            : isPreview
              ? 'Preview complete (declined). Nothing was saved and nothing will be collected.'
              : 'Understood. Nothing will be collected from your athlete’s watch.',
      });
    } catch (err) {
      setError(err?.message || 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const handleOneTapWithdraw = async (kind, deleteData = false) => {
    setError('');
    setBusy(true);
    try {
      const res = await withdrawGuardianConsent({ token, kind, deleteData });
      const isPreview = !WEARABLES_BACKEND_ENABLED || !!res?.previewOnly;
      let msg;
      if (kind === 'share') {
        msg = isPreview
          ? 'Preview complete: coach sharing would end immediately. Nothing was written to the database while watch sync is in preview mode.'
          : 'Coach sharing has been stopped immediately. Coaches can no longer see your athlete’s wearable data.';
      } else if (deleteData) {
        msg = isPreview
          ? `Preview complete: collection and coach sharing would stop immediately, Garmin/Google tokens would be marked for revocation, and deletion would be queued for completion within ${DELETION_SLA_DAYS} days. Nothing was written while in preview mode.`
          : `Collection and coach sharing stopped immediately, connected watch tokens have been queued for revocation, and your deletion request is scheduled to complete within ${DELETION_SLA_DAYS} days.`;
      } else {
        msg = isPreview
          ? 'Preview complete: collection and coach sharing would stop immediately and connected watch tokens (Garmin, Google Health, Apple Health, Health Connect) would be marked for revocation. Nothing was written while in preview mode.'
          : 'Collection and coach sharing stopped immediately, and connected watch services have been disconnected and tokens marked for revocation.';
      }
      setResult({ kind: 'withdraw', status: 'withdrawn', previewOnly: isPreview, message: msg });
    } catch (err) {
      setError(err?.message || 'Could not process withdrawal.');
    } finally {
      setBusy(false);
    }
  };

  if (!token) {
    return (
      <div className="p-6 max-w-xl mx-auto space-y-3 text-sm">
        {!WEARABLES_BACKEND_ENABLED && (
          <PreviewBanner>Preview mode: watch sync backend is turned off. Nothing is saved.</PreviewBanner>
        )}
        <Card>
          <CardContent className="p-5 space-y-2">
            <p className="font-medium">This link is missing its verification code.</p>
            <p className="text-muted-foreground">
              Open the full review or one-tap withdrawal link from your Top 7 email, or contact{' '}
              <a href={`mailto:${OPERATOR_CONTACT_EMAIL}`} className="underline">{OPERATOR_CONTACT_EMAIL}</a> for help.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (result) {
    return (
      <div className="p-6 max-w-xl mx-auto space-y-4">
        {(!WEARABLES_BACKEND_ENABLED || result.previewOnly) && (
          <PreviewBanner>
            Preview mode only — nothing was saved to the database, no tokens were changed, and no email was sent.
          </PreviewBanner>
        )}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {result.kind === 'withdraw' ? 'Guardian withdrawal' : result.status === 'completed' ? 'Guardian consent recorded' : 'Consent declined'}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p>{result.message}</p>
            <div className="flex flex-wrap gap-3 text-xs text-muted-foreground pt-1">
              <a href="/privacy" className="underline">Privacy Policy</a>
              <a href="/health-privacy" className="underline">Consumer Health Data Privacy Policy</a>
              <a href="/terms" className="underline">Terms of Use</a>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  const athlete = info?.athleteName || 'your athlete';

  return (
    <div className="p-4 lg:p-6 max-w-2xl mx-auto space-y-4">
      {!WEARABLES_BACKEND_ENABLED && (
        <PreviewBanner>
          Preview mode: watch sync backend is off. You can review the full guardian flow, but nothing is saved.
        </PreviewBanner>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <h1 className="text-xl font-semibold">
          {mode === 'withdraw'
            ? `Withdraw permission for ${athlete}`
            : `Permission for ${athlete} to use watch sync in Top 7`}
        </h1>
        <Button
          size="sm"
          variant="outline"
          onClick={() => { setError(''); setMode((m) => (m === 'withdraw' ? 'review' : 'withdraw')); }}
        >
          {mode === 'withdraw' ? 'Back to consent review' : 'One-tap withdraw permission'}
        </Button>
      </div>

      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}

      {mode === 'withdraw' ? (
        <Card className="border-destructive/40">
          <CardHeader>
            <CardTitle className="text-base">One-tap guardian withdrawal</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p>
              As a parent or legal guardian, you can revoke permission for <strong>{athlete}</strong> with one tap—no sign-in or support ticket required.
            </p>
            <ul className="list-disc pl-5 text-xs text-muted-foreground space-y-1">
              <li><strong>Stop sharing with coach:</strong> cuts coach visibility to wearable data immediately.</li>
              <li><strong>Stop collecting &amp; revoke tokens:</strong> stops all watch sync, cuts coach sharing immediately, and marks Garmin Connect, Google Health / Health Connect, and Apple Health tokens for revocation.</li>
              <li><strong>Stop &amp; delete data:</strong> does all of the above and queues deletion of collected wearable data within {DELETION_SLA_DAYS} days (backups purged within 6 months).</li>
            </ul>
            <div className="flex flex-wrap gap-2 pt-2">
              <Button size="sm" variant="outline" disabled={busy} onClick={() => handleOneTapWithdraw('share', false)}>
                Stop sharing with coach immediately
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => handleOneTapWithdraw('collect', false)}>
                Stop collecting &amp; revoke watch tokens
              </Button>
              <Button size="sm" variant="destructive" disabled={busy} onClick={() => handleOneTapWithdraw('collect', true)}>
                Stop collecting &amp; delete data (45 days)
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <>
          {!collect && (
            <ConsentStep
              step={1}
              kind="collect"
              audience="guardian"
              busy={busy}
              onSubmit={setCollect}
              onDecline={() => submit('decline')}
            />
          )}
          {collect && share === null && (
            <ConsentStep
              step={2}
              kind="share"
              audience="guardian"
              coachNames={info?.coachNames || []}
              allowed={collect}
              busy={busy}
              onSubmit={setShare}
              onDecline={() => setShare({})}
            />
          )}
          {collect && share !== null && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">3. Verify, accept Terms &amp; sign</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4 text-sm">
                <p className="text-xs text-muted-foreground">
                  Health-data consent (Steps 1–2) is separate from the Terms of Use below. To verify your relationship to {athlete}, enter the team roster code from the coach or team.
                </p>

                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="guardian-relationship">Your relationship to {athlete}</Label>
                    <select
                      id="guardian-relationship"
                      value={relationship}
                      onChange={(e) => setRelationship(e.target.value)}
                      className="mt-1 flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
                    >
                      <option value="parent">Parent</option>
                      <option value="legal_guardian">Legal Guardian</option>
                    </select>
                  </div>
                  <div>
                    <Label htmlFor="guardian-roster-code">Team roster invite code</Label>
                    <Input
                      id="guardian-roster-code"
                      value={rosterCode}
                      onChange={(e) => setRosterCode(e.target.value.toUpperCase())}
                      placeholder="e.g. TESTT7A1"
                      className="mt-1 uppercase"
                    />
                  </div>
                </div>

                <label className="flex items-start gap-2.5 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={authorityConfirmed}
                    onChange={(e) => setAuthorityConfirmed(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    I confirm that I am the parent or legal guardian of {athlete} and am authorized to make these decisions on their behalf.
                  </span>
                </label>

                <div className="rounded-md border border-border bg-muted/40 p-3 space-y-2">
                  <p className="text-xs font-medium">Terms of Use acceptance (separate from watch-data consent)</p>
                  <p className="text-xs text-muted-foreground">{GUARDIAN_TERMS_SUMMARY}</p>
                  <label className="flex items-start gap-2.5 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={termsAccepted}
                      onChange={(e) => setTermsAccepted(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      I have read and accept the{' '}
                      <a href="/terms" target="_blank" rel="noopener noreferrer" className="underline font-medium">
                        Top 7 Terms of Use
                      </a>{' '}
                      (v{TERMS_VERSION}, operated by {OPERATOR_NAME}) and have reviewed the{' '}
                      <a href="/health-privacy" target="_blank" rel="noopener noreferrer" className="underline font-medium">
                        Consumer Health Data Privacy Policy
                      </a>{' '}
                      on behalf of {athlete}.
                    </span>
                  </label>
                </div>

                <div>
                  <Label htmlFor="guardian-sig">Type your full legal name to sign</Label>
                  <Input
                    id="guardian-sig"
                    value={typedName}
                    onChange={(e) => setTypedName(e.target.value)}
                    placeholder="Full name"
                    className="mt-1"
                  />
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  <Button
                    disabled={busy || !verificationCheck.ok}
                    onClick={() => submit('approve')}
                  >
                    Approve &amp; sign
                  </Button>
                  <Button variant="outline" disabled={busy} onClick={() => submit('decline')}>
                    Decline
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

import React, { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { useAuth } from '@/lib/AuthContext';
import TopBar from '@/components/layout/TopBar';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Upload } from 'lucide-react';
import FitImportDialog from '@/components/workouts/FitImportDialog';
import AgeGate from '@/components/wearables/AgeGate';
import ConsentStep from '@/components/wearables/ConsentStep';
import GuardianConsentCard from '@/components/wearables/GuardianConsentCard';
import SharingSettings from '@/components/wearables/SharingSettings';
import ProviderStatusList from '@/components/wearables/ProviderStatusList';
import PreviewBanner from '@/components/wearables/PreviewBanner';
import { buildLedgerEntry, canConnectWearable, effectiveConsent, NOTICE_VERSION } from '@/lib/wearables/consent';
import { noticeHash } from '@/lib/wearables/consentText';
import { getMyWearableStatus, recordConsent } from '@/lib/wearables/api';
import { WEARABLES_BACKEND_ENABLED, OPERATOR_NAME } from '@/lib/wearables/config';
import { GOOGLE_LIMITED_USE } from '@/lib/wearables/consentText';
import { displayName } from '@/lib/displayName';

const SOURCES = ['garmin', 'google_health', 'apple_health', 'health_connect'];

/**
 * Device Sync. Flow (Counsel memo, Dec 6 2026):
 *  1 neutral age + state (one submission) -> 2 collect consent -> 3 guardian (under 18)
 *  -> 4 optional, separate share consent -> 5 manage / withdraw -> sources.
 * In preview mode (backend off) choices live only in this page's memory.
 */
export default function GarminConnect() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [showImport, setShowImport] = useState(false);
  const [age, setAge] = useState(null); // {status, age, residencyState}
  const [ledger, setLedger] = useState([]);
  const [guardianStatus, setGuardianStatus] = useState('none');
  const [skipped, setSkipped] = useState({});
  const [busy, setBusy] = useState(false);
  const [statusError, setStatusError] = useState('');
  const isCoach = user?.user_type === 'coach';

  useEffect(() => {
    let alive = true;
    getMyWearableStatus()
      .then((s) => {
        if (!alive || s.previewOnly) return;
        if (s.ageStatus) setAge({ status: s.ageStatus, age: null, residencyState: s.residencyState, birthDate: s.birthDate || null });
        setLedger(s.ledger || []);
        if (s.guardianRequest?.status) setGuardianStatus(s.guardianRequest.status);
      })
      .catch((err) => alive && setStatusError(err?.message || 'Could not load your device settings.'));
    return () => { alive = false; };
  }, []);

  const minor = age?.status === 'minor_needs_guardian';
  const role = minor ? 'teen' : 'adult';
  const eligible = age && (age.status === 'minor_needs_guardian' || age.status === 'adult');
  const ctx = { ageStatus: age?.status, birthDate: age?.birthDate };
  const collect = useMemo(() => (eligible ? effectiveConsent(ledger, { kind: 'collect', ...ctx }) : null), [ledger, eligible, age]);
  const share = useMemo(() => (eligible ? effectiveConsent(ledger, { kind: 'share', ...ctx }) : null), [ledger, eligible, age]);
  const myCollectDone = ledger.some((e) => e.actor_role === role && e.kind === 'collect' && e.action === 'grant' && e.notice_version === NOTICE_VERSION);
  const myShareDone = ledger.some((e) => e.actor_role === role && e.kind === 'share' && e.notice_version === NOTICE_VERSION);
  const myCollected = useMemo(() => {
    const mine = ledger.filter((e) => e.actor_role === role && e.kind === 'collect').sort((a, b) => b.recorded_at.localeCompare(a.recorded_at))[0];
    return mine?.action === 'grant' ? mine.categories : null;
  }, [ledger, role]);

  // The athlete's OWN latest share grant. A teen can withdraw their own consent even while
  // the guardian's is pending (Counsel memo 2.3: either party can revoke, as easily as consenting).
  const myShared = useMemo(() => {
    const mine = ledger.filter((e) => e.actor_role === role && e.kind === 'share').sort((a, b) => b.recorded_at.localeCompare(a.recorded_at))[0];
    return mine?.action === 'grant' ? mine.categories : null;
  }, [ledger, role]);

  const gate = useMemo(() => (age
    ? canConnectWearable({ ageStatus: age.status, residencyState: age.residencyState, ledger, email: user?.email, birthDate: age.birthDate })
    : { allowed: false, reason: 'dob_required' }), [age, ledger, user?.email]);

  const consent = async (kind, categories) => {
    setBusy(true);
    try {
      const hash = await noticeHash(kind, role);
      await recordConsent({ kind, categories, sources: SOURCES, noticeVersion: NOTICE_VERSION, noticeHash: hash });
      // Preview mode: keep the entry locally so the flow can be tried. The server builds the real one.
      setLedger((l) => [...l, buildLedgerEntry({ athleteEmail: user?.email || 'preview@example.com', actorRole: role, kind, action: 'grant', categories, sources: SOURCES, noticeHash: hash })]);
    } catch (err) {
      setStatusError(err?.message || 'Could not save your choice.');
    } finally {
      setBusy(false);
    }
  };

  const onWithdrawn = (kind) => {
    const now = new Date();
    setLedger((l) => {
      const roles = minor ? ['teen'] : ['adult'];
      const kinds = kind === 'collect' ? ['collect', 'share'] : ['share'];
      const adds = [];
      for (const r of roles) for (const k of kinds) adds.push({ actor_role: r, kind: k, action: 'revoke', categories: {}, notice_version: NOTICE_VERSION, recorded_at: now.toISOString() });
      return [...l, ...adds];
    });
  };

  const handleImport = (data) => {
    base44.entities.Workout.create({ ...data }).then(() => qc.invalidateQueries({ queryKey: ['workouts'] }));
    setShowImport(false);
  };

  return (
    <div className="min-h-screen bg-background">
      <FitImportDialog open={showImport} onClose={() => setShowImport(false)} onImport={handleImport} />
      <TopBar title="Device Sync">
        <Button size="sm" variant="outline" onClick={() => setShowImport(true)} className="gap-1.5">
          <Upload className="w-4 h-4" /> Import File
        </Button>
      </TopBar>
      <div className="p-4 lg:p-6 max-w-3xl mx-auto space-y-6">
        <Card>
          <CardContent className="p-5 space-y-2">
            <h2 className="font-semibold text-lg">Watch sync is not live yet</h2>
            <p className="text-sm text-muted-foreground">
              We're building automatic sync for Garmin first, then Fitbit and Pixel Watch, Apple Watch and Android Health Connect.
              It will start as a small South Carolina pilot. Until then, export a <strong>.fit</strong> file from Garmin Connect and use <em>Import File</em> above.
            </p>
          </CardContent>
        </Card>

        {!WEARABLES_BACKEND_ENABLED && (
          <PreviewBanner>Preview: you can try the steps below, but nothing is saved and no emails are sent.</PreviewBanner>
        )}
        {statusError && <p className="text-sm text-destructive" role="alert">{statusError}</p>}

        <Card>
          <CardHeader><CardTitle className="text-base">How watch sync &amp; consent works</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs text-muted-foreground">
            <p>
              Operated by <strong>{OPERATOR_NAME}</strong>. Watch sync requires two separate opt-in consents: one to collect data from connected sources (<strong>Garmin Connect, Google Health / Fitbit, Apple Health, and Android Health Connect</strong> — these are where watch data comes from; Top 7 does not send data back to them) and a second, separate choice to share any category with your coach.
            </p>
            <p>
              <strong>Nothing is shared with coaches by default.</strong> <strong>GPS location and routes are never collected or shared.</strong> Athletes under 18 require both teen and verified parent/guardian consent. Either can withdraw in one tap at any time: withdrawal immediately stops coach sharing and marks connected watch services for immediate disconnection and token revocation. Permanently deleting previously synced health data is optional (a checkbox on withdrawal or a separate deletion request) and is completed within 45 days; backups are purged within 6 months.
            </p>
            <p>{GOOGLE_LIMITED_USE}</p>
            <p className="flex flex-wrap gap-3 pt-1">
              <a href="/health-privacy" className="underline text-foreground">Consumer Health Data Privacy Policy</a>
              <a href="/privacy" className="underline text-foreground">Privacy Policy</a>
              <a href="/terms" className="underline text-foreground">Terms of Use</a>
            </p>
          </CardContent>
        </Card>

        {isCoach ? (
          <Card>
            <CardHeader><CardTitle className="text-base">For coaches</CardTitle></CardHeader>
            <CardContent className="text-sm text-muted-foreground space-y-2">
              <p>When watch sync launches, you'll only see what each athlete (and, for athletes under 18, their parent or guardian) chooses to share with you. Nothing is shared by default, including workout summaries.</p>
              <p>GPS location and routes are never collected. Athletes create their own accounts and can stop sharing at any time. Shared data is for adjusting training only, not for team selection, scholarships or medical decisions, and it can't be exported.</p>
            </CardContent>
          </Card>
        ) : (
          <>
            <AgeGate value={age} onResult={setAge} />
            {eligible && !myCollectDone && !skipped.collect && (
              <ConsentStep step={2} kind="collect" audience={role} busy={busy}
                onSubmit={(cats) => consent('collect', cats)} onDecline={() => setSkipped((s) => ({ ...s, collect: true }))} />
            )}
            {minor && myCollectDone && (
              <GuardianConsentCard step={3} athleteEmail={user?.email} athleteName={displayName(user)}
                status={collect?.parties?.guardian === 'granted' ? 'completed' : guardianStatus} onStatusChange={setGuardianStatus} />
            )}
            {eligible && myCollectDone && myCollected && !myShareDone && !skipped.share && (
              <ConsentStep step={minor ? 4 : 3} kind="share" audience={role} busy={busy} allowed={myCollected}
                onSubmit={(cats) => consent('share', cats)} onDecline={() => setSkipped((s) => ({ ...s, share: true }))} />
            )}
            {eligible && (myCollectDone || skipped.collect) && (
              <SharingSettings step={minor ? 5 : 4} collect={collect?.categories} share={share?.categories}
                needs={{ collect: collect?.needs, share: share?.needs }} onWithdrawn={onWithdrawn}
                mine={{ collect: !!myCollected, share: !!myShared }} />
            )}
            <ProviderStatusList gate={gate} />
          </>
        )}
      </div>
    </div>
  );
}
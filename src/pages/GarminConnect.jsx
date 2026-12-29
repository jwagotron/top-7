import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { useAuth } from '@/lib/AuthContext';
import TopBar from '@/components/layout/TopBar';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Upload, CheckCircle2 } from 'lucide-react';
import FitImportDialog from '@/components/workouts/FitImportDialog';
import AgeGate from '@/components/wearables/AgeGate';
import ConsentStep from '@/components/wearables/ConsentStep';
import GuardianConsentCard from '@/components/wearables/GuardianConsentCard';
import SharingSettings from '@/components/wearables/SharingSettings';
import ProviderStatusList from '@/components/wearables/ProviderStatusList';
import PreviewBanner from '@/components/wearables/PreviewBanner';
import { buildLedgerEntry, canConnectWearable, effectiveConsent, NOTICE_VERSION } from '@/lib/wearables/consent';
import { noticeHash } from '@/lib/wearables/consentText';
import {
  getMyWearableStatus,
  recordConsent,
  startGarminOAuth,
  completeGarminOAuth,
  disconnectGarmin,
} from '@/lib/wearables/api';
import {
  isNativeIosAppleHealthAvailable,
  connectAndSyncAppleHealth,
  disconnectNativeAppleHealth,
} from '@/lib/wearables/appleHealthBridge';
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
  const [age, setAge] = useState(null); // {status, age, residencyState, birthDate}
  const [ledger, setLedger] = useState([]);
  const [connections, setConnections] = useState([]);
  const [guardianStatus, setGuardianStatus] = useState('none');
  const [skipped, setSkipped] = useState({});
  const [busy, setBusy] = useState(false);
  const [busyProvider, setBusyProvider] = useState(null);
  const [statusError, setStatusError] = useState('');
  const [statusNotice, setStatusNotice] = useState('');
  const oauthHandledRef = useRef(false);
  const isCoach = user?.user_type === 'coach';
  const appleHealthNativeAvailable = useMemo(() => isNativeIosAppleHealthAvailable(), []);

  const refreshStatus = useCallback(async () => {
    const s = await getMyWearableStatus();
    if (s.previewOnly) return;
    if (s.ageStatus) {
      setAge({ status: s.ageStatus, age: null, residencyState: s.residencyState, birthDate: s.birthDate || null });
    }
    setLedger(s.ledger || []);
    setConnections(s.connections || []);
    if (s.guardianRequest?.status) setGuardianStatus(s.guardianRequest.status);
  }, []);

  useEffect(() => {
    let alive = true;
    refreshStatus().catch((err) => alive && setStatusError(err?.message || 'Could not load your device settings.'));
    return () => { alive = false; };
  }, [refreshStatus]);

  // Handle Garmin OAuth redirect (?code=...&state=... or ?error=...)
  useEffect(() => {
    if (oauthHandledRef.current || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const state = params.get('state');
    const oauthError = params.get('error');
    if (!code && !state && !oauthError) return;

    oauthHandledRef.current = true;
    window.history.replaceState({}, '', window.location.pathname);

    if (oauthError) {
      setStatusError(`Garmin authorization was canceled or returned an error (${oauthError}).`);
      return;
    }
    if (!code || !state) {
      setStatusError('Incomplete Garmin authorization response. Please try connecting again.');
      return;
    }

    setBusyProvider('garmin');
    setStatusError('');
    setStatusNotice('');
    completeGarminOAuth({ code, state })
      .then(async () => {
        await refreshStatus();
        setStatusNotice('Garmin Connect is linked! New workouts and daily metrics will sync automatically after your watch syncs with Garmin Connect.');
      })
      .catch((err) => {
        setStatusError(err?.message || 'Could not complete Garmin Connect authorization.');
      })
      .finally(() => {
        setBusyProvider(null);
      });
  }, [refreshStatus]);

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

  const myShared = useMemo(() => {
    const mine = ledger.filter((e) => e.actor_role === role && e.kind === 'share').sort((a, b) => b.recorded_at.localeCompare(a.recorded_at))[0];
    return mine?.action === 'grant' ? mine.categories : null;
  }, [ledger, role]);

  const gate = useMemo(() => (age
    ? canConnectWearable({ ageStatus: age.status, residencyState: age.residencyState, ledger, email: user?.email, birthDate: age.birthDate })
    : { allowed: false, reason: 'dob_required' }), [age, ledger, user?.email]);

  const consent = async (kind, categories) => {
    setBusy(true);
    setStatusError('');
    try {
      const hash = await noticeHash(kind, role);
      await recordConsent({ kind, categories, sources: SOURCES, noticeVersion: NOTICE_VERSION, noticeHash: hash });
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
    if (kind === 'collect') {
      refreshStatus().catch(() => {});
    }
  };

  const handleConnectGarmin = async () => {
    setBusyProvider('garmin');
    setStatusError('');
    setStatusNotice('');
    try {
      const res = await startGarminOAuth();
      if (!res?.authUrl) throw new Error('Garmin authorization URL was not returned.');
      window.location.assign(res.authUrl);
    } catch (err) {
      setStatusError(err?.message || 'Could not start Garmin Connect authorization.');
      setBusyProvider(null);
    }
  };

  const handleDisconnectGarmin = async () => {
    setBusyProvider('garmin');
    setStatusError('');
    setStatusNotice('');
    try {
      await disconnectGarmin();
      await refreshStatus();
      setStatusNotice('Garmin Connect has been disconnected.');
    } catch (err) {
      setStatusError(err?.message || 'Could not disconnect Garmin Connect.');
    } finally {
      setBusyProvider(null);
    }
  };

  const handleAppleHealthSync = async ({ incremental = false } = {}) => {
    setBusyProvider('apple_health');
    setStatusError('');
    setStatusNotice('');
    try {
      const appleConn = connections.find((c) => c.provider === 'apple_health');
      const sinceIso = incremental ? (appleConn?.sync_cursor || appleConn?.last_sync_at || null) : null;
      const res = await connectAndSyncAppleHealth({ sinceIso, maxWorkouts: 30 });
      await refreshStatus();
      qc.invalidateQueries({ queryKey: ['activities'] });
      qc.invalidateQueries({ queryKey: ['workouts'] });
      const s = res?.stats || {};
      const workoutTotal = (s.workoutsCreated || 0) + (s.workoutsUpdated || 0);
      const metricTotal = (s.metricsCreated || 0) + (s.metricsUpdated || 0);
      setStatusNotice(
        `Apple Watch synced! Imported ${workoutTotal} workout${workoutTotal === 1 ? '' : 's'} and ${metricTotal} daily health summary${metricTotal === 1 ? '' : 'ies'}.`,
      );
    } catch (err) {
      setStatusError(err?.message || 'Could not sync Apple Health data.');
    } finally {
      setBusyProvider(null);
    }
  };

  const handleDisconnectAppleHealth = async () => {
    setBusyProvider('apple_health');
    setStatusError('');
    setStatusNotice('');
    try {
      await disconnectNativeAppleHealth();
      await refreshStatus();
      setStatusNotice('Apple Watch (Apple Health) has been disconnected.');
    } catch (err) {
      setStatusError(err?.message || 'Could not disconnect Apple Health.');
    } finally {
      setBusyProvider(null);
    }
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
            <h2 className="font-semibold text-lg">
              {WEARABLES_BACKEND_ENABLED ? 'Garmin Watch Sync (South Carolina Pilot)' : 'Watch sync is not live yet'}
            </h2>
            <p className="text-sm text-muted-foreground">
              {WEARABLES_BACKEND_ENABLED
                ? 'Automatic Garmin Connect sync is open for our South Carolina pilot. Complete the consent steps below to link your Garmin watch, or export a .fit file and use Import File above. Garmin and Apple Watch (in the Top 7 iPhone app) are live. Fitbit/Pixel Watch and Android Health Connect are planned next.'
                : 'We\'re building automatic sync for Garmin first, then Fitbit and Pixel Watch, Apple Watch and Android Health Connect. It will start as a small South Carolina pilot. Until then, export a .fit file from Garmin Connect and use Import File above.'}
            </p>
          </CardContent>
        </Card>

        {!WEARABLES_BACKEND_ENABLED && (
          <PreviewBanner>Preview: you can try the steps below, but nothing is saved and no emails are sent.</PreviewBanner>
        )}
        {statusNotice && (
          <div className="flex items-start gap-2 rounded-lg border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 dark:border-emerald-800 px-4 py-3 text-sm text-emerald-900 dark:text-emerald-200" role="status">
            <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{statusNotice}</span>
          </div>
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
              <p>You only see what each athlete (and, for athletes under 18, their parent or guardian) chooses to share with you. Nothing is shared by default, including workout summaries.</p>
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
            <ProviderStatusList
              gate={gate}
              connections={connections}
              onConnectGarmin={handleConnectGarmin}
              onDisconnectGarmin={handleDisconnectGarmin}
              appleHealthNativeAvailable={appleHealthNativeAvailable}
              onConnectAppleHealth={() => handleAppleHealthSync({ incremental: false })}
              onSyncAppleHealth={() => handleAppleHealthSync({ incremental: true })}
              onDisconnectAppleHealth={handleDisconnectAppleHealth}
              busyProvider={busyProvider}
            />
          </>
        )}
      </div>
    </div>
  );
}

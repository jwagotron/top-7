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
import GuardianConsentCard from '@/components/wearables/GuardianConsentCard';
import SharingSettings from '@/components/wearables/SharingSettings';
import ProviderStatusList from '@/components/wearables/ProviderStatusList';
import PreviewBanner from '@/components/wearables/PreviewBanner';
import { canConnectWearable } from '@/lib/wearables/consent';
import { DEFAULT_SHARING } from '@/lib/wearables/sharing';
import { getMyWearableStatus } from '@/lib/wearables/api';
import { WEARABLES_BACKEND_ENABLED } from '@/lib/wearables/config';

export default function GarminConnect() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [showImport, setShowImport] = useState(false);
  const [age, setAge] = useState(null); // {status, age, dob}
  const [guardianState, setGuardianState] = useState('none');
  const [sharing, setSharing] = useState({ ...DEFAULT_SHARING });
  const [statusError, setStatusError] = useState('');
  const isCoach = user?.user_type === 'coach';

  useEffect(() => {
    let alive = true;
    getMyWearableStatus()
      .then((s) => {
        if (!alive) return;
        if (s.sharing) setSharing(s.sharing);
        if (s.ageStatus) setAge({ status: s.ageStatus, age: s.age ?? null, dob: null });
        if (s.guardianState) setGuardianState(s.guardianState);
      })
      .catch((err) => alive && setStatusError(err?.message || 'Could not load your device settings.'));
    return () => { alive = false; };
  }, []);

  const gate = useMemo(() => {
    if (!age) return { allowed: false, reason: 'dob_required' };
    const consentRecords = guardianState === 'none' ? [] : [{
      consent_type: 'wearable_data_guardian', status: guardianState, requested_at: new Date().toISOString(),
    }];
    return canConnectWearable({ ageStatus: age.status, consentRecords, email: user?.email });
  }, [age, guardianState, user?.email]);

  const handleImport = (data) => {
    base44.entities.Workout.create({ ...data }).then(() => qc.invalidateQueries({ queryKey: ['workouts'] }));
    setShowImport(false);
  };

  const showGuardian = age?.status === 'minor_needs_guardian';
  const showSharing = age && age.status !== 'blocked_under_13' && age.status !== 'invalid' && age.status !== 'future';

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
              Until then, export a <strong>.fit</strong> file from Garmin Connect and use <em>Import File</em> above.
            </p>
          </CardContent>
        </Card>

        {!WEARABLES_BACKEND_ENABLED && (
          <PreviewBanner>
            Preview: you can try the setup steps below, but nothing is saved and no emails are sent yet.
          </PreviewBanner>
        )}
        {statusError && <p className="text-sm text-destructive" role="alert">{statusError}</p>}

        {isCoach ? (
          <Card>
            <CardHeader><CardTitle className="text-base">For coaches</CardTitle></CardHeader>
            <CardContent className="text-sm text-muted-foreground space-y-2">
              <p>When watch sync launches, you'll see each athlete's workout summaries next to the plan you assigned.</p>
              <p>Athletes choose what to share. Sleep, HRV and readiness are off unless they turn them on, and GPS routes are always off by default. Athletes under 18 need a parent or guardian's approval before any watch connects.</p>
            </CardContent>
          </Card>
        ) : (
          <>
            <AgeGate value={age} onResult={setAge} />
            {showGuardian && (
              <GuardianConsentCard
                athleteEmail={user?.email}
                athleteName={user?.full_name}
                sharing={sharing}
                state={guardianState}
                onStateChange={setGuardianState}
              />
            )}
            {showSharing && <SharingSettings sharing={sharing} onChange={setSharing} />}
            <ProviderStatusList gate={gate} />
          </>
        )}
      </div>
    </div>
  );
}

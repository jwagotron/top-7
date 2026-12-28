import React from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ExternalLink, CheckCircle2 } from 'lucide-react';
import { WEARABLES_BACKEND_ENABLED } from '@/lib/wearables/config';

// Honest status for each source as of Dec 2026. Update as each integration ships.
export const PROVIDERS = [
  {
    key: 'garmin',
    name: 'Garmin',
    status: WEARABLES_BACKEND_ENABLED ? 'SC Pilot' : 'In development',
    detail: WEARABLES_BACKEND_ENABLED
      ? 'Automatic sync from Garmin Connect (runs, workouts, sleep, HRV, readiness). GPS location and routes are never collected.'
      : 'Automatic sync from Garmin Connect is being built. It needs Garmin developer approval first.',
  },
  {
    key: 'google_health',
    name: 'Fitbit and Pixel Watch',
    status: 'Planned',
    detail: 'Coming through the Google Health API after Garmin.',
  },
  {
    key: 'apple_health',
    name: 'Apple Watch (Apple Health)',
    status: 'iOS App (TestFlight)',
    detail: 'Apple Watch syncs directly inside the Top 7 iPhone app (workouts, running dynamics, sleep, HRV, resting HR). GPS location and routes are never collected.',
  },
  {
    key: 'health_connect',
    name: 'Android Health Connect',
    status: 'Planned',
    detail: 'Needs the Top 7 Android app with Health Connect support.',
  },
];

const REASONS = {
  dob_required: 'Finish step 1 first.',
  not_eligible: "Watch sync isn't available for this account.",
  residency_required: 'Choose your state in step 1.',
  outside_pilot_area: 'Watch sync is starting with a South Carolina pilot and is not open in your state yet.',
  synthetic_only: 'Watch sync is in testing with test accounts only. It is not open to athletes yet.',
  needs_teen: 'Choose what may be collected first.',
  needs_guardian: 'Waiting for your parent or guardian.',
  needs_teen_reconsent_notice: 'Our notice changed. Please review and agree again.',
  needs_guardian_reconsent_notice: 'Our notice changed. Your parent or guardian needs to review it again.',
  needs_adult: 'Choose what may be collected first.',
  needs_adult_reconsent_at_18: "You're 18 now. Please review and give your own consent.",
  needs_adult_reconsent_notice: 'Our notice changed. Please review and agree again.',
};

function formatLastSync(iso) {
  if (!iso) return null;
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return null;
  }
}

export default function ProviderStatusList({
  gate,
  connections = [],
  onConnectGarmin,
  onDisconnectGarmin,
  appleHealthNativeAvailable = false,
  onConnectAppleHealth,
  onSyncAppleHealth,
  onDisconnectAppleHealth,
  busyProvider = null,
}) {
  const blockedReason = gate && !gate.allowed ? REASONS[gate.reason] : null;
  const garminConn = connections.find((c) => c.provider === 'garmin');
  const garminConnected = garminConn?.status === 'connected';
  const appleConn = connections.find((c) => c.provider === 'apple_health');
  const appleConnected = appleConn?.status === 'connected';
  const isBase44Wrapper =
    typeof window !== 'undefined' && window.location?.hostname === 'top-7.base44.app';

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Connect a watch</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {isBase44Wrapper && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
            <span>Garmin Connect redirects to top-7.app. Open Device Sync in Chrome to link your Garmin watch.</span>
            <a
              href="https://top-7.app/garmin"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-medium underline shrink-0"
            >
              Open top-7.app/garmin <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        )}
        {blockedReason && <p className="text-sm text-muted-foreground">{blockedReason}</p>}
        <ul className="divide-y divide-border">
          {PROVIDERS.map((p) => {
            if (p.key === 'garmin' && WEARABLES_BACKEND_ENABLED) {
              const isBusy = busyProvider === 'garmin';
              const lastSync = formatLastSync(garminConn?.last_sync_at);
              return (
                <li key={p.key} className="py-3 flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-sm">{p.name}</span>
                      {garminConnected ? (
                        <Badge className="text-[10px] bg-emerald-600 text-white hover:bg-emerald-600 gap-1">
                          <CheckCircle2 className="w-3 h-3" /> Connected
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="text-[10px]">{p.status}</Badge>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground mt-0.5">{p.detail}</p>
                    {garminConnected && lastSync && (
                      <p className="text-[11px] text-muted-foreground mt-1">Last sync: {lastSync}</p>
                    )}
                  </div>
                  {garminConnected ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isBusy}
                      onClick={() => onDisconnectGarmin?.()}
                    >
                      {isBusy ? 'Disconnecting…' : 'Disconnect Garmin'}
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant={gate?.allowed ? 'default' : 'outline'}
                      disabled={!gate?.allowed || isBusy}
                      title={!gate?.allowed ? (blockedReason || 'Complete consent first') : 'Connect your Garmin Connect account'}
                      onClick={() => onConnectGarmin?.()}
                    >
                      {isBusy ? 'Redirecting…' : 'Connect Garmin'}
                    </Button>
                  )}
                </li>
              );
            }
            if (p.key === 'apple_health' && WEARABLES_BACKEND_ENABLED) {
              const isBusy = busyProvider === 'apple_health';
              const lastSync = formatLastSync(appleConn?.last_sync_at);
              return (
                <li key={p.key} className="py-3 flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-sm">{p.name}</span>
                      {appleConnected ? (
                        <Badge className="text-[10px] bg-emerald-600 text-white hover:bg-emerald-600 gap-1">
                          <CheckCircle2 className="w-3 h-3" /> Connected
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="text-[10px]">
                          {appleHealthNativeAvailable ? 'Ready on iPhone' : p.status}
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {appleHealthNativeAvailable
                        ? 'Sync Apple Watch workouts, running dynamics, sleep, HRV, and resting HR from Apple Health. GPS location and routes are never collected.'
                        : p.detail}
                    </p>
                    {appleConnected && lastSync && (
                      <p className="text-[11px] text-muted-foreground mt-1">Last sync: {lastSync}</p>
                    )}
                  </div>
                  {appleHealthNativeAvailable ? (
                    appleConnected ? (
                      <div className="flex items-center gap-2 shrink-0">
                        <Button
                          size="sm"
                          variant="default"
                          disabled={!gate?.allowed || isBusy}
                          onClick={() => onSyncAppleHealth?.()}
                        >
                          {isBusy ? 'Syncing…' : 'Sync Now'}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={isBusy}
                          onClick={() => onDisconnectAppleHealth?.()}
                        >
                          Disconnect
                        </Button>
                      </div>
                    ) : (
                      <Button
                        size="sm"
                        variant={gate?.allowed ? 'default' : 'outline'}
                        disabled={!gate?.allowed || isBusy}
                        title={!gate?.allowed ? (blockedReason || 'Complete consent first') : 'Connect Apple Health on this iPhone'}
                        onClick={() => onConnectAppleHealth?.()}
                      >
                        {isBusy ? 'Connecting…' : 'Connect Apple Watch'}
                      </Button>
                    )
                  ) : (
                    <Button size="sm" variant="outline" disabled title="Open Top 7 on iPhone (TestFlight) to sync Apple Watch">
                      iOS App Only
                    </Button>
                  )}
                </li>
              );
            }
            return (
              <li key={p.key} className="py-3 flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-sm">{p.name}</span>
                    <Badge variant="outline" className="text-[10px]">{p.status}</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5">{p.detail}</p>
                </div>
                <Button size="sm" variant="outline" disabled title="Not available yet">Connect</Button>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}

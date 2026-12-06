import React from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

// Honest status for each source as of Dec 2026. Update as each integration ships.
export const PROVIDERS = [
  {
    key: 'garmin',
    name: 'Garmin',
    status: 'In development',
    detail: 'Automatic sync from Garmin Connect is being built. It needs Garmin developer approval first.',
  },
  {
    key: 'google_health',
    name: 'Fitbit and Pixel Watch',
    status: 'Planned',
    detail: 'Coming through Google Health after Garmin.',
  },
  {
    key: 'apple_health',
    name: 'Apple Watch (Apple Health)',
    status: 'Planned',
    detail: 'Needs the Top 7 iPhone app, which is not in the App Store yet.',
  },
  {
    key: 'health_connect',
    name: 'Android Health Connect',
    status: 'Planned',
    detail: 'Needs the Top 7 Android app with Health Connect support.',
  },
];

const REASONS = {
  dob_required: 'Confirm your age above first.',
  under_13: 'Watch sync is for athletes 13 and older.',
  legal_hold: 'Watch sync for athletes under 18 is not open yet.',
  guardian_none: 'Waiting for parent or guardian approval.',
  guardian_pending: 'Waiting for parent or guardian approval.',
  guardian_revoked: 'Parent or guardian permission was withdrawn.',
  guardian_expired: 'The approval link expired. Send a new request.',
  guardian_declined: 'Your parent or guardian declined. You can send a new request.',
};

/** Step 4: sources. Connect buttons stay disabled until each integration ships. */
export default function ProviderStatusList({ gate }) {
  const blockedReason = gate && !gate.allowed ? REASONS[gate.reason] : null;
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">4. Connect a watch</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {blockedReason && <p className="text-sm text-muted-foreground">{blockedReason}</p>}
        <ul className="divide-y divide-border">
          {PROVIDERS.map((p) => (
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
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

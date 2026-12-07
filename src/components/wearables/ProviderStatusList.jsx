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
    detail: 'Coming through the Google Health API after Garmin.',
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

/** Sources. Connect buttons stay disabled until each integration ships. */
export default function ProviderStatusList({ gate }) {
  const blockedReason = gate && !gate.allowed ? REASONS[gate.reason] : null;
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Connect a watch</CardTitle></CardHeader>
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

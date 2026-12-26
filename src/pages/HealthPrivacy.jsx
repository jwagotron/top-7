import React from 'react';
import LegalPageLayout from '@/components/legal/LegalPageLayout';
import { OPERATOR_NAME, OPERATOR_ADDRESS, OPERATOR_CONTACT_EMAIL, DELETION_SLA_DAYS, BACKUP_PURGE_MONTHS } from '@/lib/wearables/config';
import { GOOGLE_LIMITED_USE } from '@/lib/wearables/consentText';

export default function HealthPrivacy() {
  return (
    <LegalPageLayout title="Consumer Health Data Privacy Policy" lastUpdated="Effective upon publication — December 2026">
      <p>
        This Consumer Health Data Privacy Policy supplements the{' '}
        <a href="/privacy">Top 7 Privacy Policy</a> and applies to wearable, fitness, and wellness
        data ("Consumer Health Data") collected by <strong>{OPERATOR_NAME}</strong> ("Top 7", "we",
        "us", or "our") through the Top 7 web and mobile applications. It is designed to meet the
        requirements of applicable consumer health data laws, including the Washington My Health My
        Data Act (RCW 19.373) and Nevada SB 370 (NRS 603A.400–.550).
      </p>

      <h2>1. Categories of Consumer Health Data We Collect (Opt-In Only)</h2>
      <p>
        Top 7 collects Consumer Health Data <strong>only</strong> when you affirmatively opt in on
        our separate collection consent screen (and, for athletes ages 13–17, only after both the
        athlete and a verified parent or legal guardian consent). You may choose any combination of:
      </p>
      <ul>
        <li><strong>Workout summaries:</strong> distance, duration, pace, sport type, and splits.</li>
        <li><strong>Heart rate:</strong> average, maximum, and resting heart rate and heart-rate zones.</li>
        <li><strong>Sleep:</strong> sleep duration and sleep stage totals.</li>
        <li><strong>HRV (Heart Rate Variability):</strong> overnight or daily HRV values.</li>
        <li><strong>Readiness / recovery:</strong> daily readiness, recovery, or Body Battery scores.</li>
      </ul>
      <p>
        <strong>What we NEVER collect:</strong> GPS location, routes, maps, start/end coordinates,
        biometric templates (such as fingerprints, faceprints, or voiceprints), or medical records.
        Top 7 is for training and wellness only and is not a medical device or medical advice.
      </p>

      <h2>2. Sources of Consumer Health Data</h2>
      <p>We receive Consumer Health Data only from the sources you explicitly connect or upload:</p>
      <ul>
        <li><strong>Garmin Connect</strong> (Garmin Ltd.) — activity and wellness summaries only (no GPS).</li>
        <li><strong>Google Health / Fitbit</strong> (Google LLC) — read-only health and fitness scopes you authorize.</li>
        <li><strong>Apple Health</strong> (Apple Inc.) — on-device HealthKit reads you authorize (never synced to iCloud by Top 7).</li>
        <li><strong>Android Health Connect</strong> (Google LLC) — on-device Health Connect reads you authorize.</li>
        <li><strong>Manual entries and workout files</strong> that you choose to log or upload.</li>
      </ul>

      <h2>3. Why We Collect and Use Consumer Health Data</h2>
      <p>
        We use Consumer Health Data solely to log your workouts automatically, compare them against
        assigned training plans, and display your own training trends. We do <strong>not</strong> sell
        Consumer Health Data, we do <strong>not</strong> use it for targeted advertising or
        profiling, and we do <strong>not</strong> share it with data brokers or recruiters. Any new
        purpose requires a new, separate opt-in consent.
       Top 7 does <strong>not</strong> send Garmin Connect data or other wearable data to third-party AI services for processing, and <strong>Garmin data (and all Consumer Health Data) will never be used to train, fine-tune, or improve AI or machine-learning models.</strong>
      </p>

      <h2>4. Recipients and Coach Sharing (Separate Consent Required)</h2>
      <p>
        <strong>Nothing is shared with coaches by default.</strong> Allowing Top 7 to collect watch
        data does not share anything with your coach. Sharing requires a second, separate opt-in
        consent (and for minors ages 13–17, both the athlete and the verified parent or guardian
        must agree; the more protective choice always wins).
      </p>
      <p>
        Garmin Connect (Garmin Ltd.), Google Health / Fitbit and Android Health Connect (Google LLC),
        and Apple Health (Apple Inc.) are <strong>sources</strong> we read from (see Section 2), not
        recipients: Top 7 does not send your health data back to them. If a future feature ever sent
        workouts to your Garmin device, Garmin would become a recipient only after a separate,
        express consent.
      </p>
      <ul>
        <li><strong>Your team’s coach(es):</strong> only the specific categories you explicitly choose to share, viewable in-app for training adjustments only. Bulk export of minors’ health metrics is disabled.</li>
        <li><strong>Contracted infrastructure processors:</strong> Base44 (app hosting and database) and a transactional email provider, bound by written processor obligations prohibiting use of your data for their own purposes.</li>
      </ul>

      <h2>5. Google Health API Limited Use Statement</h2>
      <p>{GOOGLE_LIMITED_USE}</p>
      <p>
        Top 7’s use and transfer to any other app of information received from Google APIs will
        adhere to the Google API Services User Data Policy and Google Health API Developer and User
        Data Policy, including the Limited Use requirements. We never use Google Health data for
        advertising, creditworthiness, or unrelated product development, and human access is
        prohibited except with your explicit consent, for security/legal compliance, or when
        anonymized/aggregated as permitted by policy.
      </p>

      <h2>6. Minors (Ages 13–17) &amp; One-Tap Guardian Withdrawal</h2>
      <p>
        Top 7 does not allow users under 13. Athletes ages 13–17 must create their own accounts and
        require dual consent (both the teen and a parent or legal guardian verified via email link
        and team roster code) before any wearable data is collected or shared. Either the athlete or
        the parent/guardian may withdraw consent in one tap at any time—no support ticket required.
        When an athlete turns 18, prior minor/guardian consents expire and the athlete must
        re-consent directly.
      </p>

      <h2>7. Your Rights: Withdraw, Access, Delete, and Appeal</h2>
      <ul>
        <li><strong>Right to withdraw consent:</strong> Withdraw in one tap from Device Sync or the guardian withdrawal link. Withdrawing immediately stops coach sharing and marks connected watch services (Garmin Connect, Google Health, Apple Health, Android Health Connect) for immediate disconnection, deregistration and token revocation.</li>
        <li><strong>Right to confirm and access:</strong> Request confirmation of what Consumer Health Data we hold and obtain a copy.</li>
        <li><strong>Right to delete:</strong> Permanent deletion of previously synced health data is optional and separate from withdrawal: choose it with a checkbox when you withdraw, or send a separate deletion request in-app or by email. We complete deletion within <strong>{DELETION_SLA_DAYS} days</strong> (and purge backups within <strong>{BACKUP_PURGE_MONTHS} months</strong>), and notify our processors as required by law.</li>
        <li><strong>Right to appeal:</strong> If we deny a privacy request, you may appeal by emailing{' '}
          <a href={`mailto:${OPERATOR_CONTACT_EMAIL}`}>{OPERATOR_CONTACT_EMAIL}</a> with "Privacy Appeal"
          in the subject line. We will respond in writing within 45 days. If your appeal is denied,
          you may contact your state Attorney General (e.g., Washington Attorney General at
          atg.wa.gov/file-complaint or South Carolina Department of Consumer Affairs).</li>
      </ul>

      <h2>8. Contact Us</h2>
      <p>
        <strong>{OPERATOR_NAME}</strong><br />
        {OPERATOR_ADDRESS}<br />
        Email: <a href={`mailto:${OPERATOR_CONTACT_EMAIL}`}>{OPERATOR_CONTACT_EMAIL}</a>
      </p>
    </LegalPageLayout>
  );
}
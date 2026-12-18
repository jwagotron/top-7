import React from 'react';
import LegalPageLayout from '@/components/legal/LegalPageLayout';
import { OPERATOR_NAME, OPERATOR_ADDRESS, OPERATOR_CONTACT_EMAIL, DELETION_SLA_DAYS, BACKUP_PURGE_MONTHS } from '@/lib/wearables/config';
import { GOOGLE_LIMITED_USE } from '@/lib/wearables/consentText';

export default function Privacy() {
  return (
    <LegalPageLayout title="Privacy Policy" lastUpdated="December 18, 2026">
      <p>
        This Privacy Policy describes how <strong>{OPERATOR_NAME}</strong> ("Top 7", "we", "us",
        or "our") collects, uses, and shares information about you when you use our mobile and web
        application ("App"). For detailed disclosures about wearable and fitness data, please also
        read our separate{' '}
        <a href="/health-privacy"><strong>Consumer Health Data Privacy Policy</strong></a>.
      </p>

      <h2>Information We Collect</h2>
      <ul>
        <li><strong>Account information:</strong> name, display name, email address, role (athlete or coach), and (when using watch sync) date of birth and state of residence to verify age eligibility.</li>
        <li><strong>Training data:</strong> workouts, distances, pace, duration, check-ins, race goals, and comments you log in the App.</li>
        <li><strong>Coach-athlete data:</strong> training plans, planned workouts, feedback, and messages exchanged between coaches and athletes after an athlete accepts a team or coach link.</li>
        <li><strong>Optional wearable data (opt-in only):</strong> workout summaries, heart rate, sleep, HRV, and readiness metrics synced from connected services (Garmin Connect, Google Health / Fitbit, Apple Health, Android Health Connect) only when you explicitly consent. <strong>GPS location and routes are never collected.</strong></li>
      </ul>

      <h2>How We Use Your Information</h2>
      <ul>
        <li>Provide, maintain, and improve the Top 7 training platform.</li>
        <li>Deliver coach-assigned workouts and training plans to linked athletes.</li>
        <li>Display your own training progress, and share only the specific wearable categories you explicitly opt in to share with your coach (nothing is shared by default).</li>
        <li>Maintain append-only consent records, respond to support and deletion requests, and protect account security.</li>
      </ul>
      <p>
        We do <strong>not</strong> sell your personal or health data, and we never use your data
        for third-party advertising or cross-app tracking.
      </p>

      <h2>Data Recipients &amp; Third-Party Services</h2>
      <p>
        Depending on the features you choose to use, data may be exchanged with:
      </p>
      <ul>
        <li><strong>Connected wearable platforms:</strong> Garmin Connect (Garmin Ltd.), Google Health / Android Health Connect (Google LLC), and Apple Health (Apple Inc.) solely to retrieve authorized summaries or sync training workouts you choose to connect.</li>
        <li><strong>Your team’s coach(es):</strong> training logs and only the wearable categories you separately consent to share.</li>
        <li><strong>Infrastructure processors:</strong> Base44 (application hosting and database) and transactional email providers, operating under contractual confidentiality and data-processing obligations.</li>
      </ul>

      <h2>Google Sign-In &amp; Google Health API Limited Use</h2>
      <p>
        Google Sign-In is used only to create or access your Top 7 account and does not grant Top 7
        access to Gmail, Drive, Calendar, Contacts, or other Google account content.
      </p>
      <p>{GOOGLE_LIMITED_USE}</p>

      <h2>Children and Minors (Ages 13–17)</h2>
      <p>
        Top 7 is not directed to children under 13, and users under 13 are blocked from creating
        wearable-enabled accounts. Athletes ages 13–17 must create their own accounts (coaches
        cannot create accounts for minors). Wearable data collection and coach sharing for minors
        require separate opt-in consent from both the teen and a verified parent or legal guardian,
        with one-tap withdrawal available at any time.
      </p>

      <h2>Retention &amp; Account Deletion</h2>
      <p>
        We retain your account and training data while your account is active. You may delete your
        account at any time from Account Settings or via our{' '}
        <a href="/delete-account">Account Deletion page</a>. Wearable data deletion requests are
        completed within <strong>{DELETION_SLA_DAYS} days</strong> (and purged from backups within{' '}
        <strong>{BACKUP_PURGE_MONTHS} months</strong>). Append-only consent ledger records (with
        IP/device metadata cleared on account deletion) may be retained for up to 3 years solely to
        demonstrate legal compliance.
      </p>

      <h2>Security</h2>
      <p>
        We use encryption in transit and at rest, role-based access controls, and OAuth token
        protection. In the event of a qualifying security incident involving health data, we follow
        applicable breach notification laws (including the FTC Health Breach Notification Rule) and
        platform partner notice requirements.
      </p>

      <h2>Contact Us</h2>
      <p>
        <strong>{OPERATOR_NAME}</strong><br />
        {OPERATOR_ADDRESS}<br />
        Email: <a href={`mailto:${OPERATOR_CONTACT_EMAIL}`}>{OPERATOR_CONTACT_EMAIL}</a>
      </p>
    </LegalPageLayout>
  );
}

import React from 'react';
import LegalPageLayout from '@/components/legal/LegalPageLayout';
import { OPERATOR_NAME, OPERATOR_ADDRESS, OPERATOR_CONTACT_EMAIL, TERMS_VERSION } from '@/lib/wearables/config';

export default function Terms() {
  return (
    <LegalPageLayout title="Terms of Use" lastUpdated="Effective upon publication — December 2026">
      <p>
        <em>Version {TERMS_VERSION}</em>
      </p>
      <p>
        These Terms of Use ("Terms") govern your access to and use of the Top 7 web and mobile
        applications ("App"), operated by <strong>{OPERATOR_NAME}</strong> ("Top 7", "we", "us", or
        "our"). By creating an account or using the App, you agree to these Terms.
      </p>

      <h2>1. Eligibility &amp; Minors (Ages 13–17)</h2>
      <p>
        You must be at least 13 years old to use Top 7. Users under 13 are not permitted. If you
        are between 13 and 17 years old, your parent or legal guardian must review and accept these
        Terms on your behalf (and must provide separate, verifiable opt-in consent before any
        wearable health data is collected or shared). Coaches may not create accounts on behalf of
        minor athletes.
      </p>

      <h2>2. Training &amp; Wellness Only — Not Medical Advice</h2>
      <p>
        Top 7 is designed exclusively for athletic training organization and general wellness
        tracking. Top 7 is <strong>not</strong> a medical device, does not provide medical advice,
        diagnosis, or treatment, and should never be used as a substitute for qualified medical
        care. Always consult a physician before beginning or changing an exercise program.
      </p>

      <h2>3. Accounts, Team Links &amp; Acceptable Use</h2>
      <ul>
        <li>You are responsible for keeping your login credentials secure and providing accurate account information.</li>
        <li>Coach-athlete relationships require explicit athlete acceptance; coaches may not silently link athletes without the athlete’s approval.</li>
        <li>Coaches agree to use shared athlete data solely to adjust training plans, not to export, screenshot, or repost minors’ health metrics, and not to use wearable metrics for team selection, scholarships, or medical decisions.</li>
        <li>You agree not to attempt unauthorized access, scrape data, interfere with service operation, or violate any applicable law.</li>
      </ul>

      <h2>3a. Messages, Comments &amp; Community Safety</h2>
      <p>
        Top 7 has no tolerance for objectionable content or abusive users. Messages, workout comments,
        and notes must not contain harassment, bullying, hate speech, threats, sexual content, or spam.
        Messages and comments are checked for objectionable language before they are posted.
      </p>
      <ul>
        <li><strong>Report:</strong> tap <strong>Report</strong> on any message or comment from another user to flag it. You can also choose <strong>Report &amp; block</strong>.</li>
        <li><strong>Block:</strong> tap <strong>Block user</strong> to hide that user&rsquo;s messages and comments from you. You can unblock them from the Messages page.</li>
        <li><strong>Our commitment:</strong> we review every report within 24 hours and remove offending content and eject users who post it.</li>
        <li>You can also report content or a user by emailing <a href={`mailto:${OPERATOR_CONTACT_EMAIL}`}>{OPERATOR_CONTACT_EMAIL}</a>.</li>
      </ul>

      <h2>4. Third-Party Wearable Services &amp; Garmin Connect Flow-Down Terms</h2>
      <p>
        Connecting a wearable service (such as Garmin Connect, Google Health / Fitbit, Apple Health,
        or Android Health Connect) is completely optional and subject to separate, revocable opt-in
        consents described in our{' '}
        <a href="/health-privacy">Consumer Health Data Privacy Policy</a>.
      </p>
      <p>
        <strong>Garmin Connect Notice:</strong> Garmin Ltd. and its affiliates ("Garmin") are not
        the operator of Top 7, are not responsible for Top 7’s content, availability, or privacy
        practices, and make no warranties regarding Top 7. Your use of Garmin Connect remains
        subject to Garmin’s own terms of use and privacy policy. You may disconnect Garmin Connect
        and revoke Top 7’s access at any time from Device Sync or your Garmin Connect account
        settings.
      </p>

      <h2>5. Intellectual Property</h2>
      <p>
        The App, its software, branding, and original content are owned by {OPERATOR_NAME} and
        protected by applicable intellectual property laws. You retain ownership of the training
        data you submit and grant us a limited license to process it solely to operate the App.
      </p>

      <h2>6. Disclaimers &amp; Limitation of Liability</h2>
      <p>
        THE APP IS PROVIDED "AS IS" AND "AS AVAILABLE" WITHOUT WARRANTIES OF ANY KIND, EXPRESS OR
        IMPLIED. TO THE MAXIMUM EXTENT PERMITTED BY LAW, {OPERATOR_NAME.toUpperCase()} SHALL NOT BE
        LIABLE FOR ANY INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, OR PUNITIVE DAMAGES ARISING
        FROM YOUR USE OF THE APP.
      </p>

      <h2>7. Governing Law &amp; Changes</h2>
      <p>
        These Terms are governed by the laws of the State of South Carolina, without regard to
        conflict-of-law principles. We may update these Terms from time to time; material changes
        will be posted with an updated version date, and material changes to wearable consent
        disclosures will require fresh opt-in consent.
      </p>

      <h2>8. Contact</h2>
      <p>
        <strong>{OPERATOR_NAME}</strong><br />
        {OPERATOR_ADDRESS}<br />
        Email: <a href={`mailto:${OPERATOR_CONTACT_EMAIL}`}>{OPERATOR_CONTACT_EMAIL}</a>
      </p>
    </LegalPageLayout>
  );
}
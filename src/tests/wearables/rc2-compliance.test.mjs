import test from 'node:test';
import assert from 'node:assert/strict';

import {
  WEARABLES_BACKEND_ENABLED,
  SYNTHETIC_DATA_ONLY,
  OPERATOR_NAME,
  OPERATOR_ADDRESS,
  OPERATOR_CONTACT_EMAIL,
  TERMS_VERSION,
  DELETION_SLA_DAYS,
  BACKUP_PURGE_MONTHS,
} from '../../lib/wearables/config.js';
import {
  NOTICE_VERSION,
  validateGuardianVerification,
  normalizeRosterCode,
  buildGuardianWithdrawalPlan,
  effectiveConsent,
  buildLedgerEntry,
  canConnectWearable,
} from '../../lib/wearables/consent.js';
import {
  collectNotice,
  shareNotice,
  noticeHash,
  GOOGLE_LIMITED_USE,
  DATA_RECIPIENTS,
  GUARDIAN_TERMS_SUMMARY,
} from '../../lib/wearables/consentText.js';
import {
  DEFAULT_SHARING,
  SHARING_PRESETS,
  presetToCategories,
  filterActivityForCoach,
  filterDailyMetricForCoach,
  normalizeCategories,
} from '../../lib/wearables/sharing.js';
import { buildGuardianEmail } from '../../lib/wearables/guardianEmail.js';
import {
  pendingInvitesForAthlete,
  validateCoachInviteResponse,
  buildCoachInviteTransition,
} from '../../lib/coachLinks.js';

const ATHLETE = 'teen+t7test@stratagemims.com';
const GUARDIAN = 'parent+t7test@example.com';
const COACH = 'coach+t7test@stratagemims.com';

test('feature flags stay safe (backend off, synthetic only) and operator details populated', () => {
  assert.equal(WEARABLES_BACKEND_ENABLED, false);
  assert.equal(SYNTHETIC_DATA_ONLY, true);
  assert.equal(OPERATOR_NAME, 'Stratagem Holdings, LLC');
  assert.equal(OPERATOR_ADDRESS, '318 Lawtonwood Ln, Roebuck, SC 29376');
  assert.equal(OPERATOR_CONTACT_EMAIL, 'dan@stratagemims.com');
  assert.equal(DELETION_SLA_DAYS, 45);
  assert.equal(BACKUP_PURGE_MONTHS, 6);
  assert.equal(NOTICE_VERSION, '2026-12-18.v5');
});

test('consent notices describe Garmin, Apple Health, and Google Health Connect as sources (not recipients) and include Google Limited Use', () => {
  const cTeen = collectNotice('teen');
  const cGuardian = collectNotice('guardian');
  const sGuardian = shareNotice('guardian', ['Coach Dan']);

  for (const n of [cTeen, cGuardian]) {
    // Watch platforms are sources, listed as sources and named in the recipients line only to say they are NOT recipients.
    assert.match(n.sources, /Garmin Connect/i);
    assert.match(n.sources, /Apple Health/i);
    assert.match(n.sources, /Health Connect/i);
    assert.match(n.recipients, /sources we read from, not recipients/i);
    assert.match(n.recipients, /contracted infrastructure processors/i);
    assert.doesNotMatch(n.recipients, /Data recipients involved in watch sync are/i);
    assert.match(n.whoIsAsking, /Stratagem Holdings, LLC/);
    assert.match(n.whoIsAsking, /318 Lawtonwood Ln/);
    assert.ok(n.footer.includes(GOOGLE_LIMITED_USE));
    assert.ok(n.notCollected.some((line) => /GPS/i.test(line)));
  }

  assert.match(sGuardian.recipients, /Coach Dan/);
  assert.match(sGuardian.categoriesIntro, /Nothing is shared by default/i);
  assert.deepEqual(DATA_RECIPIENTS.map((r) => r.key).sort(), ['coach', 'processors']);
  assert.match(sGuardian.recipients, /not recipients/i);
  assert.match(GUARDIAN_TERMS_SUMMARY, /Garmin Connect/i);
});

test('guardian verification requires relationship, authority attestation, roster code, separate Terms acceptance, and signature', () => {
  assert.equal(normalizeRosterCode('  test-t7a1 '), 'TESTT7A1');

  let res = validateGuardianVerification({
    rosterCode: 'TESTT7A1',
    relationship: 'parent',
    authorityConfirmed: false,
    typedName: 'Jane Runner',
    termsAccepted: true,
  });
  assert.equal(res.ok, false);

  res = validateGuardianVerification({
    rosterCode: 'TESTT7A1',
    relationship: 'parent',
    authorityConfirmed: true,
    typedName: 'Jane Runner',
    termsAccepted: false,
  });
  assert.equal(res.ok, false);
  assert.match(res.error, /Terms of Use/i);

  res = validateGuardianVerification({
    rosterCode: 'WRONG999',
    expectedRosterCode: 'TESTT7A1',
    relationship: 'legal_guardian',
    authorityConfirmed: true,
    typedName: 'Jane Runner',
    termsAccepted: true,
  });
  assert.equal(res.ok, false);
  assert.match(res.error, /roster code/i);

  res = validateGuardianVerification({
    rosterCode: 'testt7a1',
    expectedRosterCode: 'TESTT7A1',
    relationship: 'parent',
    authorityConfirmed: true,
    typedName: 'Jane Runner',
    termsAccepted: true,
    termsVersion: TERMS_VERSION,
  });
  assert.equal(res.ok, true);
  assert.equal(res.verification.method, 'email_token_plus_roster_code');
  assert.equal(res.verification.roster_code_verified, true);
  assert.equal(res.verification.roster_code_last4, 'T7A1');
  assert.equal(res.verification.terms_accepted, true);
  assert.equal(res.verification.terms_version, TERMS_VERSION);
});

test('one-tap guardian withdrawal cuts coach sharing immediately, marks tokens for revocation, and queues 45-day deletion', async () => {
  const hash = await noticeHash('collect', 'guardian');
  const now = new Date('2026-12-18T17:00:00.000Z');

  const sharePlan = buildGuardianWithdrawalPlan({
    kind: 'share',
    deleteData: false,
    athleteEmail: ATHLETE,
    guardianEmail: GUARDIAN,
    noticeHash: hash,
    now,
  });
  assert.equal(sharePlan.cutCoachSharingImmediately, true);
  assert.equal(sharePlan.revokeWearableTokens, false);
  assert.equal(sharePlan.ledgerEntries.length, 1);
  assert.equal(sharePlan.ledgerEntries[0].kind, 'share');
  assert.equal(sharePlan.ledgerEntries[0].action, 'revoke');
  assert.equal(sharePlan.deletionRequest, null);

  const fullPlan = buildGuardianWithdrawalPlan({
    kind: 'collect',
    deleteData: true,
    athleteEmail: ATHLETE,
    guardianEmail: GUARDIAN,
    noticeHash: hash,
    now,
  });
  assert.equal(fullPlan.cutCoachSharingImmediately, true);
  assert.equal(fullPlan.revokeWearableTokens, true);
  assert.deepEqual(fullPlan.providersToRevoke, ['garmin', 'google_health', 'apple_health', 'health_connect']);
  assert.equal(fullPlan.ledgerEntries.length, 2);
  assert.ok(fullPlan.deletionRequest);
  assert.equal(fullPlan.deletionRequest.requested_by_role, 'guardian');
  assert.equal(fullPlan.deletionRequest.backup_purge_months, 6);
  const diffDays = (new Date(fullPlan.deletionRequest.due_by) - now) / (24 * 3600 * 1000);
  assert.equal(diffDays, 45);

  const grantHash = await noticeHash('collect', 'teen');
  const grantShareHash = await noticeHash('share', 'teen');
  const ledger = [
    buildLedgerEntry({ athleteEmail: ATHLETE, actorRole: 'teen', kind: 'collect', action: 'grant', categories: { workouts: true, heart_rate: true }, noticeHash: grantHash, now: new Date('2026-12-18T16:00:00.000Z') }),
    buildLedgerEntry({ athleteEmail: ATHLETE, actorRole: 'guardian', actorEmail: GUARDIAN, kind: 'collect', action: 'grant', categories: { workouts: true, heart_rate: true }, noticeHash: hash, guardianVerification: { method: 'email_token_plus_roster_code' }, now: new Date('2026-12-18T16:05:00.000Z') }),
    buildLedgerEntry({ athleteEmail: ATHLETE, actorRole: 'teen', kind: 'share', action: 'grant', categories: { workouts: true }, noticeHash: grantShareHash, now: new Date('2026-12-18T16:06:00.000Z') }),
    buildLedgerEntry({ athleteEmail: ATHLETE, actorRole: 'guardian', actorEmail: GUARDIAN, kind: 'share', action: 'grant', categories: { workouts: true }, noticeHash: grantShareHash, guardianVerification: { method: 'email_token_plus_roster_code' }, now: new Date('2026-12-18T16:07:00.000Z') }),
    ...fullPlan.ledgerEntries,
  ];
  const effCollect = effectiveConsent(ledger, { kind: 'collect', ageStatus: 'minor_needs_guardian', birthDate: '2010-05-01', now });
  const effShare = effectiveConsent(ledger, { kind: 'share', ageStatus: 'minor_needs_guardian', birthDate: '2010-05-01', now });
  assert.deepEqual(effCollect.categories, normalizeCategories({}));
  assert.deepEqual(effShare.categories, normalizeCategories({}));
  const gate = canConnectWearable({ ageStatus: 'minor_needs_guardian', residencyState: 'SC', ledger, email: ATHLETE, birthDate: '2010-05-01', now });
  assert.equal(gate.allowed, false);
});

test('sharing presets default to nothing shared and never expose GPS', () => {
  assert.deepEqual(DEFAULT_SHARING, normalizeCategories({}));
  assert.ok(Object.values(DEFAULT_SHARING).every((v) => v === false));
  assert.ok(SHARING_PRESETS.length >= 3);
  const nonePreset = SHARING_PRESETS.find((p) => p.key === 'none' || p.key === 'nothing');
  if (nonePreset) {
    assert.ok(Object.values(presetToCategories(nonePreset.key)).every((v) => v === false));
  }
  for (const p of SHARING_PRESETS) {
    const cats = presetToCategories(p.key);
    assert.equal(cats.gps, undefined);
    assert.equal(cats.location, undefined);
  }

  const act = {
    id: 'a1',
    user_email: ATHLETE,
    distance_m: 5000,
    avg_hr: 162,
    route_polyline: 'secret_gps_poly',
    start_lat: 34.9,
    start_lng: -81.9,
  };
  assert.equal(filterActivityForCoach(act, DEFAULT_SHARING), null);
  const shared = filterActivityForCoach(act, { workouts: true, heart_rate: true });
  assert.equal(shared.distance_m, 5000);
  assert.equal(shared.avg_hr, 162);
  assert.equal(shared.route_polyline, undefined);
  assert.equal(shared.start_lat, undefined);
  assert.equal(shared.start_lng, undefined);

  const daily = { id: 'd1', user_email: ATHLETE, date: '2026-12-18', sleep_seconds: 29000, hrv_ms: 68 };
  assert.equal(filterDailyMetricForCoach(daily, DEFAULT_SHARING), null);
});

test('guardian email opens with name+comma (never Hi), includes roster hint and one-tap withdrawal URL', () => {
  const mail = buildGuardianEmail({
    guardianName: 'Jane Runner',
    athleteName: 'Sam',
    confirmUrl: 'https://top-7.app/guardian-consent?token=abc123',
    rosterCodeHint: 'TESTT7A1',
  });
  assert.ok(mail.body.startsWith('Jane Runner,'));
  assert.ok(!/^Hi\b/i.test(mail.body));
  assert.match(mail.body, /mode=withdraw/);
  assert.match(mail.body, /T7A1/);
  assert.match(mail.body, /health-privacy/);
  assert.match(mail.body, /318 Lawtonwood Ln/);
});

test('coach-athlete invite acceptance requires the invited athlete and blocks unauthorized actors', () => {
  const inv = {
    id: 'inv-1',
    coach_email: COACH,
    athlete_email: ATHLETE,
    athlete_name: 'Sam Runner',
    status: 'pending',
  };

  const pending = pendingInvitesForAthlete(
    [
      inv,
      { ...inv, id: 'inv-2', status: 'accepted' },
      { ...inv, id: 'inv-3', athlete_email: 'other@example.com' },
    ],
    ATHLETE
  );
  assert.equal(pending.length, 1);
  assert.equal(pending[0].id, 'inv-1');

  const coachAttempt = validateCoachInviteResponse({ invitation: inv, actorEmail: COACH, decision: 'accept' });
  assert.equal(coachAttempt.ok, false);
  assert.equal(coachAttempt.status, 403);

  const otherAttempt = validateCoachInviteResponse({ invitation: inv, actorEmail: 'other@example.com', decision: 'accept' });
  assert.equal(otherAttempt.ok, false);
  assert.equal(otherAttempt.status, 403);

  const okAccept = validateCoachInviteResponse({ invitation: inv, actorEmail: ATHLETE, decision: 'accept' });
  assert.equal(okAccept.ok, true);
  const trAccept = buildCoachInviteTransition({
    invitation: inv,
    athleteDisplayName: 'Sam R.',
    decision: 'accept',
    existingRelationships: [],
    now: new Date('2026-12-18T17:00:00.000Z'),
  });
  assert.equal(trAccept.invitationPatch.status, 'accepted');
  assert.equal(trAccept.relationshipToCreate.coach_email, COACH);
  assert.equal(trAccept.relationshipToCreate.athlete_email, ATHLETE);
  assert.equal(trAccept.relationshipToCreate.athlete_name, 'Sam R.');
  assert.equal(trAccept.relationshipToCreate.status, 'active');

  const trDup = buildCoachInviteTransition({
    invitation: inv,
    athleteDisplayName: 'Sam R.',
    decision: 'accept',
    existingRelationships: [trAccept.relationshipToCreate],
  });
  assert.equal(trDup.alreadyLinked, true);
  assert.equal(trDup.relationshipToCreate, null);

  const trDecline = buildCoachInviteTransition({ invitation: inv, decision: 'decline' });
  assert.equal(trDecline.invitationPatch.status, 'canceled');
  assert.equal(trDecline.relationshipToCreate, null);
});
// ---------- Counsel RC2 review fixes (Dec 18, 2026) ----------
import { readFileSync } from 'node:fs';
import { DATA_SOURCES, WITHDRAWAL_STATEMENT, DELETION_STATEMENT } from '../../lib/wearables/consentText.js';

const readSrc = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('counsel: withdrawal wording separates immediate stop from optional 45-day deletion', async () => {
  assert.match(WITHDRAWAL_STATEMENT, /immediately stops coach sharing/i);
  assert.match(WITHDRAWAL_STATEMENT, /immediate disconnection, deregistration and token revocation/i);
  assert.match(DELETION_STATEMENT, /optional/i);
  assert.match(DELETION_STATEMENT, /checkbox/i);
  assert.match(DELETION_STATEMENT, /45 days/);
  assert.match(DELETION_STATEMENT, /6 months/);
  for (const aud of ['teen', 'guardian', 'adult']) {
    const c = collectNotice(aud);
    assert.ok(c.withdraw.includes(WITHDRAWAL_STATEMENT));
    assert.ok(c.withdraw.includes(DELETION_STATEMENT));
  }
  const mail = buildGuardianEmail({ guardianName: 'Jane Runner', athleteName: 'Sam', confirmUrl: 'https://top-7.app/guardian-consent?token=abc123' });
  assert.match(mail.body, /deletion checkbox/i);
  assert.match(mail.body, /optional/i);
  assert.ok(DATA_SOURCES.some((s) => s.key === 'garmin'));

  // Withdrawal without the deletion checkbox creates no deletion request; with it, deletion is due within 45 days.
  const hash = await noticeHash('collect', 'guardian');
  const noDelete = buildGuardianWithdrawalPlan({ kind: 'collect', deleteData: false, athleteEmail: ATHLETE, guardianEmail: GUARDIAN, noticeHash: hash });
  assert.equal(noDelete.deletionRequest, null);
  assert.equal(noDelete.cutCoachSharingImmediately, true);
  assert.equal(noDelete.revokeWearableTokens, true);
});

test('counsel: public legal pages avoid unverified security claims, placeholders, and recipient mislabeling', () => {
  for (const rel of ['../../pages/Privacy.jsx', '../../pages/HealthPrivacy.jsx', '../../pages/Terms.jsx', '../../pages/Support.jsx']) {
    const src = readSrc(rel);
    assert.doesNotMatch(src, /encryption in transit and at rest/i, rel);
    assert.doesNotMatch(src, /AES-GCM/i, rel);
    assert.doesNotMatch(src, /recommended pre-launch alias/i, rel);
    assert.doesNotMatch(src, /\[(Spartanburg County|provider|date|Operator address)\]/, rel);
  }
  const privacy = readSrc('../../pages/Privacy.jsx');
  assert.match(privacy, /HTTPS\/TLS encryption in transit and role-based access controls/);
  assert.match(privacy, /pending written\s+confirmation from Base44/);
  assert.match(privacy, /Effective upon publication — December 2026/);
  assert.match(privacy, /<h2>Sources of Wearable Data<\/h2>/);
  const health = readSrc('../../pages/HealthPrivacy.jsx');
  assert.match(health, /not\s+recipients/);
  assert.doesNotMatch(health, /Connected wearable platforms:/);
  const guardian = readSrc('../../pages/GuardianConfirm.jsx');
  assert.match(guardian, /type="checkbox"/);
  assert.doesNotMatch(guardian, /Stop collecting &amp; delete data \(45 days\)/);
});

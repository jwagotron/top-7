/**
 * Versioned consent notices (Counsel memo §2.2). Shown in the app immediately before
 * each consent, separate from the Terms and privacy policy. Plain language.
 * Changing any text here is a MATERIAL change: bump NOTICE_VERSION in consent.js so
 * everyone is asked to re-consent. The ledger stores the SHA-256 of the exact
 * template (noticeHash) next to each consent.
 * DRAFT: pending outside privacy counsel review.
 */
import { DATA_CATEGORIES, NOT_COLLECTED } from './sharing.js';
import { OPERATOR_NAME, OPERATOR_ADDRESS, OPERATOR_CONTACT_EMAIL, DELETION_SLA_DAYS, BACKUP_PURGE_MONTHS } from './config.js';
import { sha256Hex, NOTICE_VERSION } from './consent.js';

export const SOURCES = [
  { key: 'garmin', label: 'Garmin Connect (Garmin Ltd.)' },
  { key: 'google_health', label: 'Google Health / Fitbit (Google LLC)' },
  { key: 'apple_health', label: 'Apple Health (Apple Inc.)' },
  { key: 'health_connect', label: 'Android Health Connect (Google LLC)' },
  { key: 'manual', label: 'Files or entries you add yourself' },
];

/**
 * Data SOURCES: where watch and health data comes from. Top 7 reads from these services and
 * does not send your data back to them. They are not recipients.
 */
export const DATA_SOURCES = SOURCES;

/** Data RECIPIENTS: who may receive collected data. */
export const DATA_RECIPIENTS = [
  {
    key: 'coach',
    name: "Your team's coach(es)",
    role: 'Only the categories you (and, if you are under 18, your parent or guardian) explicitly choose to share in the separate sharing consent. Nothing by default.',
  },
  {
    key: 'processors',
    name: 'Contracted infrastructure processors (Base44 app hosting and transactional email delivery)',
    role: 'Process data strictly on our behalf under written data-processing obligations; may not use it for their own purposes.',
  },
];

/** Consistent withdrawal and deletion wording (Counsel review, Dec 18 2026). */
export const WITHDRAWAL_STATEMENT =
  'Withdrawing immediately stops coach sharing and marks connected watch services (Garmin Connect, Google Health, Apple Health, Android Health Connect) for immediate disconnection, deregistration and token revocation.';
export const DELETION_STATEMENT =
  `Permanent deletion of previously synced health data is optional: you can choose it with a checkbox when you withdraw, or send a separate deletion request. Deletion is completed within ${DELETION_SLA_DAYS} days, and backups are purged within ${BACKUP_PURGE_MONTHS} months.`;

export const GOOGLE_LIMITED_USE =
  'The use of information received from Google Health API and/or Developer Tools will adhere to the Google Health API Developer and User Data Policy, including the Limited Use requirements.';

export const GUARDIAN_TERMS_SUMMARY =
  'By accepting the Top 7 Terms of Use on behalf of your athlete, you agree to the Terms of Use (including the Garmin Connect Developer Program flow-down terms, training-only/non-medical disclaimer, and Stratagem Holdings, LLC operator terms) separately from your health-data collection and sharing choices above.';

const COMMON_FOOTER = [
  'We do not sell your data and we never use health data for advertising or profiling.',
  'Top 7 is for training and wellness only. It is not medical advice and not a medical device.',
  `Operator: ${OPERATOR_NAME}, ${OPERATOR_ADDRESS} (${OPERATOR_CONTACT_EMAIL}).`,
];

function categoryLines() {
  return DATA_CATEGORIES.map((c) => `${c.label}: ${c.description}`);
}

/**
 * Collection notice. audience: 'teen' | 'guardian' | 'adult'
 */
export function collectNotice(audience) {
  const you = audience === 'guardian' ? 'your athlete' : 'you';
  const your = audience === 'guardian' ? "your athlete's" : 'your';
  return {
    kind: 'collect',
    version: NOTICE_VERSION,
    title: audience === 'guardian' ? "Allow Top 7 to collect your athlete's watch data" : 'Allow Top 7 to collect your watch data',
    whoIsAsking: `${OPERATOR_NAME}, which operates Top 7 (${OPERATOR_ADDRESS}).`,
    categoriesIntro: `Choose what Top 7 may collect from ${your} watch or fitness app. Only what you tick is collected. Nothing is pre-selected.`,
    categories: categoryLines(),
    notCollected: NOT_COLLECTED.map((x) => `${x}: never collected.`),
    sources: `From the services ${you} connect: ${SOURCES.map((s) => s.label).join(', ')}.`,
    purposes: `To log ${your} workouts automatically, match them to the plan the coach assigned, and show ${your} own progress. Nothing else. Any new use requires a new consent.`,
    recipients: `Collecting does NOT share anything with your coach (sharing is a separate choice on the next screen). The only recipients of collected data are our contracted infrastructure processors (Base44 app hosting and a transactional email provider), which process it only to run Top 7 for us. Garmin Connect, Google Health, Apple Health and Android Health Connect are sources we read from, not recipients: Top 7 does not send your data back to them.`,
    withdraw: `You can withdraw in one tap at any time from Device Sync (or, for parents/guardians, via the one-tap withdrawal link in your email). ${WITHDRAWAL_STATEMENT} ${DELETION_STATEMENT}`,
    footer: [...COMMON_FOOTER, GOOGLE_LIMITED_USE],
  };
}

/** Sharing notice (separate consent). */
export function shareNotice(audience, coachNames = []) {
  const your = audience === 'guardian' ? "your athlete's" : 'your';
  const coaches = coachNames.length ? coachNames.join(', ') : 'the coach(es) of the team you joined';
  return {
    kind: 'share',
    version: NOTICE_VERSION,
    title: audience === 'guardian' ? "Share your athlete's data with the coach" : 'Share your data with your coach',
    whoIsAsking: `${OPERATOR_NAME}, which operates Top 7 (${OPERATOR_ADDRESS}).`,
    categoriesIntro: `Nothing is shared by default. Nothing is shared unless you choose it. Pick which collected categories ${coaches} may see.`,
    categories: categoryLines(),
    notCollected: NOT_COLLECTED.map((x) => `${x}: never collected, so never shared.`),
    purposes: `So the coach can review ${your} training against the plan and adjust it. Coaches agree not to export, screenshot or repost this data and not to use it for team selection, scholarships or medical decisions.`,
    recipients: `Sharing recipients: only ${coaches} (coach-only view inside Top 7; bulk export of minors' health metrics is disabled), plus our contracted infrastructure processors (Base44 app hosting and a transactional email provider), which process data only to run Top 7. Garmin Connect, Google Health / Health Connect and Apple Health are sources we read from, not recipients: Top 7 does not send your data back to them. No data is shared with advertisers, recruiters, or data brokers.`,
    withdraw: `You can stop sharing with your coach in one tap at any time from Device Sync (or via your guardian one-tap withdrawal link). Coach access ends immediately, and stopping sharing does not by itself delete data already collected. ${DELETION_STATEMENT}`,
    footer: [...COMMON_FOOTER, GOOGLE_LIMITED_USE],
  };
}

export function renderNoticeText(notice) {
  return [
    `${notice.title} [v${notice.version}]`,
    `Who: ${notice.whoIsAsking}`,
    notice.categoriesIntro,
    ...notice.categories.map((c) => `- ${c}`),
    ...notice.notCollected.map((c) => `- ${c}`),
    notice.sources ? `Sources: ${notice.sources}` : '',
    `Purposes: ${notice.purposes}`,
    `Recipients: ${notice.recipients}`,
    `How to withdraw: ${notice.withdraw}`,
    ...notice.footer,
  ].filter(Boolean).join('\n');
}

export async function noticeHash(kind, audience, coachNames = []) {
  const n = kind === 'collect' ? collectNotice(audience) : shareNotice(audience, coachNames);
  return sha256Hex(renderNoticeText(n));
}
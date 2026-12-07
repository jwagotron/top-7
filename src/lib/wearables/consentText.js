/**
 * Versioned consent notices (Counsel memo §2.2). Shown in the app immediately before
 * each consent, separate from the Terms and privacy policy. Plain language.
 * Changing any text here is a MATERIAL change: bump NOTICE_VERSION in consent.js so
 * everyone is asked to re-consent. The ledger stores the SHA-256 of the exact
 * template (noticeHash) next to each consent.
 * DRAFT: pending outside privacy counsel review.
 */
import { DATA_CATEGORIES, NOT_COLLECTED } from './sharing.js';
import { OPERATOR_NAME } from './config.js';
import { sha256Hex, NOTICE_VERSION } from './consent.js';

export const SOURCES = [
  { key: 'garmin', label: 'Garmin Connect' },
  { key: 'google_health', label: 'Google Health (Fitbit, Pixel Watch)' },
  { key: 'apple_health', label: 'Apple Health' },
  { key: 'health_connect', label: 'Android Health Connect' },
  { key: 'manual', label: 'Files or entries you add yourself' },
];

export const GOOGLE_LIMITED_USE =
  'The use of information received from Google Health API and/or Developer Tools will adhere to the Google Health API Developer and User Data Policy, including the Limited Use requirements.';

const COMMON_FOOTER = [
  'We do not sell your data and we never use health data for advertising.',
  'Top 7 is for training and wellness only. It is not medical advice and not a medical device.',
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
    title: audience === 'guardian' ? 'Allow Top 7 to collect your athlete\'s watch data' : 'Allow Top 7 to collect your watch data',
    whoIsAsking: `${OPERATOR_NAME}, which runs Top 7.`,
    categoriesIntro: `Choose what Top 7 may collect from ${your} watch or fitness app. Only what you tick is collected.`,
    categories: categoryLines(),
    notCollected: NOT_COLLECTED.map((x) => `${x}: never collected.`),
    sources: `From the services ${you} connect: ${SOURCES.map((s) => s.label).join(', ')}.`,
    purposes: `To log ${your} workouts automatically, match them to the plan the coach assigned, and show ${your} own progress. Nothing else. Any new use would need a new consent.`,
    recipients: `Collecting does NOT share anything with the coach. Sharing is a separate choice on the next screen. Service providers that host and run Top 7 (Base44 app hosting, email delivery) process data for us under contract.`,
    withdraw: 'You can withdraw at any time from Device Sync. Withdrawing stops collection right away, disconnects the watch service, and you can ask us to delete the data (done within 45 days).',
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
    whoIsAsking: `${OPERATOR_NAME}, which runs Top 7.`,
    categoriesIntro: `Nothing is shared unless you choose it. Pick which collected categories ${coaches} may see.`,
    categories: categoryLines(),
    notCollected: NOT_COLLECTED.map((x) => `${x}: never collected, so never shared.`),
    purposes: `So the coach can review ${your} training against the plan and adjust it. Coaches agree not to export, screenshot or repost this data and not to use it for team selection, scholarships or medical decisions.`,
    recipients: `Only: ${coaches}. Not other athletes, not other teams, not advertisers.`,
    withdraw: 'Turn any category off at any time from Device Sync. The coach loses access immediately.',
    footer: COMMON_FOOTER,
  };
}

/** Hash of the exact notice template for an audience (no per-user values). */
export async function noticeHash(kind, audience) {
  const notice = kind === 'collect' ? collectNotice(audience) : shareNotice(audience, []);
  return sha256Hex(JSON.stringify(notice));
}

/**
 * Wearables feature flags.
 *
 * WEARABLES_BACKEND_ENABLED stays false until Daniel approves the release and outside
 * privacy counsel signs off on the wearables backend in /wearables-drafts. While false,
 * the UI runs in preview mode: nothing is written to the database and no email is sent.
 *
 * SYNTHETIC_DATA_ONLY stays true until outside privacy counsel signs off (Counsel memo,
 * Dec 6 2026). While true, no real user's wearable data may flow, adult or minor; only
 * test accounts (see isTestAccount) can exercise the flow, with synthetic data.
 *
 * PILOT_STATES: the pilot is limited to South Carolina residents until WA/NV/CT/CO
 * compliance is confirmed.
 */
export const WEARABLES_BACKEND_ENABLED = false;
export const SYNTHETIC_DATA_ONLY = true;
export const PILOT_STATES = ['SC'];

/** Test-account patterns used for synthetic-data testing only. */
export const TEST_ACCOUNT_PATTERNS = [/\+t7test@/i, /\+top7/i, /@example\.(com|org|net)$/i];

export function isTestAccount(email) {
  if (!email || typeof email !== 'string') return false;
  return TEST_ACCOUNT_PATTERNS.some((re) => re.test(email.trim()));
}

/** Operator named in consent screens and legal pages. Chosen by Daniel, Dec 6 2026. */
export const OPERATOR_NAME = 'Stratagem Holdings, LLC';
export const OPERATOR_ADDRESS = '318 Lawtonwood Ln, Roebuck, SC 29376';
export const OPERATOR_CONTACT_EMAIL = 'dan@stratagemims.com';
export const TERMS_VERSION = '2026-12-18.v1';
export const DELETION_SLA_DAYS = 45;
export const BACKUP_PURGE_MONTHS = 6;

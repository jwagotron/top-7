/**
 * Wearables feature flags (branch: wearables-foundation).
 *
 * WEARABLES_BACKEND_ENABLED stays false until Daniel approves the proposed entity
 * schemas and the server functions in /wearables-drafts are moved into
 * base44/functions. While false, the UI runs in preview mode: nothing is written to
 * the database and no email is sent.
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
export const TEST_ACCOUNT_PATTERNS = [/\+t7test@/i, /@example\.(com|org|net)$/i];

export function isTestAccount(email) {
  if (!email || typeof email !== 'string') return false;
  return TEST_ACCOUNT_PATTERNS.some((re) => re.test(email.trim()));
}

/** Operator named in consent screens. Placeholder until the entity decision is final. */
export const OPERATOR_NAME = '[Operator legal name]';

/**
 * Wearables feature flags (branch: wearables-foundation).
 *
 * WEARABLES_BACKEND_ENABLED stays false until Daniel approves the proposed entity
 * schemas (DeviceConnection extension, DeviceCredential, SyncEvent, Activity
 * extension, DailyMetric, ConsentRecord, User fields) AND the server functions in
 * /wearables-drafts are moved into base44/functions. While false, the UI runs in
 * preview mode: nothing is written to the database and no email is sent.
 *
 * MINORS_LEGAL_HOLD stays true until Daniel's legal review of minors' consent,
 * terms and privacy is complete. While true, no real minor may connect a wearable;
 * only test accounts (see isTestAccount) can exercise the flow with synthetic data.
 */
export const WEARABLES_BACKEND_ENABLED = false;
export const MINORS_LEGAL_HOLD = true;

/** Test-account patterns used for synthetic-data testing only. */
export const TEST_ACCOUNT_PATTERNS = [/\+t7test@/i, /@example\.(com|org|net)$/i];

export function isTestAccount(email) {
  if (!email || typeof email !== 'string') return false;
  return TEST_ACCOUNT_PATTERNS.some((re) => re.test(email.trim()));
}

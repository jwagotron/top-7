/**
 * Client wrappers for the wearables backend. While WEARABLES_BACKEND_ENABLED is
 * false every call resolves in preview mode and touches nothing: no entity reads
 * or writes, no function calls, no email.
 *
 * When enabled, calls go to the server functions drafted in /wearables-drafts.
 * Consent is written only by server functions (append-only ConsentLedger), never
 * directly from the client, so nobody can mark their own guardian consent granted.
 */
import { base44 } from '@/api/base44Client';
import { WEARABLES_BACKEND_ENABLED, TERMS_VERSION } from './config.js';
import { normalizeCategories } from './sharing.js';
import { normalizeRosterCode } from './consent.js';

const PREVIEW = { previewOnly: true };

async function invoke(name, payload) {
  const res = await base44.functions.invoke(name, payload || {});
  const data = res?.data ?? res;
  if (data?.error) throw new Error(data.error);
  return data;
}

/** {ageStatus, residencyState, birthDateOnFile, ledger, guardianRequest, connections} */
export async function getMyWearableStatus() {
  if (!WEARABLES_BACKEND_ENABLED) return { ...PREVIEW, ageStatus: null, residencyState: null, ledger: [], guardianRequest: null, connections: [] };
  return invoke('getMyWearableStatus');
}

/** One submission only; the server refuses later changes (support handles corrections). */
export async function saveAgeAndResidency({ dob, residencyState }) {
  if (!WEARABLES_BACKEND_ENABLED) return { ...PREVIEW };
  return invoke('saveDateOfBirth', { dob, residency_state: residencyState });
}

/** Teen or adult athlete records their own collect or share consent. */
export async function recordConsent({ kind, action = 'grant', categories, sources, noticeVersion, noticeHash }) {
  if (!WEARABLES_BACKEND_ENABLED) return { ...PREVIEW };
  return invoke('recordConsent', { kind, action, categories: normalizeCategories(categories), sources, notice_version: noticeVersion, notice_hash: noticeHash });
}

export async function requestGuardianReview({ guardianName, guardianEmail, rosterCode = '' }) {
  if (!WEARABLES_BACKEND_ENABLED) return { ...PREVIEW, status: 'pending' };
  return invoke('requestGuardianConsent', {
    guardian_name: guardianName,
    guardian_email: guardianEmail,
    roster_code: normalizeRosterCode(rosterCode),
  });
}

/**
 * Withdraw (athlete). kind: 'share' stops coach access; 'collect' also disconnects every watch
 * service (tokens revoked), stops sync and exports. deleteData queues deletion (45 days).
 */
export async function withdrawConsent({ kind, deleteData = false }) {
  if (!WEARABLES_BACKEND_ENABLED) return { ...PREVIEW };
  return invoke('revokeConsent', { kind, delete_data: !!deleteData });
}

/**
 * One-tap guardian withdrawal via the token link in the guardian email.
 * Cuts coach sharing immediately, revokes Garmin/Google OAuth tokens when kind === 'collect',
 * and optionally queues 45-day data deletion.
 */
export async function withdrawGuardianConsent({ token, kind = 'collect', deleteData = false }) {
  if (!WEARABLES_BACKEND_ENABLED) {
    return {
      ...PREVIEW,
      status: 'withdrawn',
      kind,
      deleteData: !!deleteData,
      tokensRevoked: kind === 'collect',
      coachAccessCut: true,
    };
  }
  return invoke('revokeConsent', {
    token,
    actor_role: 'guardian',
    kind,
    delete_data: !!deleteData,
  });
}

/** Public: what the guardian page needs (athlete first name, coach names, status, team roster hint). */
export async function getGuardianRequest(token) {
  if (!WEARABLES_BACKEND_ENABLED) {
    return {
      ...PREVIEW,
      athleteName: 'your athlete',
      coachNames: [],
      teamName: 'Your Cross Country Team',
      status: 'pending',
    };
  }
  return invoke('getGuardianRequest', { token });
}

export async function confirmGuardianConsent({
  token,
  typedName,
  decision,
  collect,
  share,
  collectNoticeHash,
  shareNoticeHash,
  rosterCode = '',
  relationship = 'parent',
  authorityConfirmed = false,
  termsAccepted = false,
  termsVersion = TERMS_VERSION,
}) {
  if (!WEARABLES_BACKEND_ENABLED) {
    return {
      ...PREVIEW,
      status: decision === 'approve' ? 'completed' : 'declined',
      termsAccepted: !!termsAccepted,
      rosterCodeVerified: !!normalizeRosterCode(rosterCode),
    };
  }
  return invoke('confirmGuardianConsent', {
    token,
    guardian_typed_name: typedName,
    decision,
    collect: normalizeCategories(collect),
    share: normalizeCategories(share),
    collect_notice_hash: collectNoticeHash,
    share_notice_hash: shareNoticeHash,
    roster_code: normalizeRosterCode(rosterCode),
    relationship,
    authority_confirmed: !!authorityConfirmed,
    terms_accepted: !!termsAccepted,
    terms_version: termsVersion,
  });
}
/** Start Garmin Connect OAuth 2.0 PKCE flow; returns { ok, authUrl, state }. */
export async function startGarminOAuth() {
  if (!WEARABLES_BACKEND_ENABLED) return { ...PREVIEW };
  return invoke('garminOAuthStart');
}

/** Complete Garmin Connect OAuth 2.0 PKCE callback with ?code & ?state. */
export async function completeGarminOAuth({ code, state }) {
  if (!WEARABLES_BACKEND_ENABLED) return { ...PREVIEW };
  return invoke('garminOAuthCallback', { code, state });
}

/** Disconnect Garmin Connect and deregister tokens. */
export async function disconnectGarmin() {
  if (!WEARABLES_BACKEND_ENABLED) return { ...PREVIEW };
  return invoke('garminDisconnect');
}

/** Ingest non-GPS Apple Health workouts and daily metrics from the native Top 7 iOS app. */
export async function ingestAppleHealth({ workouts = [], dailyMetrics = [], anchor, deviceModel } = {}) {
  if (!WEARABLES_BACKEND_ENABLED) return { ...PREVIEW, stats: {} };
  return invoke('ingestAppleHealth', {
    action: 'sync',
    workouts,
    dailyMetrics,
    ...(anchor ? { anchor } : {}),
    ...(deviceModel ? { deviceModel } : {}),
  });
}

/** Disconnect Apple Watch (Apple Health) sync for the signed-in athlete. */
export async function disconnectAppleHealth() {
  if (!WEARABLES_BACKEND_ENABLED) return { ...PREVIEW };
  return invoke('ingestAppleHealth', { action: 'disconnect' });
}

/** Coach view: consented team activities synced from wearables (no GPS). */
export async function getTeamSyncedActivities({ teamId, athleteEmails = [], from, to }) {
  if (!WEARABLES_BACKEND_ENABLED) return { ...PREVIEW, activities: [] };
  return invoke('getTeamActivities', {
    team_id: teamId,
    athlete_emails: athleteEmails,
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
  });
}

/** Coach view: consented daily wellness metrics for one athlete (no GPS). */
export async function getAthleteSyncedWellness({ athleteEmail, from, to }) {
  if (!WEARABLES_BACKEND_ENABLED) return { ...PREVIEW, metrics: [] };
  return invoke('getAthleteWellness', {
    athlete_email: athleteEmail,
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
  });
}

/** Full workout detail (activity summary, non-GPS laps/samples, previous-night health & readiness). */
export async function getActivityDetail({ activityId }) {
  if (!WEARABLES_BACKEND_ENABLED) return { ...PREVIEW, activity: null, detail: null, previousNightMetric: null, readinessSummary: null };
  return invoke('getActivityDetail', { activity_id: activityId });
}


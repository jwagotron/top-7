/**
 * Consent model for wearable data (Counsel memo, Dec 6 2026):
 *  - Two layers: COLLECT (from wearables) and SHARE (with the coach), each separate,
 *    each listing categories, sources, purposes, recipients and how to withdraw.
 *  - Minors 13-17: BOTH the teen and the guardian consent, separately from the Terms.
 *    The effective consent is the intersection (the more protective choice wins).
 *  - Adults: the athlete alone. At 18, guardian/teen consents stop counting and the
 *    athlete must re-consent.
 *  - A material notice change (new NOTICE_VERSION) requires re-consent.
 *  - Every grant, decline and revocation is an append-only, versioned ledger entry.
 *
 * Pure functions plus Web Crypto (browser, Node 18+, Deno) so the module can be copied
 * to base44/shared for server functions.
 */
import { isTestAccount, SYNTHETIC_DATA_ONLY, PILOT_STATES } from './config.js';
import { normalizeCategories, intersectCategories, CATEGORY_KEYS } from './sharing.js';
import { eighteenthBirthday } from './age.js';

export const NOTICE_VERSION = '2026-12-18.v5'; // v5: Counsel fixes: watch platforms described as sources, not recipients; withdrawal vs optional 45-day deletion wording
export const KINDS = ['collect', 'share'];
export const ROLES = ['teen', 'guardian', 'adult'];
export const ACTIONS = ['grant', 'decline', 'revoke'];
export const TOKEN_TTL_HOURS = 168; // 7 days

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const isValidEmail = (v) => typeof v === 'string' && EMAIL_RE.test(v.trim());
const normEmail = (v) => String(v || '').trim().toLowerCase();

function toBase64Url(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  const b64 = typeof btoa === 'function' ? btoa(bin) : globalThis.Buffer.from(bin, 'binary').toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** 256-bit random token (base64url). */
export function generateToken() {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

/** Hex SHA-256. Used for token hashes and notice-text hashes. */
export async function sha256Hex(text) {
  const data = new TextEncoder().encode(String(text));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export const hashToken = sha256Hex;

export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---------------------------------------------------------------- ledger entries

/**
 * Build one append-only ConsentLedger entry. Throws on invalid input.
 */
export function buildLedgerEntry({
  athleteUserId, athleteEmail, actorRole, actorEmail, kind, action, categories = {}, sources = [],
  recipients = [], noticeVersion = NOTICE_VERSION, noticeHash, guardianVerification = null,
  ip = null, userAgent = null, now = new Date(),
}) {
  if (!ROLES.includes(actorRole)) throw new Error('Invalid actor role');
  if (!KINDS.includes(kind)) throw new Error('Invalid consent kind');
  if (!ACTIONS.includes(action)) throw new Error('Invalid action');
  if (!athleteEmail) throw new Error('athleteEmail required');
  if (!noticeHash) throw new Error('noticeHash required');
  if (actorRole === 'guardian' && !guardianVerification) throw new Error('guardianVerification required for guardian entries');
  const cats = action === 'grant' ? normalizeCategories(categories) : normalizeCategories({});
  if (action === 'grant' && !CATEGORY_KEYS.some((k) => cats[k])) throw new Error('A grant must include at least one category');
  return {
    athlete_user_id: athleteUserId || null,
    athlete_email: normEmail(athleteEmail),
    actor_role: actorRole,
    actor_email: normEmail(actorEmail || (actorRole === 'guardian' ? '' : athleteEmail)),
    kind,
    action,
    categories: cats,
    sources: [...new Set(sources)].sort(),
    recipients: [...new Set(recipients.map(normEmail))].sort(),
    notice_version: noticeVersion,
    notice_hash: noticeHash,
    guardian_verification: guardianVerification,
    ip,
    user_agent: userAgent,
    recorded_at: now.toISOString(),
  };
}

function latest(entries, role, kind, sinceIso) {
  return entries
    .filter((e) => e && e.actor_role === role && e.kind === kind && (!sinceIso || e.recorded_at >= sinceIso))
    .sort((a, b) => String(b.recorded_at).localeCompare(String(a.recorded_at)))[0] || null;
}

function roleCategories(entry, currentNoticeVersion) {
  if (!entry) return { cats: normalizeCategories({}), status: 'missing' };
  if (entry.action !== 'grant') return { cats: normalizeCategories({}), status: entry.action };
  if (entry.notice_version !== currentNoticeVersion) return { cats: normalizeCategories({}), status: 'stale_notice' };
  return { cats: normalizeCategories(entry.categories), status: 'granted' };
}

/**
 * Effective consent of one kind for an athlete.
 * @param ledger ConsentLedger entries for this athlete
 * @param opts {kind, ageStatus, birthDate, now, currentNoticeVersion}
 * @returns {{categories, needs: string[], parties: object}}
 *   needs: e.g. ['teen'], ['guardian'], ['adult_reconsent_at_18'], ['teen_reconsent_notice']
 */
export function effectiveConsent(ledger = [], { kind, ageStatus, birthDate, now: _now = new Date(), currentNoticeVersion = NOTICE_VERSION } = {}) {
  if (!KINDS.includes(kind)) throw new Error('Invalid consent kind');
  const none = normalizeCategories({});
  if (ageStatus === 'minor_needs_guardian') {
    const teen = roleCategories(latest(ledger, 'teen', kind), currentNoticeVersion);
    const guardian = roleCategories(latest(ledger, 'guardian', kind), currentNoticeVersion);
    const needs = [];
    if (teen.status !== 'granted') needs.push(teen.status === 'stale_notice' ? 'teen_reconsent_notice' : 'teen');
    if (guardian.status !== 'granted') needs.push(guardian.status === 'stale_notice' ? 'guardian_reconsent_notice' : 'guardian');
    return { categories: needs.length ? none : intersectCategories(teen.cats, guardian.cats), needs, parties: { teen: teen.status, guardian: guardian.status } };
  }
  if (ageStatus === 'adult') {
    const b18 = eighteenthBirthday(birthDate);
    const since = b18 ? `${b18}T00:00:00.000Z` : null;
    const adult = roleCategories(latest(ledger, 'adult', kind, since), currentNoticeVersion);
    const hadMinorConsent = ledger.some((e) => e.kind === kind && (e.actor_role === 'teen' || e.actor_role === 'guardian'));
    if (adult.status === 'granted') return { categories: adult.cats, needs: [], parties: { adult: 'granted' } };
    const need = adult.status === 'stale_notice' ? 'adult_reconsent_notice' : hadMinorConsent ? 'adult_reconsent_at_18' : 'adult';
    return { categories: none, needs: [need], parties: { adult: adult.status } };
  }
  return { categories: none, needs: ['age'], parties: {} };
}

// ---------------------------------------------------------------- guardian requests

export function validateGuardianRequest({ athleteEmail, guardianEmail, guardianName }) {
  if (!isValidEmail(guardianEmail)) return { ok: false, error: 'Enter a valid parent or guardian email.' };
  if (normEmail(guardianEmail) === normEmail(athleteEmail)) return { ok: false, error: "The guardian email can't be the athlete's own email." };
  if (!guardianName || String(guardianName).trim().length < 2) return { ok: false, error: "Enter the parent or guardian's name." };
  return { ok: true, error: null };
}

/** Pending GuardianRequest + raw token (emailed, never stored). */
export async function buildGuardianRequest({ athleteEmail, athleteUserId, guardianEmail, guardianName, teamId = null, now = new Date() }) {
  const check = validateGuardianRequest({ athleteEmail, guardianEmail, guardianName });
  if (!check.ok) throw new Error(check.error);
  const token = generateToken();
  return {
    token,
    record: {
      athlete_email: normEmail(athleteEmail),
      athlete_user_id: athleteUserId || null,
      guardian_email: normEmail(guardianEmail),
      guardian_name: String(guardianName).trim(),
      team_id: teamId,
      status: 'pending',
      token_hash: await sha256Hex(token),
      requested_at: now.toISOString(),
      token_expires_at: new Date(now.getTime() + TOKEN_TTL_HOURS * 3600 * 1000).toISOString(),
    },
  };
}

export function requestStatus(record, now = new Date()) {
  if (!record) return 'none';
  if (record.status === 'pending' && record.token_expires_at && new Date(record.token_expires_at) <= now) return 'expired';
  return record.status;
}

/**
 * Verify a guardian's token. On success the server writes the guardian's ledger
 * entries (collect and share, separately) and marks the request completed.
 */
export async function verifyGuardianToken(record, token, { now = new Date(), typedName } = {}) {
  if (!record) return { ok: false, error: 'not_found' };
  const status = requestStatus(record, now);
  if (status !== 'pending') return { ok: false, error: status === 'expired' ? 'expired' : 'not_pending' };
  if (!safeEqual(await sha256Hex(token), record.token_hash)) return { ok: false, error: 'token_mismatch' };
  if (!typedName || String(typedName).trim().length < 2) return { ok: false, error: 'signature_required' };
  return { ok: true, error: null, completed: { ...record, status: 'completed', completed_at: now.toISOString(), guardian_signature_name: String(typedName).trim(), token_hash: null } };
}

// ---------------------------------------------------------------- connection gate

/**
 * May this athlete connect a wearable now?
 * @returns {{allowed: boolean, reason: string, collect?: object}}
 */
export function canConnectWearable({ ageStatus, residencyState, ledger = [], email, birthDate, now = new Date(), syntheticOnly = SYNTHETIC_DATA_ONLY, pilotStates = PILOT_STATES }) {
  if (!ageStatus || ageStatus === 'invalid' || ageStatus === 'future') return { allowed: false, reason: 'dob_required' };
  if (ageStatus === 'blocked_under_13') return { allowed: false, reason: 'not_eligible' };
  if (!residencyState) return { allowed: false, reason: 'residency_required' };
  if (!pilotStates.includes(String(residencyState).toUpperCase())) return { allowed: false, reason: 'outside_pilot_area' };
  if (syntheticOnly && !isTestAccount(email)) return { allowed: false, reason: 'synthetic_only' };
  const collect = effectiveConsent(ledger, { kind: 'collect', ageStatus, birthDate, now });
  if (collect.needs.length) return { allowed: false, reason: `needs_${collect.needs[0]}`, collect };
  return { allowed: true, reason: 'ok', collect };
}
// ---------------------------------------------------------------- guardian verification & one-tap withdrawal (Counsel memo §2.1.5, §2.3, §2.4)

export const GUARDIAN_RELATIONSHIPS = ['parent', 'legal_guardian'];
const ROSTER_CODE_RE = /^[A-Z0-9]{4,16}$/;

export function normalizeRosterCode(code) {
  return String(code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Validate guardian verification fields before recording guardian consent:
 *  - Relationship must be 'parent' or 'legal_guardian'
 *  - Attestation confirming parent/legal guardian authority must be checked
 *  - Team roster invite code must be valid (and match expectedRosterCode when provided)
 *  - Terms of Use must be explicitly accepted on behalf of the minor (separate from health consent)
 *  - Typed full name signature must be at least 2 characters
 */
export function validateGuardianVerification({
  rosterCode,
  expectedRosterCode = null,
  relationship,
  authorityConfirmed = false,
  typedName,
  termsAccepted = false,
  termsVersion = '2026-12-18.v1',
}) {
  if (!GUARDIAN_RELATIONSHIPS.includes(relationship)) {
    return { ok: false, error: 'Select your relationship to the athlete (Parent or Legal Guardian).' };
  }
  if (!authorityConfirmed) {
    return { ok: false, error: 'Confirm that you are the parent or legal guardian authorized to consent for this athlete.' };
  }
  const normCode = normalizeRosterCode(rosterCode);
  if (!ROSTER_CODE_RE.test(normCode)) {
    return { ok: false, error: 'Enter the team roster invite code (4 to 16 letters or numbers) provided by the coach or team.' };
  }
  if (expectedRosterCode && !safeEqual(normCode, normalizeRosterCode(expectedRosterCode))) {
    return { ok: false, error: 'That team roster code does not match this athlete’s team. Check with your athlete or coach.' };
  }
  if (!termsAccepted) {
    return { ok: false, error: 'You must accept the Top 7 Terms of Use on behalf of your athlete to continue.' };
  }
  if (!typedName || String(typedName).trim().length < 2) {
    return { ok: false, error: 'Type your full name to sign.' };
  }
  return {
    ok: true,
    error: null,
    verification: {
      method: 'email_token_plus_roster_code',
      relationship,
      authority_confirmed: true,
      roster_code_verified: true,
      roster_code_last4: normCode.slice(-4),
      terms_accepted: true,
      terms_version: termsVersion,
      typed_name: String(typedName).trim(),
    },
  };
}

/**
 * Build a deterministic one-tap guardian withdrawal plan (Counsel memo §2.3).
 * - kind === 'share': revokes 'share' consent; cuts coach access immediately.
 * - kind === 'collect': revokes BOTH 'share' and 'collect' consents; cuts coach access
 *   immediately; marks all connected wearable tokens (Garmin, Google Health, Apple Health,
 *   Health Connect) for immediate revocation/deregistration; stops sync.
 * - deleteData === true: also queues a DataDeletionRequest with a 45-day completion deadline.
 */
export function buildGuardianWithdrawalPlan({
  kind = 'collect',
  deleteData = false,
  athleteEmail,
  athleteUserId = null,
  guardianEmail,
  noticeHash,
  now = new Date(),
  deletionDays = 45,
}) {
  if (!KINDS.includes(kind)) throw new Error('Invalid withdrawal kind');
  if (!athleteEmail) throw new Error('athleteEmail required');
  if (!guardianEmail) throw new Error('guardianEmail required');
  if (!noticeHash) throw new Error('noticeHash required');

  const kindsToRevoke = kind === 'collect' ? ['share', 'collect'] : ['share'];
  const verification = {
    method: 'one_tap_guardian_withdrawal_link',
    guardian_email: normEmail(guardianEmail),
    withdrawn_at: now.toISOString(),
  };

  const ledgerEntries = kindsToRevoke.map((k) =>
    buildLedgerEntry({
      athleteUserId,
      athleteEmail,
      actorRole: 'guardian',
      actorEmail: guardianEmail,
      kind: k,
      action: 'revoke',
      categories: {},
      noticeHash,
      guardianVerification: verification,
      now,
    })
  );

  const deadline = new Date(now.getTime() + deletionDays * 24 * 3600 * 1000).toISOString();
  return {
    cutCoachSharingImmediately: true,
    revokeWearableTokens: kind === 'collect',
    providersToRevoke: kind === 'collect' ? ['garmin', 'google_health', 'apple_health', 'health_connect'] : [],
    ledgerEntries,
    deletionRequest: deleteData
      ? {
          athlete_email: normEmail(athleteEmail),
          requested_by_role: 'guardian',
          requested_by_email: normEmail(guardianEmail),
          status: 'queued',
          requested_at: now.toISOString(),
          due_by: deadline,
          backup_purge_months: 6,
        }
      : null,
  };
}
/**
 * Guardian consent logic for wearable connections. Pure functions plus Web Crypto
 * (available in browsers, Node 18+ and Deno), so the same module can be copied into
 * base44/shared for the server functions.
 *
 * Lifecycle of a ConsentRecord: pending -> granted -> revoked
 *                                pending -> expired (token not used in time)
 *                                pending -> revoked (athlete/guardian cancels)
 *                                pending -> declined (guardian says no)
 * Only the SHA-256 hash of the confirmation token is ever stored.
 */
import { isTestAccount, MINORS_LEGAL_HOLD } from './config.js';

export const CONSENT_VERSION = '2026-12-06.v1';
export const CONSENT_TYPE_GUARDIAN = 'wearable_data_guardian';
export const CONSENT_TYPE_SELF = 'wearable_data_self';
export const TOKEN_TTL_HOURS = 168; // 7 days

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(value) {
  return typeof value === 'string' && EMAIL_RE.test(value.trim());
}

function normEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function toBase64Url(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  const b64 = typeof btoa === 'function' ? btoa(bin) : Buffer.from(bin, 'binary').toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** 256-bit random confirmation token (base64url). */
export function generateToken() {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

/** Hex SHA-256 of the token. Store this, never the token. */
export async function hashToken(token) {
  const data = new TextEncoder().encode(String(token));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Constant-time-ish string compare for equal-length hex hashes. */
export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Validate a guardian request. Returns {ok, error}.
 */
export function validateGuardianRequest({ athleteEmail, guardianEmail, guardianName }) {
  if (!isValidEmail(guardianEmail)) return { ok: false, error: 'Enter a valid parent or guardian email.' };
  if (normEmail(guardianEmail) === normEmail(athleteEmail)) {
    return { ok: false, error: "The guardian email can't be the athlete's own email." };
  }
  if (!guardianName || String(guardianName).trim().length < 2) {
    return { ok: false, error: "Enter the parent or guardian's name." };
  }
  return { ok: true, error: null };
}

/**
 * Build a pending ConsentRecord plus the raw token (to be emailed, never stored).
 * `sharing` is the snapshot of what the guardian is agreeing to.
 */
export async function buildGuardianRequest({ athleteEmail, guardianEmail, guardianName, sharing, now = new Date() }) {
  const check = validateGuardianRequest({ athleteEmail, guardianEmail, guardianName });
  if (!check.ok) throw new Error(check.error);
  const token = generateToken();
  const token_hash = await hashToken(token);
  const expires = new Date(now.getTime() + TOKEN_TTL_HOURS * 3600 * 1000);
  const record = {
    athlete_email: normEmail(athleteEmail),
    guardian_email: normEmail(guardianEmail),
    guardian_name: String(guardianName).trim(),
    consent_type: CONSENT_TYPE_GUARDIAN,
    consent_version: CONSENT_VERSION,
    status: 'pending',
    token_hash,
    requested_at: now.toISOString(),
    token_expires_at: expires.toISOString(),
    scope_snapshot: JSON.stringify(sharing || {}),
  };
  return { record, token };
}

/** Effective status of one record at `now` (pending past expiry reads as expired). */
export function effectiveStatus(record, now = new Date()) {
  if (!record) return 'none';
  if (record.status === 'pending' && record.token_expires_at && new Date(record.token_expires_at) <= now) {
    return 'expired';
  }
  return record.status;
}

/** Latest guardian consent state across records for an athlete. */
export function consentState(records = [], now = new Date()) {
  const guardian = records
    .filter((r) => r && r.consent_type === CONSENT_TYPE_GUARDIAN)
    .sort((a, b) => String(b.requested_at).localeCompare(String(a.requested_at)));
  if (!guardian.length) return { state: 'none', record: null };
  const latest = guardian[0];
  return { state: effectiveStatus(latest, now), record: latest };
}

/**
 * Apply a guardian's confirmation. Returns {ok, record|null, error|null}.
 * The caller (server) looks up the record by token_hash.
 */
export async function applyConfirmation(record, token, { now = new Date(), guardianTypedName } = {}) {
  if (!record) return { ok: false, record: null, error: 'not_found' };
  const status = effectiveStatus(record, now);
  if (status === 'granted') return { ok: false, record, error: 'already_confirmed' };
  if (status === 'revoked') return { ok: false, record, error: 'revoked' };
  if (status === 'expired') return { ok: false, record, error: 'expired' };
  const hash = await hashToken(token);
  if (!safeEqual(hash, record.token_hash)) return { ok: false, record, error: 'token_mismatch' };
  if (!guardianTypedName || String(guardianTypedName).trim().length < 2) {
    return { ok: false, record, error: 'signature_required' };
  }
  return {
    ok: true,
    error: null,
    record: {
      ...record,
      status: 'granted',
      granted_at: now.toISOString(),
      guardian_signature_name: String(guardianTypedName).trim(),
      token_hash: null, // single use
    },
  };
}

/** Guardian declines from the email link. Single use. */
export async function declineRecord(record, token, { now = new Date() } = {}) {
  if (!record) return { ok: false, record: null, error: 'not_found' };
  const status = effectiveStatus(record, now);
  if (status !== 'pending') return { ok: false, record, error: status === 'expired' ? 'expired' : 'not_pending' };
  const hash = await hashToken(token);
  if (!safeEqual(hash, record.token_hash)) return { ok: false, record, error: 'token_mismatch' };
  return { ok: true, error: null, record: { ...record, status: 'declined', declined_at: now.toISOString(), token_hash: null } };
}

/** Revoke a record (athlete, guardian or admin). */
export function revokeRecord(record, { by, now = new Date(), reason = '' } = {}) {
  if (!record) throw new Error('No consent record to revoke.');
  if (!['athlete', 'guardian', 'admin'].includes(by)) throw new Error('Unknown revoker.');
  return { ...record, status: 'revoked', revoked_at: now.toISOString(), revoked_by: by, revoke_reason: reason, token_hash: null };
}

/**
 * Gate for connecting any wearable.
 * @returns {{allowed: boolean, reason: string}}
 */
export function canConnectWearable({ ageStatus, consentRecords = [], email, now = new Date(), legalHold = MINORS_LEGAL_HOLD }) {
  if (!ageStatus || ageStatus === 'invalid' || ageStatus === 'future') {
    return { allowed: false, reason: 'dob_required' };
  }
  if (ageStatus === 'blocked_under_13') return { allowed: false, reason: 'under_13' };
  if (ageStatus === 'adult') return { allowed: true, reason: 'adult' };
  // Minor (13-17)
  if (legalHold && !isTestAccount(email)) return { allowed: false, reason: 'legal_hold' };
  const { state } = consentState(consentRecords, now);
  if (state === 'granted') return { allowed: true, reason: 'guardian_granted' };
  return { allowed: false, reason: `guardian_${state}` };
}

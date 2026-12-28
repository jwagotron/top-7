/**
 * Garmin Connect Developer Program — OAuth 2.0 PKCE + Push Webhook helpers.
 *
 * Implements Garmin's OAuth 2.0 PKCE Specification (v9) and Counsel's Dec 6, 2026
 * privacy guardrails:
 * - Backend-only token exchange & refresh (Garmin has no secretless/public flow).
 * - S256 PKCE code challenge (43-128 char verifier, base64url(SHA-256(verifier))).
 * - Token expiration safety buffer of 600s (per Garmin spec recommendation).
 * - User deregistration via DELETE /partner-gateway/rest/user/registration.
 * - Strict GPS/location/route stripping on all Activity & Health push summaries.
 * - Feature-flag gating: WEARABLES_BACKEND_ENABLED (false) & SYNTHETIC_DATA_ONLY (true).
 *
 * Pure ES module using standard Web Crypto APIs — runs in both Deno server functions
 * and Node.js unit tests without runtime-specific dependencies.
 */

import { WEARABLES_BACKEND_ENABLED, SYNTHETIC_DATA_ONLY, isTestAccount } from './config.js';
import { normalizeGarminActivity } from './normalize.js';
import { stripForbidden } from './sharing.js';

export const GARMIN_AUTH_URL = 'https://connect.garmin.com/oauth2Confirm';
export const GARMIN_TOKEN_URL = 'https://diauth.garmin.com/di-oauth2-service/oauth/token';
export const GARMIN_USER_ID_URL = 'https://apis.garmin.com/partner-gateway/rest/user/id';
export const GARMIN_PERMISSIONS_URL = 'https://apis.garmin.com/partner-gateway/rest/user/permissions';
export const GARMIN_DEREGISTER_URL = 'https://apis.garmin.com/partner-gateway/rest/user/registration';

export const GARMIN_PKCE_METHOD = 'S256';
export const GARMIN_DEFAULT_REDIRECT_URI = 'https://top-7.app/garmin';
export const GARMIN_TOKEN_EXPIRY_BUFFER_SEC = 600;
export const GARMIN_ACCESS_TOKEN_LIFETIME_SEC = 86400;
export const GARMIN_REFRESH_TOKEN_LIFETIME_SEC = 7775998;
export const GARMIN_PKCE_STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const GARMIN_SUPPORTED_PERMISSIONS = ['ACTIVITY_EXPORT', 'HEALTH_EXPORT'];

const PKCE_CHARSET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';

const FORBIDDEN_LOCATION_KEY_RE =
  /(lat|lng|lon|gps|route|polyline|coord|geo|location|position|sample|trackpoint|waypoint|map)/i;

// ---------- Base64 / Base64URL helpers (Web-standard, no Node Buffer) ----------

export function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

export function base64ToBytes(b64) {
  const binary = atob(String(b64));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

export function bytesToBase64Url(bytes) {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

// ---------- Feature-flag & synthetic-account guard ----------

/**
 * Enforces Top 7's standing privacy guardrails before any Garmin OAuth or webhook action.
 * Never bypasses WEARABLES_BACKEND_ENABLED=false or SYNTHETIC_DATA_ONLY=true.
 */
export function assertWearablesAllowed({
  userEmail = null,
  backendEnabled = WEARABLES_BACKEND_ENABLED,
  syntheticOnly = SYNTHETIC_DATA_ONLY,
} = {}) {
  if (!backendEnabled) {
    return {
      allowed: false,
      status: 503,
      reason: 'wearables_backend_disabled',
      message: 'Wearables backend sync is currently disabled.',
    };
  }
  if (syntheticOnly && userEmail && !isTestAccount(userEmail)) {
    return {
      allowed: false,
      status: 403,
      reason: 'synthetic_data_only',
      message: 'Wearables sync is currently restricted to synthetic test accounts.',
    };
  }
  return { allowed: true, status: 200, reason: null, message: null };
}

// ---------- OAuth 2.0 PKCE (S256) ----------

/** Generate an RFC 7636 code_verifier (43-128 chars from [A-Za-z0-9-._~]). */
export function generateCodeVerifier(length = 64) {
  if (length < 43 || length > 128) {
    throw new RangeError('PKCE code_verifier length must be between 43 and 128');
  }
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += PKCE_CHARSET[bytes[i] % PKCE_CHARSET.length];
  }
  return out;
}

/** Compute S256 code_challenge = base64url(SHA-256(code_verifier)). */
export async function computeCodeChallenge(codeVerifier) {
  if (typeof codeVerifier !== 'string' || codeVerifier.length < 43 || codeVerifier.length > 128) {
    throw new Error('Invalid PKCE code_verifier');
  }
  const data = new TextEncoder().encode(codeVerifier);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToBase64Url(new Uint8Array(digest));
}

/** Generate a cryptographically random OAuth state token. */
export function generateOAuthState(byteLength = 32) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

/** Build the Garmin OAuth 2.0 PKCE authorization URL (GET https://connect.garmin.com/oauth2Confirm). */
export function buildGarminAuthUrl({ clientId, redirectUri, state, codeChallenge }) {
  if (!clientId) throw new Error('GARMIN_CLIENT_ID is required');
  if (!codeChallenge) throw new Error('codeChallenge is required');
  const url = new URL(GARMIN_AUTH_URL);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('code_challenge', codeChallenge);
  url.searchParams.set('code_challenge_method', GARMIN_PKCE_METHOD);
  if (redirectUri) url.searchParams.set('redirect_uri', redirectUri);
  if (state) url.searchParams.set('state', state);
  return url.toString();
}

/** Encode HTTP Basic auth header for Garmin token endpoint (backend only). */
export function buildBasicAuthHeader(clientId, clientSecret) {
  if (!clientId || !clientSecret) throw new Error('GARMIN_CLIENT_ID and GARMIN_CLIENT_SECRET are required');
  const bytes = new TextEncoder().encode(`${clientId}:${clientSecret}`);
  return `Basic ${bytesToBase64(bytes)}`;
}

/**
 * Compute token expiration ISO timestamp subtracting Garmin's recommended 600s safety buffer.
 */
export function computeEffectiveExpiry(expiresInSec, nowMs = Date.now(), bufferSec = GARMIN_TOKEN_EXPIRY_BUFFER_SEC) {
  const raw = Number(expiresInSec);
  const safeSec = Number.isFinite(raw) ? Math.max(0, raw - bufferSec) : 0;
  return new Date(nowMs + safeSec * 1000).toISOString();
}

export function isTokenExpiringSoon(expiresAtIso, nowMs = Date.now()) {
  if (!expiresAtIso) return true;
  const ts = Date.parse(expiresAtIso);
  if (!Number.isFinite(ts)) return true;
  return ts <= nowMs;
}

// ---------- Server-side Garmin HTTP calls ----------

async function parseGarminResponse(res, label) {
  const text = await res.text();
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }
  if (!res.ok) {
    const code = json?.error || json?.errorCode || `HTTP_${res.status}`;
    const desc = json?.error_description || json?.message || res.statusText || 'Garmin request failed';
    const err = new Error(`Garmin ${label} failed (${res.status} ${code}): ${desc}`);
    err.status = res.status;
    err.garminError = code;
    throw err;
  }
  return json;
}

/**
 * Step 2: Exchange authorization code + PKCE code_verifier for access & refresh tokens.
 * Must run on the backend server only.
 */
export async function exchangeGarminCode({
  code,
  codeVerifier,
  redirectUri,
  clientId,
  clientSecret,
  fetchImpl = fetch,
  nowMs = Date.now(),
}) {
  if (!code) throw new Error('Authorization code is required');
  if (!codeVerifier) throw new Error('PKCE code_verifier is required');

  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: clientId,
    client_secret: clientSecret,
    code,
    code_verifier: codeVerifier,
  });
  if (redirectUri) body.set('redirect_uri', redirectUri);

  const res = await fetchImpl(GARMIN_TOKEN_URL, {
    method: 'POST',
    headers: {
      Authorization: buildBasicAuthHeader(clientId, clientSecret),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });
  const data = await parseGarminResponse(res, 'token exchange');
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    tokenType: data.token_type || 'bearer',
    scope: data.scope || '',
    jti: data.jti || null,
    expiresIn: Number(data.expires_in) || GARMIN_ACCESS_TOKEN_LIFETIME_SEC,
    refreshTokenExpiresIn: Number(data.refresh_token_expires_in) || GARMIN_REFRESH_TOKEN_LIFETIME_SEC,
    expiresAt: computeEffectiveExpiry(data.expires_in ?? GARMIN_ACCESS_TOKEN_LIFETIME_SEC, nowMs),
  };
}

/**
 * Step 3: Refresh an expired short-lived access token using the latest refresh token.
 * Garmin rotates the refresh token on every refresh — callers MUST persist the new one.
 */
export async function refreshGarminToken({
  refreshToken,
  clientId,
  clientSecret,
  fetchImpl = fetch,
  nowMs = Date.now(),
}) {
  if (!refreshToken) throw new Error('refresh_token is required');
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  });
  const res = await fetchImpl(GARMIN_TOKEN_URL, {
    method: 'POST',
    headers: {
      Authorization: buildBasicAuthHeader(clientId, clientSecret),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });
  const data = await parseGarminResponse(res, 'token refresh');
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    tokenType: data.token_type || 'bearer',
    scope: data.scope || '',
    jti: data.jti || null,
    expiresIn: Number(data.expires_in) || GARMIN_ACCESS_TOKEN_LIFETIME_SEC,
    refreshTokenExpiresIn: Number(data.refresh_token_expires_in) || GARMIN_REFRESH_TOKEN_LIFETIME_SEC,
    expiresAt: computeEffectiveExpiry(data.expires_in ?? GARMIN_ACCESS_TOKEN_LIFETIME_SEC, nowMs),
  };
}

/** Step 5: Fetch persistent Garmin API User ID. */
export async function fetchGarminUserId({ accessToken, fetchImpl = fetch }) {
  if (!accessToken) throw new Error('accessToken is required');
  const res = await fetchImpl(GARMIN_USER_ID_URL, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const data = await parseGarminResponse(res, 'user id');
  if (!data?.userId) throw new Error('Garmin user id response missing userId');
  return String(data.userId);
}

/** Step 8: Fetch user-granted Garmin permissions (e.g. ACTIVITY_EXPORT, HEALTH_EXPORT). */
export async function fetchGarminPermissions({ accessToken, fetchImpl = fetch }) {
  if (!accessToken) throw new Error('accessToken is required');
  const res = await fetchImpl(GARMIN_PERMISSIONS_URL, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const data = await parseGarminResponse(res, 'user permissions');
  return Array.isArray(data?.permissions) ? data.permissions.map(String) : [];
}

/** Step 6: Deregister user from Garmin Connect (required on Disconnect / Delete Account / withdrawal). */
export async function deregisterGarminUser({ accessToken, fetchImpl = fetch }) {
  if (!accessToken) throw new Error('accessToken is required');
  const res = await fetchImpl(GARMIN_DEREGISTER_URL, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 204 || res.status === 200) return { deregistered: true, status: res.status };
  await parseGarminResponse(res, 'deregistration');
  return { deregistered: true, status: res.status };
}

// ---------- AES-256-GCM token encryption for DeviceCredential ----------

async function importAesKey(keyBase64) {
  if (!keyBase64) throw new Error('GARMIN_TOKEN_ENC_KEY is required');
  const raw = base64ToBytes(keyBase64);
  if (raw.byteLength !== 32) throw new Error('GARMIN_TOKEN_ENC_KEY must be a 32-byte base64 key');
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function encryptOne(key, plaintext) {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(String(plaintext)),
  );
  return { ct: bytesToBase64(new Uint8Array(ct)), iv: bytesToBase64(iv) };
}

async function decryptOne(key, ctB64, ivB64) {
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(ivB64) },
    key,
    base64ToBytes(ctB64),
  );
  return new TextDecoder().decode(pt);
}

/**
 * Encrypt access & refresh tokens with distinct random 96-bit IVs (never reuses a key+IV pair).
 * Stored in DeviceCredential.{access_token_enc, refresh_token_enc, token_iv}.
 */
export async function encryptTokenPair({ accessToken, refreshToken = '', keyBase64 }) {
  const key = await importAesKey(keyBase64);
  const acc = await encryptOne(key, accessToken);
  const ref = refreshToken ? await encryptOne(key, refreshToken) : null;
  return {
    access_token_enc: acc.ct,
    refresh_token_enc: ref ? ref.ct : null,
    token_iv: ref ? `${acc.iv}.${ref.iv}` : acc.iv,
    key_version: 1,
  };
}

export async function decryptTokenPair({ access_token_enc, refresh_token_enc, token_iv, keyBase64 }) {
  if (!access_token_enc || !token_iv) throw new Error('Missing encrypted token payload');
  const key = await importAesKey(keyBase64);
  const [accIv, refIv] = String(token_iv).split('.');
  const accessToken = await decryptOne(key, access_token_enc, accIv);
  const refreshToken = refresh_token_enc && refIv ? await decryptOne(key, refresh_token_enc, refIv) : null;
  return { accessToken, refreshToken };
}

// ---------- Push webhook GPS stripping & summary normalization ----------

/**
 * Recursively strip any GPS, latitude/longitude, route, polyline, or sample fields
 * in addition to sharing.js's stripForbidden list (Counsel's strict no-GPS rule).
 */
export function stripGarminLocation(value) {
  if (Array.isArray(value)) return value.map(stripGarminLocation);
  if (!value || typeof value !== 'object') return value;
  const cleaned = stripForbidden(value);
  const out = {};
  for (const [k, v] of Object.entries(cleaned)) {
    if (FORBIDDEN_LOCATION_KEY_RE.test(k)) continue;
    out[k] = stripGarminLocation(v);
  }
  return out;
}

const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'string' ? Number(v) : v;
  return Number.isFinite(n) ? n : null;
};

function calendarDateFromSummary(summary) {
  if (summary?.calendarDate && /^\d{4}-\d{2}-\d{2}$/.test(String(summary.calendarDate))) {
    return String(summary.calendarDate);
  }
  if (summary?.startTimeInSeconds != null) {
    const off = num(summary.startTimeOffsetInSeconds) || 0;
    return new Date((Number(summary.startTimeInSeconds) + off) * 1000).toISOString().slice(0, 10);
  }
  return null;
}

/** Normalize a Garmin Activity API push summary with guaranteed GPS/location stripping. */
export function normalizeGarminActivitySummary(summary, userEmail) {
  const safe = stripGarminLocation(summary);
  return stripGarminLocation(normalizeGarminActivity(safe, userEmail));
}

/** Normalize a Garmin Health API Daily summary into DailyMetric fields (no GPS). */
export function normalizeGarminDailySummary(summary, userEmail) {
  const safe = stripGarminLocation(summary);
  const date = calendarDateFromSummary(safe);
  if (!date) throw new Error('Garmin daily summary missing calendarDate/startTimeInSeconds');
  return stripGarminLocation({
    user_email: String(userEmail).toLowerCase(),
    date,
    provider: 'garmin',
    external_id: safe.summaryId ? String(safe.summaryId) : `daily:${date}`,
    resting_hr: num(safe.restingHeartRateInBeatsPerMinute),
    stress_score: num(safe.averageStressLevel),
    body_battery: num(safe.bodyBatteryChargedValue ?? safe.bodyBatteryMostRecentValue ?? safe.bodyBatteryHighestValue),
    steps: num(safe.steps),
  });
}

/** Normalize a Garmin Health API Sleep summary into DailyMetric fields (no GPS). */
export function normalizeGarminSleepSummary(summary, userEmail) {
  const safe = stripGarminLocation(summary);
  const date = calendarDateFromSummary(safe);
  if (!date) throw new Error('Garmin sleep summary missing calendarDate/startTimeInSeconds');
  const score = safe.overallSleepScore?.value ?? safe.sleepScore;
  return stripGarminLocation({
    user_email: String(userEmail).toLowerCase(),
    date,
    provider: 'garmin',
    external_id: safe.summaryId ? String(safe.summaryId) : `sleep:${date}`,
    sleep_seconds: num(safe.durationInSeconds),
    sleep_score: num(score),
  });
}

/** Normalize a Garmin Health API HRV summary into DailyMetric fields (no GPS). */
export function normalizeGarminHrvSummary(summary, userEmail) {
  const safe = stripGarminLocation(summary);
  const date = calendarDateFromSummary(safe);
  if (!date) throw new Error('Garmin HRV summary missing calendarDate/startTimeInSeconds');
  return stripGarminLocation({
    user_email: String(userEmail).toLowerCase(),
    date,
    provider: 'garmin',
    external_id: safe.summaryId ? String(safe.summaryId) : `hrv:${date}`,
    hrv_ms: num(safe.lastNightAvg ?? safe.weeklyAvg),
  });
}

const STRICT_GPS_KEY_RE =
  /(lat|lng|lon|gps|route|polyline|coord|geo|position|trackpoint|waypoint|map)/i;

function stripStrictGpsKeys(value) {
  if (Array.isArray(value)) return value.map(stripStrictGpsKeys);
  if (!value || typeof value !== 'object') return value;
  const cleaned = stripForbidden(value);
  const out = {};
  for (const [k, v] of Object.entries(cleaned)) {
    if (STRICT_GPS_KEY_RE.test(k)) continue;
    out[k] = stripStrictGpsKeys(v);
  }
  return out;
}

const roundN = (v, d = 1) => {
  const n = num(v);
  if (n === null) return null;
  const f = 10 ** d;
  return Math.round(n * f) / f;
};

// ---------- Activity Details -> Activity matching ----------

/** Strip a trailing "-detail" (case-insensitive) from a Garmin Activity Details summaryId. */
export function stripGarminDetailSuffix(value) {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  if (!s) return null;
  const stripped = s.replace(/-detail$/i, '').trim();
  return stripped || null;
}

function firstNonEmptyId(...values) {
  for (const v of values) {
    if (v === null || v === undefined) continue;
    const s = String(v).trim();
    if (s) return s;
  }
  return null;
}

/**
 * Resolve the canonical Garmin activity id for an Activity Details push item.
 * Garmin sends summaryId like "<activityId>-detail" plus activityId (number or string).
 * Prefers activityId (top-level, then summary.activityId); otherwise strips "-detail" from summaryId.
 */
export function resolveGarminActivityDetailIds(rawDetail) {
  const raw = rawDetail && typeof rawDetail === 'object' ? rawDetail : {};
  const summary = raw.summary && typeof raw.summary === 'object' ? raw.summary : {};
  const activityId = firstNonEmptyId(raw.activityId, summary.activityId);
  const summaryId = firstNonEmptyId(raw.summaryId, summary.summaryId);
  let canonicalActivityId = null;
  if (activityId) canonicalActivityId = stripGarminDetailSuffix(activityId);
  if (!canonicalActivityId && summaryId) canonicalActivityId = stripGarminDetailSuffix(summaryId);
  return { canonicalActivityId, activityId, summaryId };
}

function garminSportKey(value) {
  if (value === null || value === undefined || value === '') return null;
  const t = String(value).toUpperCase();
  if (['RUN', 'BIKE', 'SWIM', 'STRENGTH', 'OTHER'].includes(t)) return t.toLowerCase();
  if (/RUN|TRACK|TREADMILL|TRAIL|JOG/.test(t)) return 'run';
  if (/BIK|CYCL|RIDE/.test(t)) return 'bike';
  if (/SWIM/.test(t)) return 'swim';
  if (/STRENGTH|WEIGHT|CROSSFIT|CALISTHENIC|CORE|BODY_WEIGHT/.test(t)) return 'strength';
  return 'other';
}

/** Start time (epoch ms), sport and distance of an Activity Details item, from its embedded summary. */
export function garminActivityDetailMeta(rawDetail) {
  const raw = rawDetail && typeof rawDetail === 'object' ? rawDetail : {};
  const summary = raw.summary && typeof raw.summary === 'object' ? raw.summary : raw;
  let startSec = num(summary.startTimeInSeconds ?? raw.startTimeInSeconds);
  if (startSec === null && Array.isArray(raw.samples)) {
    startSec = num(raw.samples[0]?.startTimeInSeconds);
  }
  const dist = num(summary.distanceInMeters ?? raw.distanceInMeters);
  const sportRaw = summary.activityType ?? raw.activityType ?? null;
  return {
    startMs: startSec === null ? null : startSec * 1000,
    distanceM: dist !== null && dist > 0 ? dist : null,
    sport: garminSportKey(sportRaw),
  };
}

function rowIds(row) {
  return [row?.external_id, row?.garmin_activity_id]
    .filter((v) => v !== null && v !== undefined && String(v).trim() !== '')
    .map((v) => String(v).trim());
}

function preferGarminRow(rows) {
  if (!rows.length) return null;
  const live = rows.filter((r) => r.import_status !== 'duplicate');
  const pool = live.length ? live : rows;
  return pool.find((r) => r.provider === 'garmin') || pool[0];
}

/**
 * Pure matcher: pick the existing Activity an Activity Details push belongs to.
 * candidates: Activity rows for the SAME user.
 * Order:
 *   1. external_id or garmin_activity_id == canonical activityId
 *   2. external_id or garmin_activity_id == raw summaryId
 *   3. fallback (CSV imports / earlier rows): started_at within +/-120 s AND
 *      (compatible sport OR distance within 5% when both have a distance).
 *      Rows already linked to a different Garmin activity id are skipped.
 * Returns { activity, matchType, garminActivityIdPatch } (activity null when nothing matches).
 */
export function matchActivityForGarminDetail(candidates, ids, meta = {}, { startTolSec = 120, distTolPct = 0.05 } = {}) {
  const rows = (Array.isArray(candidates) ? candidates : []).filter((r) => r && r.id);
  const canonical = ids?.canonicalActivityId ? String(ids.canonicalActivityId) : null;
  const summaryId = ids?.summaryId ? String(ids.summaryId) : null;
  const none = { activity: null, matchType: null, garminActivityIdPatch: null };

  if (canonical) {
    const hit = preferGarminRow(rows.filter((r) => rowIds(r).includes(canonical)));
    if (hit) return { activity: hit, matchType: 'canonical_id', garminActivityIdPatch: null };
  }
  if (summaryId && summaryId !== canonical) {
    const hit = preferGarminRow(rows.filter((r) => rowIds(r).includes(summaryId)));
    if (hit) return { activity: hit, matchType: 'summary_id', garminActivityIdPatch: null };
  }

  const startMs = meta?.startMs;
  if (startMs === null || startMs === undefined || !Number.isFinite(startMs)) return none;
  const scored = [];
  for (const r of rows) {
    if (r.import_status === 'duplicate') continue;
    if (!r.started_at) continue;
    const t = new Date(r.started_at).getTime();
    if (!Number.isFinite(t)) continue;
    const dt = Math.abs(t - startMs) / 1000;
    if (dt > startTolSec) continue;
    // Don't steal a row already tied to a different Garmin activity.
    const linked = r.garmin_activity_id ? stripGarminDetailSuffix(r.garmin_activity_id) : null;
    if (linked && canonical && linked !== canonical) continue;
    const ext = r.external_id ? String(r.external_id).trim() : '';
    if (/^\d+$/.test(ext) && canonical && ext !== canonical) continue;

    const rowSport = garminSportKey(r.sport);
    const sportKnown = rowSport && meta?.sport && rowSport !== 'other' && meta.sport !== 'other';
    const sportOk = !sportKnown || rowSport === meta.sport;
    const rowDist = num(r.distance_m);
    const bothDist = rowDist !== null && rowDist > 0 && meta?.distanceM;
    const distOk = bothDist ? Math.abs(rowDist - meta.distanceM) / Math.max(rowDist, meta.distanceM) <= distTolPct : false;
    if (!(sportOk || distOk)) continue;
    // Prefer garmin-provider rows, then closest start.
    scored.push({ r, dt, garmin: r.provider === 'garmin' ? 0 : 1, sportExact: sportKnown && rowSport === meta.sport ? 0 : 1 });
  }
  if (!scored.length) return none;
  scored.sort((a, b) => a.garmin - b.garmin || a.sportExact - b.sportExact || a.dt - b.dt);
  const best = scored[0].r;
  const patch = canonical && !best.garmin_activity_id ? canonical : null;
  return { activity: best, matchType: 'start_time', garminActivityIdPatch: patch };
}

/**
 * Plan an idempotent ActivityDetail upsert: update the oldest existing row for the
 * activity and report any extra duplicate rows (left untouched; never deleted here).
 */
export function planActivityDetailUpsert(existingRows) {
  const rows = (Array.isArray(existingRows) ? existingRows : []).filter((r) => r && r.id);
  const sorted = [...rows].sort((a, b) => String(a.created_date || '').localeCompare(String(b.created_date || '')));
  return { action: sorted.length ? 'update' : 'create', targetId: sorted[0]?.id || null, extraIds: sorted.slice(1).map((r) => r.id) };
}

/**
 * Normalize a Garmin Activity Details push payload into a zero-GPS ActivityDetail record
 * with non-GPS laps and downsampled time-series samples (max ~400 points).
 */
export function normalizeGarminActivityDetail(rawDetail, userEmail, { maxSamples = 400 } = {}) {
  const safe = stripStrictGpsKeys(rawDetail || {});
  const summary = safe.summary && typeof safe.summary === 'object' ? safe.summary : safe;
  // Canonical Garmin activity id: prefer activityId, else summaryId with a trailing "-detail" stripped,
  // so the detail links to the Activity stored by the activities push (external_id = activityId).
  const externalId = resolveGarminActivityDetailIds(safe).canonicalActivityId;
  if (!externalId) throw new Error('Garmin activityDetail missing summaryId/activityId');

  const activityStartSec = num(summary.startTimeInSeconds ?? safe.startTimeInSeconds);

  const rawLaps = Array.isArray(safe.laps) ? safe.laps : [];
  const laps = rawLaps.map((lap, idx) => {
    const startSec = num(lap.startTimeInSeconds);
    const relStart = startSec != null && activityStartSec != null ? Math.max(0, Math.round(startSec - activityStartSec)) : null;
    const distM = roundN(lap.totalDistanceInMeters ?? lap.distanceInMeters, 1);
    const durSec = roundN(lap.totalTimerTimeInSeconds ?? lap.durationInSeconds ?? lap.elapsedDurationInSeconds, 1);
    const speed = num(lap.averageSpeedInMetersPerSecond);
    const pace = distM && durSec && distM > 0 && durSec > 0
      ? roundN(durSec / (distM / 1000), 1)
      : (speed && speed > 0.3 ? roundN(1000 / speed, 1) : null);
    const out = { index: idx + 1 };
    if (relStart != null) out.start_sec = relStart;
    if (durSec != null) out.duration_sec = durSec;
    if (distM != null) out.distance_m = distM;
    if (pace != null) out.avg_pace_sec_per_km = pace;
    const avgHr = roundN(lap.averageHeartRateInBeatsPerMinute, 0);
    if (avgHr != null) out.avg_hr = avgHr;
    const maxHr = roundN(lap.maxHeartRateInBeatsPerMinute, 0);
    if (maxHr != null) out.max_hr = maxHr;
    const avgCad = roundN(lap.averageRunCadenceInStepsPerMinute ?? lap.averageBikeCadenceInRoundsPerMinute, 0);
    if (avgCad != null) out.avg_cadence = avgCad;
    const elevGain = roundN(lap.totalElevationGainInMeters, 1);
    if (elevGain != null) out.elevation_gain_m = elevGain;
    const elevLoss = roundN(lap.totalElevationLossInMeters, 1);
    if (elevLoss != null) out.elevation_loss_m = elevLoss;
    const avgPow = roundN(lap.averagePowerInWatts, 0);
    if (avgPow != null) out.avg_power_w = avgPow;
    const cal = roundN(lap.activeKilocalories ?? lap.calories, 0);
    if (cal != null) out.calories = cal;
    return out;
  });

  const rawSamples = Array.isArray(safe.samples) ? safe.samples : [];
  const cap = Math.max(10, Number(maxSamples) || 400);
  const step = rawSamples.length > cap ? rawSamples.length / cap : 1;
  const pickedSamples = [];
  if (rawSamples.length <= cap) {
    for (let i = 0; i < rawSamples.length; i += 1) pickedSamples.push(rawSamples[i]);
  } else {
    for (let i = 0; i < cap; i += 1) {
      const idx = i === cap - 1 ? rawSamples.length - 1 : Math.floor(i * step);
      pickedSamples.push(rawSamples[idx]);
    }
  }

  const firstSampleStart = num(rawSamples[0]?.startTimeInSeconds);
  const baseT = activityStartSec ?? firstSampleStart ?? 0;

  const samples = [];
  for (const s of pickedSamples) {
    if (!s || typeof s !== 'object') continue;
    const pt = {};
    const sampleT = num(s.startTimeInSeconds);
    const tVal = sampleT != null ? Math.max(0, Math.round(sampleT - baseT)) : num(s.timerDurationInSeconds ?? s.clockDurationInSeconds);
    if (tVal != null) pt.t = Math.round(tVal);
    const dVal = roundN(s.totalDistanceInMeters, 1);
    if (dVal != null) pt.d = dVal;
    const hrVal = roundN(s.heartRate, 0);
    if (hrVal != null) pt.hr = hrVal;
    const spd = num(s.speedMetersPerSecond);
    if (spd != null && spd > 0.3) pt.pace = roundN(1000 / spd, 1);
    const cadVal = roundN(s.stepsPerMinute ?? s.bikeCadenceInRPM, 0);
    if (cadVal != null) pt.cadence = cadVal;
    const elevVal = roundN(s.elevationInMeters, 1);
    if (elevVal != null) pt.elev = elevVal;
    const powVal = roundN(s.powerInWatts, 0);
    if (powVal != null) pt.power = powVal;
    const rawStride = num(s.strideLength);
    if (rawStride != null) pt.stride_m = roundN(rawStride > 5 ? rawStride / 100 : rawStride, 2);
    const gctVal = roundN(s.groundContactTime, 0);
    if (gctVal != null) pt.gct_ms = gctVal;
    const voVal = roundN(s.verticalOscillation, 1);
    if (voVal != null) pt.vo_cm = voVal;
    if (Object.keys(pt).length > 0) samples.push(pt);
  }

  return stripStrictGpsKeys({
    user_email: String(userEmail).toLowerCase(),
    external_id: String(externalId),
    provider: 'garmin',
    laps,
    samples,
  });
}

/** Normalize a Garmin Health API Stress Details summary into DailyMetric fields (no GPS). */
export function normalizeGarminStressSummary(summary, userEmail) {
  const safe = stripGarminLocation(summary);
  const date = calendarDateFromSummary(safe);
  if (!date) throw new Error('Garmin stress summary missing calendarDate/startTimeInSeconds');

  let stressScore = num(safe.averageStressLevel);
  if (stressScore === null && safe.timeOffsetStressLevelValues && typeof safe.timeOffsetStressLevelValues === 'object') {
    const vals = Object.values(safe.timeOffsetStressLevelValues)
      .map((v) => num(v))
      .filter((v) => v !== null && v >= 0 && v <= 100);
    if (vals.length > 0) {
      stressScore = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
    }
  }

  let bodyBattery = num(safe.bodyBatteryMostRecentValue ?? safe.bodyBatteryChargedValue);
  if (bodyBattery === null && safe.timeOffsetBodyBatteryValues && typeof safe.timeOffsetBodyBatteryValues === 'object') {
    const entries = Object.entries(safe.timeOffsetBodyBatteryValues)
      .map(([k, v]) => [Number(k), num(v)])
      .filter(([k, v]) => Number.isFinite(k) && v !== null && v >= 0 && v <= 100)
      .sort((a, b) => a[0] - b[0]);
    if (entries.length > 0) bodyBattery = entries[entries.length - 1][1];
  }

  return stripGarminLocation({
    user_email: String(userEmail).toLowerCase(),
    date,
    provider: 'garmin',
    external_id: safe.summaryId ? String(safe.summaryId) : `stress:${date}`,
    stress_score: stressScore,
    body_battery: bodyBattery,
  });
}

const KNOWN_GARMIN_PUSH_KEYS = new Set([
  'activities',
  'activityDetails',
  'dailies',
  'sleeps',
  'hrv',
  'stressDetails',
  'deregistrations',
  'userPermissionsChange',
]);

/** Extract recognized Garmin Push webhook batches from a raw JSON payload. */
export function parseGarminPushPayload(payload) {
  const p = payload && typeof payload === 'object' ? payload : {};
  const list = (k) => (Array.isArray(p[k]) ? p[k] : []);
  const unhandledKeys = Object.keys(p).filter((k) => !KNOWN_GARMIN_PUSH_KEYS.has(k));
  return {
    activities: list('activities'),
    activityDetails: list('activityDetails'),
    dailies: list('dailies'),
    sleeps: list('sleeps'),
    hrv: list('hrv'),
    stressDetails: list('stressDetails'),
    deregistrations: list('deregistrations'),
    userPermissionsChange: list('userPermissionsChange'),
    unhandledKeys,
  };
}

// ---------- Push webhook authentication (fail closed) ----------

/** Header Garmin includes on Push notifications to identify the app. */
export const GARMIN_WEBHOOK_CLIENT_ID_HEADER = 'garmin-client-id';

/** Constant-time string compare (length is not hidden). */
function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i += 1) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

/**
 * Verify the `garmin-client-id` header on a Garmin Push webhook.
 * Fails closed: rejects when the server has no GARMIN_CLIENT_ID configured,
 * when the header is missing/blank, or when it does not match exactly.
 * Returns { ok: true } or { ok: false, status, reason, error }.
 */
export function verifyGarminWebhookClientId(incomingClientId, expectedClientId) {
  if (typeof expectedClientId !== 'string' || expectedClientId.length === 0) {
    return { ok: false, status: 503, reason: 'webhook_not_configured', error: 'Garmin webhook is not configured on this environment.' };
  }
  if (typeof incomingClientId !== 'string' || incomingClientId.length === 0) {
    return { ok: false, status: 401, reason: 'missing_client_id', error: 'Missing garmin-client-id header' };
  }
  if (!constantTimeEqual(incomingClientId, expectedClientId)) {
    return { ok: false, status: 401, reason: 'mismatched_client_id', error: 'Invalid garmin-client-id header' };
  }
  return { ok: true, status: 200, reason: null, error: null };
}

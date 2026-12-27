// Unit tests for Garmin OAuth 2.0 PKCE + Push webhook helpers & privacy disclosures.
// Synthetic data only. Run: node --test src/tests/wearables/garmin-oauth-sync.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { WEARABLES_BACKEND_ENABLED, SYNTHETIC_DATA_ONLY } from '../../lib/wearables/config.js';
import {
  GARMIN_AUTH_URL,
  GARMIN_TOKEN_URL,
  GARMIN_USER_ID_URL,
  GARMIN_PERMISSIONS_URL,
  GARMIN_DEREGISTER_URL,
  GARMIN_PKCE_METHOD,
  GARMIN_TOKEN_EXPIRY_BUFFER_SEC,
  assertWearablesAllowed,
  generateCodeVerifier,
  computeCodeChallenge,
  generateOAuthState,
  buildGarminAuthUrl,
  buildBasicAuthHeader,
  computeEffectiveExpiry,
  isTokenExpiringSoon,
  exchangeGarminCode,
  refreshGarminToken,
  fetchGarminUserId,
  fetchGarminPermissions,
  deregisterGarminUser,
  encryptTokenPair,
  decryptTokenPair,
  stripGarminLocation,
  normalizeGarminActivitySummary,
  normalizeGarminDailySummary,
  normalizeGarminSleepSummary,
  normalizeGarminHrvSummary,
  parseGarminPushPayload,
} from '../../lib/wearables/garmin.js';

const TEST_KEY_B64 = Buffer.alloc(32, 7).toString('base64');

// ---------- Feature-flag & synthetic-account gating ----------

test('pilot flags enable wearables backend for SC pilot while preserving gate checks', () => {
  assert.equal(WEARABLES_BACKEND_ENABLED, true);
  assert.equal(SYNTHETIC_DATA_ONLY, false);

  const allowedPilotUser = assertWearablesAllowed({ userEmail: 'real.athlete@school.edu' });
  assert.equal(allowedPilotUser.allowed, true);

  const blockedWhenOff = assertWearablesAllowed({
    userEmail: 'runner+t7test@example.com',
    backendEnabled: false,
  });
  assert.equal(blockedWhenOff.allowed, false);
  assert.equal(blockedWhenOff.status, 503);
  assert.equal(blockedWhenOff.reason, 'wearables_backend_disabled');

  const blockedRealUserWhenSyntheticOnly = assertWearablesAllowed({
    userEmail: 'real.athlete@school.edu',
    backendEnabled: true,
    syntheticOnly: true,
  });
  assert.equal(blockedRealUserWhenSyntheticOnly.allowed, false);
  assert.equal(blockedRealUserWhenSyntheticOnly.status, 403);
  assert.equal(blockedRealUserWhenSyntheticOnly.reason, 'synthetic_data_only');

  const allowedTestUser = assertWearablesAllowed({
    userEmail: 'dan+top7test@stratagemims.com',
    backendEnabled: true,
    syntheticOnly: true,
  });
  assert.equal(allowedTestUser.allowed, true);
});

// ---------- PKCE S256 & Authorization URL ----------

test('PKCE code_verifier satisfies RFC 7636 length and charset rules', () => {
  const v = generateCodeVerifier(64);
  assert.equal(v.length, 64);
  assert.match(v, /^[A-Za-z0-9\-._~]{43,128}$/);
  assert.throws(() => generateCodeVerifier(42), RangeError);
  assert.throws(() => generateCodeVerifier(129), RangeError);
});

test('PKCE S256 code_challenge matches RFC 7636 Appendix B test vector', async () => {
  const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
  const expected = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
  const actual = await computeCodeChallenge(verifier);
  assert.equal(actual, expected);
});

test('buildGarminAuthUrl builds exact Garmin oauth2Confirm URL with S256', () => {
  const state = generateOAuthState();
  const urlStr = buildGarminAuthUrl({
    clientId: 'test-client-id',
    redirectUri: 'https://top-7.app/garmin',
    state,
    codeChallenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
  });
  const parsed = new URL(urlStr);
  assert.equal(`${parsed.origin}${parsed.pathname}`, GARMIN_AUTH_URL);
  assert.equal(parsed.searchParams.get('response_type'), 'code');
  assert.equal(parsed.searchParams.get('client_id'), 'test-client-id');
  assert.equal(parsed.searchParams.get('code_challenge_method'), GARMIN_PKCE_METHOD);
  assert.equal(parsed.searchParams.get('code_challenge'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  assert.equal(parsed.searchParams.get('redirect_uri'), 'https://top-7.app/garmin');
  assert.equal(parsed.searchParams.get('state'), state);
});

// ---------- Backend Token Exchange, Refresh, User ID, Permissions, Deregistration ----------

test('exchangeGarminCode posts form-urlencoded with Basic auth and applies 600s expiry buffer', async () => {
  let captured = null;
  const mockFetch = async (url, init) => {
    captured = { url, init };
    return new Response(
      JSON.stringify({
        access_token: 'acc_123',
        refresh_token: 'ref_456',
        token_type: 'bearer',
        expires_in: 86400,
        refresh_token_expires_in: 7775998,
        scope: 'PARTNER_WRITE PARTNER_READ CONNECT_READ CONNECT_WRITE',
        jti: 'jti-1',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  const nowMs = Date.UTC(2026, 11, 25, 12, 0, 0);
  const res = await exchangeGarminCode({
    code: 'auth_code_xyz',
    codeVerifier: 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk',
    redirectUri: 'https://top-7.app/garmin',
    clientId: 'cid',
    clientSecret: 'csec',
    fetchImpl: mockFetch,
    nowMs,
  });

  assert.equal(captured.url, GARMIN_TOKEN_URL);
  assert.equal(captured.init.method, 'POST');
  assert.equal(captured.init.headers.Authorization, buildBasicAuthHeader('cid', 'csec'));
  assert.equal(captured.init.headers['Content-Type'], 'application/x-www-form-urlencoded');
  const params = new URLSearchParams(captured.init.body);
  assert.equal(params.get('grant_type'), 'authorization_code');
  assert.equal(params.get('code'), 'auth_code_xyz');
  assert.equal(params.get('code_verifier'), 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk');
  assert.equal(params.get('redirect_uri'), 'https://top-7.app/garmin');

  assert.equal(res.accessToken, 'acc_123');
  assert.equal(res.refreshToken, 'ref_456');
  const expectedExpiry = new Date(nowMs + (86400 - GARMIN_TOKEN_EXPIRY_BUFFER_SEC) * 1000).toISOString();
  assert.equal(res.expiresAt, expectedExpiry);
  assert.equal(isTokenExpiringSoon(res.expiresAt, nowMs), false);
  assert.equal(isTokenExpiringSoon(res.expiresAt, Date.parse(expectedExpiry) + 1), true);
});

test('refreshGarminToken rotates refresh token and handles Garmin errors', async () => {
  const mockOk = async (url, init) => {
    assert.equal(url, GARMIN_TOKEN_URL);
    const params = new URLSearchParams(init.body);
    assert.equal(params.get('grant_type'), 'refresh_token');
    assert.equal(params.get('refresh_token'), 'old_ref');
    return new Response(
      JSON.stringify({ access_token: 'new_acc', refresh_token: 'new_ref', expires_in: 86400 }),
      { status: 200 },
    );
  };
  const refreshed = await refreshGarminToken({
    refreshToken: 'old_ref',
    clientId: 'cid',
    clientSecret: 'csec',
    fetchImpl: mockOk,
  });
  assert.equal(refreshed.accessToken, 'new_acc');
  assert.equal(refreshed.refreshToken, 'new_ref');

  const mockErr = async () =>
    new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'Token expired' }), { status: 400 });
  await assert.rejects(
    () => refreshGarminToken({ refreshToken: 'bad', clientId: 'cid', clientSecret: 'csec', fetchImpl: mockErr }),
    /invalid_grant/,
  );
});

test('fetchGarminUserId, fetchGarminPermissions, and deregisterGarminUser hit exact Garmin endpoints', async () => {
  const calls = [];
  const mockFetch = async (url, init) => {
    calls.push({ url, method: init.method, auth: init.headers.Authorization });
    if (url === GARMIN_USER_ID_URL) return new Response(JSON.stringify({ userId: 'garmin-uid-42' }), { status: 200 });
    if (url === GARMIN_PERMISSIONS_URL) {
      return new Response(JSON.stringify({ permissions: ['ACTIVITY_EXPORT', 'HEALTH_EXPORT'] }), { status: 200 });
    }
    if (url === GARMIN_DEREGISTER_URL) return new Response(null, { status: 204 });
    return new Response('not found', { status: 404 });
  };

  const uid = await fetchGarminUserId({ accessToken: 'tok', fetchImpl: mockFetch });
  const perms = await fetchGarminPermissions({ accessToken: 'tok', fetchImpl: mockFetch });
  const dereg = await deregisterGarminUser({ accessToken: 'tok', fetchImpl: mockFetch });

  assert.equal(uid, 'garmin-uid-42');
  assert.deepEqual(perms, ['ACTIVITY_EXPORT', 'HEALTH_EXPORT']);
  assert.equal(dereg.deregistered, true);
  assert.deepEqual(calls, [
    { url: GARMIN_USER_ID_URL, method: 'GET', auth: 'Bearer tok' },
    { url: GARMIN_PERMISSIONS_URL, method: 'GET', auth: 'Bearer tok' },
    { url: GARMIN_DEREGISTER_URL, method: 'DELETE', auth: 'Bearer tok' },
  ]);
});

// ---------- AES-256-GCM Token Encryption ----------

test('encryptTokenPair / decryptTokenPair round-trips with unique IVs and detects tampering', async () => {
  const enc = await encryptTokenPair({
    accessToken: 'secret-access-token',
    refreshToken: 'secret-refresh-token',
    keyBase64: TEST_KEY_B64,
  });
  assert.notEqual(enc.access_token_enc, 'secret-access-token');
  assert.notEqual(enc.refresh_token_enc, 'secret-refresh-token');
  const [iv1, iv2] = enc.token_iv.split('.');
  assert.ok(iv1 && iv2 && iv1 !== iv2, 'access and refresh tokens must use distinct IVs');

  const dec = await decryptTokenPair({ ...enc, keyBase64: TEST_KEY_B64 });
  assert.equal(dec.accessToken, 'secret-access-token');
  assert.equal(dec.refreshToken, 'secret-refresh-token');

  // Tampering must fail AES-GCM authentication
  const tampered = { ...enc, access_token_enc: 'AAAA' + enc.access_token_enc.slice(4) };
  await assert.rejects(() => decryptTokenPair({ ...tampered, keyBase64: TEST_KEY_B64 }));
});

// ---------- Push Webhook Parsing & Strict GPS Stripping ----------

test('stripGarminLocation and normalizers remove all GPS/location/route fields', () => {
  const rawActivity = {
    userId: 'garmin-uid-42',
    summaryId: 'act-101',
    activityType: 'RUNNING',
    activityName: 'Morning Tempo',
    startTimeInSeconds: 1766664000,
    startTimeOffsetInSeconds: -18000,
    durationInSeconds: 1800,
    distanceInMeters: 8000,
    averageHeartRateInBeatsPerMinute: 162,
    maxHeartRateInBeatsPerMinute: 178,
    averageRunCadenceInStepsPerMinute: 176,
    activeKilocalories: 540,
    totalElevationGainInMeters: 85,
    deviceName: 'Forerunner 265',
    // Forbidden location fields that must NEVER survive:
    startingLatitudeInDegree: 34.9496,
    startingLongitudeInDegree: -81.932,
    polyline: 'abc123',
    gps: { lat: 34.95, lng: -81.93 },
    route: [{ latitude: 34.95, longitude: -81.93 }],
    samples: [{ latitudeInDegree: 34.95, longitudeInDegree: -81.93 }],
  };

  const normAct = normalizeGarminActivitySummary(rawActivity, 'runner+t7test@example.com');
  assert.equal(normAct.provider, 'garmin');
  assert.equal(normAct.external_id, 'act-101');
  assert.equal(normAct.sport, 'run');
  assert.equal(normAct.distance_m, 8000);
  assert.equal(normAct.avg_hr, 162);
  const serialized = JSON.stringify(normAct);
  assert.doesNotMatch(serialized, /lat|lng|lon|gps|polyline|route|sample|34.9496|-81.932/i);

  const daily = normalizeGarminDailySummary(
    {
      summaryId: 'd-1',
      calendarDate: '2026-12-25',
      restingHeartRateInBeatsPerMinute: 48,
      averageStressLevel: 24,
      bodyBatteryMostRecentValue: 82,
      steps: 12400,
      location: 'Spartanburg, SC',
    },
    'runner+t7test@example.com',
  );
  assert.equal(daily.resting_hr, 48);
  assert.equal(daily.body_battery, 82);
  assert.equal(daily.steps, 12400);
  assert.equal('location' in daily, false);

  const sleep = normalizeGarminSleepSummary(
    { summaryId: 's-1', calendarDate: '2026-12-25', durationInSeconds: 29400, overallSleepScore: { value: 86 } },
    'runner+t7test@example.com',
  );
  assert.equal(sleep.sleep_seconds, 29400);
  assert.equal(sleep.sleep_score, 86);

  const hrv = normalizeGarminHrvSummary(
    { summaryId: 'h-1', calendarDate: '2026-12-25', lastNightAvg: 74 },
    'runner+t7test@example.com',
  );
  assert.equal(hrv.hrv_ms, 74);

  const stripped = stripGarminLocation({ ok: 1, startingLatitudeInDegree: 1, nested: { longitude: 2, keep: 'yes' } });
  assert.deepEqual(stripped, { ok: 1, nested: { keep: 'yes' } });
});

test('parseGarminPushPayload extracts all supported webhook arrays safely', () => {
  const parsed = parseGarminPushPayload({
    activities: [{ summaryId: 'a1' }],
    dailies: [{ summaryId: 'd1' }],
    sleeps: [{ summaryId: 's1' }],
    hrv: [{ summaryId: 'h1' }],
    deregistrations: [{ userId: 'u1' }],
    userPermissionsChange: [{ userId: 'u1', permissions: ['ACTIVITY_EXPORT'] }],
  });
  assert.equal(parsed.activities.length, 1);
  assert.equal(parsed.dailies.length, 1);
  assert.equal(parsed.sleeps.length, 1);
  assert.equal(parsed.hrv.length, 1);
  assert.equal(parsed.deregistrations.length, 1);
  assert.equal(parsed.userPermissionsChange.length, 1);
});

// ---------- Privacy policy AI-training disclosure check ----------

test('Privacy.jsx and HealthPrivacy.jsx explicitly state Garmin data will not be used to train AI models', () => {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
  const privacy = fs.readFileSync(path.join(root, 'pages/Privacy.jsx'), 'utf8');
  const healthPrivacy = fs.readFileSync(path.join(root, 'pages/HealthPrivacy.jsx'), 'utf8');
  assert.match(privacy, /Garmin data[\s\S]*never be used to train/i);
  assert.match(healthPrivacy, /Garmin data[\s\S]*never be used to train/i);
});

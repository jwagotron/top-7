// Unit tests for the garminWebhook garmin-client-id check (fail closed). Synthetic data only.
// Run: node --test src/tests/wearables/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  verifyGarminWebhookClientId,
  GARMIN_WEBHOOK_CLIENT_ID_HEADER,
} from '../../lib/wearables/garmin.js';
import { WEARABLES_BACKEND_ENABLED, SYNTHETIC_DATA_ONLY } from '../../lib/wearables/config.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const EXPECTED = 'synthetic-garmin-client-id';
const GARMIN_FUNCTIONS = ['garminOAuthStart', 'garminOAuthCallback', 'garminDisconnect', 'garminWebhook'];

test('pilot flags enabled: backend ON, synthetic-only OFF (SC pilot)', () => {
  assert.equal(WEARABLES_BACKEND_ENABLED, true);
  assert.equal(SYNTHETIC_DATA_ONLY, false);
});

test('webhook header name is garmin-client-id', () => {
  assert.equal(GARMIN_WEBHOOK_CLIENT_ID_HEADER, 'garmin-client-id');
});

test('missing garmin-client-id header is rejected with 401', () => {
  for (const missing of [null, undefined]) {
    const r = verifyGarminWebhookClientId(missing, EXPECTED);
    assert.equal(r.ok, false);
    assert.equal(r.status, 401);
    assert.equal(r.reason, 'missing_client_id');
  }
});

test('blank garmin-client-id header is rejected with 401', () => {
  const r = verifyGarminWebhookClientId('', EXPECTED);
  assert.equal(r.ok, false);
  assert.equal(r.status, 401);
  assert.equal(r.reason, 'missing_client_id');
});

test('wrong garmin-client-id header is rejected with 401', () => {
  for (const wrong of ['wrong-client-id', EXPECTED.toUpperCase(), EXPECTED + 'x', EXPECTED.slice(0, -1), ' ' + EXPECTED]) {
    const r = verifyGarminWebhookClientId(wrong, EXPECTED);
    assert.equal(r.ok, false, wrong);
    assert.equal(r.status, 401, wrong);
    assert.equal(r.reason, 'mismatched_client_id', wrong);
  }
});

test('unconfigured GARMIN_CLIENT_ID fails closed (never accepts any header)', () => {
  for (const expected of [undefined, null, '']) {
    for (const incoming of [null, '', 'anything']) {
      const r = verifyGarminWebhookClientId(incoming, expected);
      assert.equal(r.ok, false);
      assert.equal(r.status, 503);
      assert.equal(r.reason, 'webhook_not_configured');
    }
  }
});

test('matching garmin-client-id header passes', () => {
  const r = verifyGarminWebhookClientId(EXPECTED, EXPECTED);
  assert.equal(r.ok, true);
  assert.equal(r.status, 200);
});

test('garminWebhook entry authenticates before the feature gate, has no fail-open check, and preserves composite external_id', () => {
  const src = fs.readFileSync(path.join(ROOT, 'base44/functions/garminWebhook/entry.ts'), 'utf8');
  assert.match(src, /mergeMetricExternalId\(/);
  assert.match(src, /verifyGarminWebhookClientId\(/);
  assert.match(src, /req\.headers\.get\('garmin-client-id'\)/);
  assert.match(src, /Deno\.env\.get\('GARMIN_CLIENT_ID'\)/);
  assert.match(src, /if \(!clientIdCheck\.ok\) \{\s*return Response\.json\(\{ error: clientIdCheck\.error \}, \{ status: clientIdCheck\.status \}\)/);
  // Old fail-open condition must be gone.
  assert.doesNotMatch(src, /expectedClientId && incomingClientId &&/);
  const authAt = src.indexOf('verifyGarminWebhookClientId(\n');
  const gateAt = src.indexOf('const globalGate = assertWearablesAllowed()');
  const bodyAt = src.indexOf('await req.json()');
  assert.ok(authAt > 0 && gateAt > authAt, 'client-id check runs before the feature gate');
  assert.ok(bodyAt > authAt, 'client-id check runs before the body is read');
});

test('shared helper copies match src/lib/wearables and draft imports resolve in both layouts', () => {
  const names = ['config', 'age', 'consent', 'sharing', 'normalize', 'consentText', 'guardianEmail', 'garmin'];
  for (const dir of ['wearables-drafts/shared', 'base44/shared']) {
    for (const n of names) {
      const a = fs.readFileSync(path.join(ROOT, 'src/lib/wearables', n + '.js'), 'utf8');
      const b = fs.readFileSync(path.join(ROOT, dir, 'wearables', n + '.js'), 'utf8');
      assert.equal(b, a, dir + '/wearables/' + n + '.js drifted from src/lib/wearables');
    }
    assert.ok(fs.existsSync(path.join(ROOT, dir, 'wearablesServer.ts')), dir + '/wearablesServer.ts missing');
  }
  const importRe = /from\s+'(\.[^']+)'/g;
  for (const fn of GARMIN_FUNCTIONS) {
    const draft = path.join(ROOT, 'wearables-drafts/functions', fn, 'entry.ts');
    const src = fs.readFileSync(draft, 'utf8');
    const specs = [...src.matchAll(importRe)].map((m) => m[1]);
    assert.ok(specs.length > 0, fn + ' has relative imports');
    for (const spec of specs) {
      // Draft layout: wearables-drafts/functions/<fn>/entry.ts
      assert.ok(fs.existsSync(path.resolve(path.dirname(draft), spec)), fn + ' draft cannot resolve ' + spec);
      // Promoted layout: base44/functions/<fn>/entry.ts (same depth, resolves into base44/shared)
      const promotedDir = path.join(ROOT, 'base44/functions', fn);
      assert.ok(fs.existsSync(path.resolve(promotedDir, spec)), fn + ' promoted cannot resolve ' + spec);
    }
  }
  const ALL_PROMOTED = [
    ...GARMIN_FUNCTIONS,
    'getMyWearableStatus',
    'saveDateOfBirth',
    'recordConsent',
    'requestGuardianConsent',
    'revokeConsent',
    'getGuardianRequest',
    'confirmGuardianConsent',
    'getTeamActivities',
    'getAthleteWellness',
  ];
  for (const fn of ALL_PROMOTED) {
    const promoted = path.join(ROOT, 'base44/functions', fn, 'entry.ts');
    assert.ok(fs.existsSync(promoted), fn + ' promoted entry.ts missing');
    const src = fs.readFileSync(promoted, 'utf8');
    const specs = [...src.matchAll(importRe)].map((m) => m[1]);
    for (const spec of specs) {
      assert.ok(fs.existsSync(path.resolve(path.dirname(promoted), spec)), fn + ' promoted cannot resolve ' + spec);
    }
    if (fn !== 'garminWebhook' && fn !== 'getGuardianRequest' && fn !== 'confirmGuardianConsent') {
      assert.match(src, /base44\.auth\.me\(\)\.catch\(\(\) => null\)/, fn + ' must catch unauthenticated auth.me() to return 401');
    }
  }
});

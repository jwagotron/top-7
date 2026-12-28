import test from 'node:test';
import assert from 'node:assert/strict';

import {
  stripGarminDetailSuffix,
  resolveGarminActivityDetailIds,
  garminActivityDetailMeta,
  matchActivityForGarminDetail,
  planActivityDetailUpsert,
  normalizeGarminActivityDetail,
} from '../../lib/wearables/garmin.js';

const USER = 'athlete@example.com';
const START_SEC = 1798300800; // fixed synthetic start
const START_ISO = new Date(START_SEC * 1000).toISOString();

function detailPush(overrides = {}) {
  return {
    userId: 'garmin-user-1',
    summaryId: '25526541151-detail',
    activityId: 25526541151,
    summary: {
      activityId: 25526541151,
      activityType: 'RUNNING',
      startTimeInSeconds: START_SEC,
      distanceInMeters: 8000,
      durationInSeconds: 2400,
    },
    laps: [],
    samples: [{ startTimeInSeconds: START_SEC, heartRate: 140, totalDistanceInMeters: 0 }],
    ...overrides,
  };
}

/** In-memory stand-in for the webhook's Activity / ActivityDetail handling. */
function makeStore() {
  let seq = 0;
  const activities = [];
  const details = [];
  const id = (p) => `${p}-${++seq}`;
  return {
    activities,
    details,
    addActivity(row) {
      const r = { id: id('act'), user_email: USER, provider: 'garmin', import_status: 'imported', ...row };
      activities.push(r);
      return r;
    },
    // Mirrors garminWebhook section 3b using the same shared helpers.
    ingestDetail(raw, userEmail = USER) {
      const detail = normalizeGarminActivityDetail(raw, userEmail);
      const ids = resolveGarminActivityDetailIds(raw);
      const meta = garminActivityDetailMeta(raw);
      const mine = activities.filter((a) => a.user_email === detail.user_email);
      const match = matchActivityForGarminDetail(mine, ids, meta);
      let parent = match.activity;
      let createdActivity = false;
      if (!parent && raw?.summary?.startTimeInSeconds != null) {
        parent = this.addActivity({
          user_email: detail.user_email,
          external_id: ids.canonicalActivityId,
          garmin_activity_id: ids.canonicalActivityId,
          started_at: new Date(raw.summary.startTimeInSeconds * 1000).toISOString(),
          sport: 'run',
          detail_level: 'full',
        });
        createdActivity = true;
      }
      if (!parent) return { parent: null, createdActivity };
      if (match.garminActivityIdPatch && !parent.garmin_activity_id) parent.garmin_activity_id = match.garminActivityIdPatch;
      parent.detail_level = 'full';
      const existing = details.filter((d) => d.user_email === detail.user_email && d.activity_id === parent.id);
      const plan = planActivityDetailUpsert(existing);
      const record = { activity_id: parent.id, user_email: detail.user_email, external_id: ids.canonicalActivityId, laps: detail.laps, samples: detail.samples };
      if (plan.action === 'update') {
        Object.assign(details.find((d) => d.id === plan.targetId), record);
      } else {
        details.push({ id: id('det'), created_date: new Date(Date.now() + seq).toISOString(), ...record });
      }
      return { parent, createdActivity, matchType: match.matchType };
    },
  };
}

test('stripGarminDetailSuffix removes a trailing -detail case-insensitively only', () => {
  assert.equal(stripGarminDetailSuffix('25526541151-detail'), '25526541151');
  assert.equal(stripGarminDetailSuffix('25526541151-DETAIL'), '25526541151');
  assert.equal(stripGarminDetailSuffix('25526541151'), '25526541151');
  assert.equal(stripGarminDetailSuffix('detail-123'), 'detail-123');
  assert.equal(stripGarminDetailSuffix(null), null);
});

test('resolveGarminActivityDetailIds prefers activityId over summaryId', () => {
  const ids = resolveGarminActivityDetailIds(detailPush());
  assert.equal(ids.canonicalActivityId, '25526541151');
  assert.equal(ids.summaryId, '25526541151-detail');
});

test('resolveGarminActivityDetailIds falls back to summary.activityId, then strips -detail from summaryId', () => {
  const fromSummary = resolveGarminActivityDetailIds({ summaryId: 'x-detail', summary: { activityId: '777' } });
  assert.equal(fromSummary.canonicalActivityId, '777');
  const onlySummaryId = resolveGarminActivityDetailIds({ summaryId: '25526541151-Detail' });
  assert.equal(onlySummaryId.canonicalActivityId, '25526541151');
  const none = resolveGarminActivityDetailIds({});
  assert.equal(none.canonicalActivityId, null);
});

test('normalizeGarminActivityDetail stores the canonical activity id, not "<id>-detail"', () => {
  const d = normalizeGarminActivityDetail(detailPush(), USER);
  assert.equal(d.external_id, '25526541151');
  const d2 = normalizeGarminActivityDetail({ summaryId: '999-detail', summary: { startTimeInSeconds: START_SEC }, samples: [] }, USER);
  assert.equal(d2.external_id, '999');
});

test('"<activityId>-detail" attaches to the webhook-synced Activity with external_id "<activityId>"', () => {
  const store = makeStore();
  const synced = store.addActivity({ external_id: '25526541151', started_at: START_ISO, sport: 'run', distance_m: 8000 });
  const res = store.ingestDetail(detailPush());
  assert.equal(res.createdActivity, false);
  assert.equal(res.matchType, 'canonical_id');
  assert.equal(res.parent.id, synced.id);
  assert.equal(store.activities.length, 1);
  assert.equal(store.details.length, 1);
  assert.equal(store.details[0].activity_id, synced.id);
  assert.equal(synced.detail_level, 'full');
});

test('matches when only summaryId "<activityId>-detail" is present (no activityId)', () => {
  const store = makeStore();
  const synced = store.addActivity({ external_id: '25526541151', started_at: START_ISO, sport: 'run' });
  const raw = detailPush();
  delete raw.activityId;
  delete raw.summary.activityId;
  const res = store.ingestDetail(raw);
  assert.equal(res.parent.id, synced.id);
  assert.equal(store.activities.length, 1);
});

test('matches an Activity whose garmin_activity_id holds the canonical id', () => {
  const store = makeStore();
  const row = store.addActivity({ external_id: 'garmin-csv:abc', garmin_activity_id: '25526541151', started_at: new Date((START_SEC + 3600) * 1000).toISOString(), sport: 'run' });
  const res = store.ingestDetail(detailPush());
  assert.equal(res.parent.id, row.id);
  assert.equal(res.matchType, 'canonical_id');
});

test('step 2: matches a legacy row stored with external_id equal to the raw "<id>-detail" summaryId', () => {
  const store = makeStore();
  const legacy = store.addActivity({ external_id: '25526541151-detail', started_at: START_ISO, sport: 'run' });
  const res = store.ingestDetail(detailPush());
  assert.equal(res.parent.id, legacy.id);
  assert.equal(res.matchType, 'summary_id');
  assert.equal(store.activities.length, 1);
});

test('step 1 wins over step 2 when both the real Activity and an old "-detail" duplicate exist', () => {
  const store = makeStore();
  const real = store.addActivity({ external_id: '25526541151', started_at: START_ISO, sport: 'run' });
  store.addActivity({ external_id: '25526541151-detail', started_at: START_ISO, sport: 'run' });
  const res = store.ingestDetail(detailPush());
  assert.equal(res.parent.id, real.id);
});

test('CSV-imported Activity (garmin-csv:...) matches by started_at within +/-2 min without creating a duplicate', () => {
  const store = makeStore();
  const csv = store.addActivity({
    external_id: 'garmin-csv:2026-12-26:fartlek',
    started_at: new Date((START_SEC + 75) * 1000).toISOString(),
    sport: 'run',
    distance_m: 8100,
  });
  const res = store.ingestDetail(detailPush());
  assert.equal(res.createdActivity, false);
  assert.equal(res.matchType, 'start_time');
  assert.equal(res.parent.id, csv.id);
  assert.equal(store.activities.length, 1);
  assert.equal(csv.external_id, 'garmin-csv:2026-12-26:fartlek', 'CSV external_id is preserved');
  assert.equal(csv.garmin_activity_id, '25526541151', 'garmin_activity_id filled in when unset');
  assert.equal(store.details[0].activity_id, csv.id);
});

test('CSV fallback does not match outside +/-120 s, and then a new Activity is created with the canonical id', () => {
  const store = makeStore();
  store.addActivity({ external_id: 'garmin-csv:other', started_at: new Date((START_SEC + 121) * 1000).toISOString(), sport: 'run', distance_m: 8000 });
  const res = store.ingestDetail(detailPush());
  assert.equal(res.createdActivity, true);
  assert.equal(store.activities.length, 2);
  assert.equal(res.parent.external_id, '25526541151');
});

test('CSV fallback rejects incompatible sport unless distance is within 5%', () => {
  const ids = resolveGarminActivityDetailIds(detailPush());
  const meta = garminActivityDetailMeta(detailPush());
  const bikeFar = { id: 'b1', provider: 'garmin', sport: 'bike', started_at: START_ISO, distance_m: 30000 };
  assert.equal(matchActivityForGarminDetail([bikeFar], ids, meta).activity, null);
  const bikeSameDist = { id: 'b2', provider: 'garmin', sport: 'bike', started_at: START_ISO, distance_m: 8200 };
  assert.equal(matchActivityForGarminDetail([bikeSameDist], ids, meta).activity?.id, 'b2');
});

test('CSV fallback skips rows already linked to a different Garmin activity and other users are never passed in', () => {
  const ids = resolveGarminActivityDetailIds(detailPush());
  const meta = garminActivityDetailMeta(detailPush());
  const linked = { id: 'l1', provider: 'garmin', sport: 'run', started_at: START_ISO, external_id: 'garmin-csv:x', garmin_activity_id: '111' };
  assert.equal(matchActivityForGarminDetail([linked], ids, meta).activity, null);
  const otherNumeric = { id: 'n1', provider: 'garmin', sport: 'run', started_at: START_ISO, external_id: '222' };
  assert.equal(matchActivityForGarminDetail([otherNumeric], ids, meta).activity, null);
});

test('CSV fallback prefers the garmin row, then the closest start time', () => {
  const ids = resolveGarminActivityDetailIds(detailPush());
  const meta = garminActivityDetailMeta(detailPush());
  const rows = [
    { id: 'apple', provider: 'apple_health', sport: 'run', started_at: START_ISO },
    { id: 'g-far', provider: 'garmin', sport: 'run', started_at: new Date((START_SEC - 100) * 1000).toISOString(), external_id: 'garmin-csv:a' },
    { id: 'g-near', provider: 'garmin', sport: 'run', started_at: new Date((START_SEC + 30) * 1000).toISOString(), external_id: 'garmin-csv:b' },
  ];
  assert.equal(matchActivityForGarminDetail(rows, ids, meta).activity.id, 'g-near');
});

test('repeated webhook delivery updates the same ActivityDetail row (idempotent upsert)', () => {
  const store = makeStore();
  const synced = store.addActivity({ external_id: '25526541151', started_at: START_ISO, sport: 'run' });
  store.ingestDetail(detailPush());
  store.ingestDetail(detailPush());
  store.ingestDetail(detailPush());
  assert.equal(store.activities.length, 1);
  assert.equal(store.details.length, 1);
  assert.equal(store.details[0].activity_id, synced.id);
});

test('repeated delivery for a CSV-imported Activity stays idempotent too', () => {
  const store = makeStore();
  store.addActivity({ external_id: 'garmin-csv:zzz', started_at: START_ISO, sport: 'run', distance_m: 8000 });
  store.ingestDetail(detailPush());
  store.ingestDetail(detailPush());
  assert.equal(store.activities.length, 1);
  assert.equal(store.details.length, 1);
});

test('detail arriving before the activities push creates one Activity with canonical id; later retry reuses it', () => {
  const store = makeStore();
  const first = store.ingestDetail(detailPush());
  assert.equal(first.createdActivity, true);
  assert.equal(first.parent.external_id, '25526541151');
  const again = store.ingestDetail(detailPush());
  assert.equal(again.createdActivity, false);
  assert.equal(again.parent.id, first.parent.id);
  assert.equal(store.activities.length, 1);
  assert.equal(store.details.length, 1);
});

test('planActivityDetailUpsert creates when none exist and updates the oldest otherwise', () => {
  assert.deepEqual(planActivityDetailUpsert([]), { action: 'create', targetId: null, extraIds: [] });
  const plan = planActivityDetailUpsert([
    { id: 'd2', created_date: '2026-12-27T10:00:01Z' },
    { id: 'd1', created_date: '2026-12-27T10:00:00Z' },
  ]);
  assert.equal(plan.action, 'update');
  assert.equal(plan.targetId, 'd1');
  assert.deepEqual(plan.extraIds, ['d2']);
});

test('garminActivityDetailMeta reads start, sport and distance from the embedded summary', () => {
  const meta = garminActivityDetailMeta(detailPush());
  assert.equal(meta.startMs, START_SEC * 1000);
  assert.equal(meta.sport, 'run');
  assert.equal(meta.distanceM, 8000);
  const hiking = garminActivityDetailMeta(detailPush({ summary: { activityType: 'HIKING', startTimeInSeconds: START_SEC } }));
  assert.equal(hiking.sport, 'other');
});

// @ts-nocheck
// Garmin Connect Push Webhook Receiver (Activity API + Activity Details + Health API + Deregistration + Permissions).
// Strict guardrails:
// - Authenticates garmin-client-id header BEFORE feature gate (fails closed).
// - Checks effective COLLECT consent on every summary; logs skipped_no_consent and stores nothing if absent.
// - Strips all GPS/location/route/coordinate fields before storing anything (Counsel no-GPS rule).
// - Extracts coarse city/county from activity title only (zero GPS) for Open-Meteo historical weather.
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import {
  assertWearablesAllowed,
  parseGarminPushPayload,
  normalizeGarminActivitySummary,
  normalizeGarminActivityDetail,
  resolveGarminActivityDetailIds,
  garminActivityDetailMeta,
  matchActivityForGarminDetail,
  planActivityDetailUpsert,
  normalizeGarminDailySummary,
  normalizeGarminSleepSummary,
  normalizeGarminHrvSummary,
  normalizeGarminStressSummary,
  verifyGarminWebhookClientId,
} from '../../shared/wearables/garmin.js';
import {
  extractLocationLabelFromTitle,
  fetchHistoricalWeatherForPlace,
} from '../../shared/wearables/weather.js';
import { consentFor } from '../../shared/wearablesServer.ts';

async function findConnectionByGarminUser(svc, garminUserId) {
  if (!garminUserId) return null;
  const rows = await svc.DeviceConnection.filter(
    { provider: 'garmin', external_user_id: String(garminUserId) },
    '-created_date',
    5,
  );
  return rows[0] || null;
}

const METRIC_ID_TYPES = ['daily', 'sleep', 'hrv', 'stress'];

function mergeMetricExternalId(existingId, incomingId, metricType) {
  const parts = new Map();
  if (existingId) {
    for (const seg of String(existingId).split('|')) {
      const idx = seg.indexOf(':');
      if (idx > 0 && METRIC_ID_TYPES.includes(seg.slice(0, idx))) {
        parts.set(seg.slice(0, idx), seg.slice(idx + 1));
      } else if (seg) {
        parts.set('daily', seg);
      }
    }
  }
  if (incomingId) {
    const str = String(incomingId);
    const prefix = `${metricType}:`;
    parts.set(metricType, str.startsWith(prefix) ? str.slice(prefix.length) : str);
  }
  if (parts.size === 0) return null;
  return METRIC_ID_TYPES
    .filter((k) => parts.has(k))
    .map((k) => `${k}:${parts.get(k)}`)
    .join('|');
}

async function upsertDailyMetric(svc, metric, metricType = 'daily') {
  const existing = await svc.DailyMetric.filter(
    { user_email: metric.user_email, date: metric.date, provider: 'garmin' },
    '-created_date',
    5,
  );
  const patch = {};
  for (const [k, v] of Object.entries(metric)) {
    if (v !== null && v !== undefined) patch[k] = v;
  }
  patch.external_id = mergeMetricExternalId(existing[0]?.external_id, metric.external_id, metricType);
  if (existing[0]) {
    await svc.DailyMetric.update(existing[0].id, patch);
    return 'updated';
  }
  await svc.DailyMetric.create(patch);
  return 'created';
}

async function enrichActivityLocationAndWeather(normalized) {
  const locationLabel = extractLocationLabelFromTitle(normalized.title);
  if (!locationLabel) return normalized;
  normalized.location_label = locationLabel;
  const weather = await fetchHistoricalWeatherForPlace({
    locationLabel,
    startedAt: normalized.started_at,
    utcOffsetSec: normalized.utc_offset_sec || 0,
  });
  if (weather) normalized.weather = weather;
  return normalized;
}

Deno.serve(async (req) => {
  try {
    if (req.method !== 'POST') {
      return Response.json({ error: 'Method not allowed' }, { status: 405 });
    }

    // Authenticate the caller BEFORE the feature gate and before reading the body.
    // Fails closed: missing/blank header, mismatched header -> 401; GARMIN_CLIENT_ID unset -> 503.
    const clientIdCheck = verifyGarminWebhookClientId(
      req.headers.get('garmin-client-id'),
      Deno.env.get('GARMIN_CLIENT_ID'),
    );
    if (!clientIdCheck.ok) {
      return Response.json({ error: clientIdCheck.error }, { status: clientIdCheck.status });
    }

    const globalGate = assertWearablesAllowed();
    if (!globalGate.allowed) {
      return Response.json(
        { ok: false, skipped: true, reason: globalGate.reason },
        { status: globalGate.status },
      );
    }

    const payload = await req.json();
    const batches = parseGarminPushPayload(payload);
    const base44 = createClientFromRequest(req);
    const svc = base44.asServiceRole.entities;
    const nowIso = new Date().toISOString();

    const stats = {
      deregistrations: 0,
      permissionUpdates: 0,
      activitiesStored: 0,
      activityDetailsStored: 0,
      metricsStored: 0,
      duplicates: 0,
      skippedNoConsent: 0,
      skippedSyntheticGate: 0,
      unhandledKeys: batches.unhandledKeys.length,
    };

    // Log unhandled top-level webhook key names ONLY (no payload data) so we can verify what Garmin pushes.
    if (batches.unhandledKeys.length > 0) {
      await svc.SyncEvent.create({
        provider: 'garmin',
        event_type: 'webhook_received',
        received_at: nowIso,
        processed_at: nowIso,
        processing_status: 'success',
        payload_summary: JSON.stringify({ unhandledKeys: batches.unhandledKeys.slice(0, 30) }),
      });
    }

    // 1. Deregistration notifications (OAuth spec §7)
    for (const item of batches.deregistrations) {
      const conn = await findConnectionByGarminUser(svc, item?.userId);
      if (!conn) continue;
      const creds = await svc.DeviceCredential.filter({ user_email: conn.user_email, provider: 'garmin' }, '-created_date', 10);
      for (const c of creds) await svc.DeviceCredential.delete(c.id);
      await svc.DeviceConnection.update(conn.id, {
        status: 'disconnected',
        sync_enabled: false,
        sync_cursor: null,
        disconnected_at: nowIso,
      });
      await svc.SyncEvent.create({
        user_email: conn.user_email,
        provider: 'garmin',
        event_type: 'deregistration',
        external_id: String(item.userId),
        received_at: nowIso,
        processed_at: nowIso,
        processing_status: 'success',
      });
      stats.deregistrations += 1;
    }

    // 2. User Permission notifications (OAuth spec §9)
    for (const item of batches.userPermissionsChange) {
      const conn = await findConnectionByGarminUser(svc, item?.userId);
      if (!conn) continue;
      const perms = Array.isArray(item.permissions) ? item.permissions.map(String) : [];
      const hasUseful = perms.includes('ACTIVITY_EXPORT') || perms.includes('HEALTH_EXPORT');
      await svc.DeviceConnection.update(conn.id, {
        scopes: perms.join(','),
        sync_enabled: hasUseful && conn.status === 'connected',
      });
      await svc.SyncEvent.create({
        user_email: conn.user_email,
        provider: 'garmin',
        event_type: 'consent_changed',
        external_id: item.summaryId ? String(item.summaryId) : String(item.userId),
        received_at: nowIso,
        processed_at: nowIso,
        processing_status: 'success',
        payload_summary: JSON.stringify({ permissionsCount: perms.length }),
      });
      stats.permissionUpdates += 1;
    }

    // Helper: check user gate + effective COLLECT consent before ingesting any summary
    const consentCache = new Map();
    async function loadEligibleUser(garminUserId) {
      const conn = await findConnectionByGarminUser(svc, garminUserId);
      if (!conn || conn.status !== 'connected' || !conn.sync_enabled) return null;
      const userGate = assertWearablesAllowed({ userEmail: conn.user_email });
      if (!userGate.allowed) {
        stats.skippedSyntheticGate += 1;
        return null;
      }
      if (!consentCache.has(conn.user_email)) {
        const users = await svc.User.filter({ email: conn.user_email }, '-created_date', 1);
        const athlete = users[0];
        if (!athlete) {
          consentCache.set(conn.user_email, null);
        } else {
          consentCache.set(conn.user_email, { conn, consent: await consentFor(svc, athlete) });
        }
      }
      return consentCache.get(conn.user_email);
    }

    // 3. Activity API summaries (no GPS ever stored)
    for (const raw of batches.activities) {
      const ctx = await loadEligibleUser(raw?.userId);
      if (!ctx) continue;
      const cats = ctx.consent.collect.categories;
      if (!cats.workouts && !cats.heart_rate) {
        stats.skippedNoConsent += 1;
        await svc.SyncEvent.create({
          user_email: ctx.conn.user_email,
          provider: 'garmin',
          event_type: 'activity_import',
          external_id: raw?.summaryId ? String(raw.summaryId) : null,
          received_at: nowIso,
          processed_at: nowIso,
          processing_status: 'skipped_no_consent',
        });
        continue;
      }
      const normalized = normalizeGarminActivitySummary(raw, ctx.conn.user_email);
      if (!cats.heart_rate) {
        normalized.avg_hr = null;
        normalized.max_hr = null;
        normalized.hr_zones = null;
      }
      normalized.detail_level = normalized.detail_level || 'summary';
      await enrichActivityLocationAndWeather(normalized);
      const dupes = normalized.external_id
        ? await svc.Activity.filter({ user_email: normalized.user_email, provider: 'garmin', external_id: normalized.external_id }, '-created_date', 1)
        : [];
      if (dupes.length > 0) {
        stats.duplicates += 1;
        continue;
      }
      await svc.Activity.create(normalized);
      await svc.DeviceConnection.update(ctx.conn.id, { last_sync_at: nowIso });
      await svc.SyncEvent.create({
        user_email: normalized.user_email,
        provider: 'garmin',
        event_type: 'activity_import',
        external_id: normalized.external_id,
        received_at: nowIso,
        processed_at: nowIso,
        processing_status: 'success',
      });
      stats.activitiesStored += 1;
    }

    // 3b. Activity Details pushes (non-GPS laps + downsampled samples; zero lat/lon)
    for (const raw of batches.activityDetails) {
      const garminUid = raw?.userId ?? raw?.summary?.userId;
      const ctx = await loadEligibleUser(garminUid);
      if (!ctx) continue;
      const cats = ctx.consent.collect.categories;
      if (!cats.workouts && !cats.heart_rate) {
        stats.skippedNoConsent += 1;
        continue;
      }
      let detail;
      try {
        detail = normalizeGarminActivityDetail(raw, ctx.conn.user_email);
      } catch {
        continue;
      }
      if (!cats.heart_rate) {
        detail.laps = detail.laps.map(({ avg_hr: _a, max_hr: _m, ...rest }) => rest);
        detail.samples = detail.samples.map(({ hr: _h, ...rest }) => rest);
      }

      // Link to the matching Activity (or create from embedded summary if detail arrived first).
      // Activity Details summaryId is "<activityId>-detail"; activities pushes store external_id = activityId,
      // and CSV imports store external_id = "garmin-csv:...". Match in order:
      //   1. external_id / garmin_activity_id == canonical activityId
      //   2. external_id / garmin_activity_id == raw summaryId
      //   3. same user, started_at within +/-120 s and compatible sport (or distance within 5%)
      const ids = resolveGarminActivityDetailIds(raw);
      const meta = garminActivityDetailMeta(raw);
      const candidatesById = new Map();
      const collect = (rows) => {
        for (const row of rows || []) if (row?.id) candidatesById.set(row.id, row);
      };
      const lookupIds = [...new Set([ids.canonicalActivityId, ids.summaryId].filter(Boolean).map(String))];
      for (const lookupId of lookupIds) {
        collect(await svc.Activity.filter({ user_email: detail.user_email, external_id: lookupId }, '-created_date', 10));
        collect(await svc.Activity.filter({ user_email: detail.user_email, garmin_activity_id: lookupId }, '-created_date', 10));
      }
      let match = matchActivityForGarminDetail([...candidatesById.values()], ids, meta);
      if (!match.activity && meta.startMs != null) {
        const fromIso = new Date(meta.startMs - 120 * 1000).toISOString();
        const toIso = new Date(meta.startMs + 120 * 1000).toISOString();
        collect(await svc.Activity.filter(
          { user_email: detail.user_email, started_at: { $gte: fromIso, $lte: toIso } },
          '-started_at',
          50,
        ));
        match = matchActivityForGarminDetail([...candidatesById.values()], ids, meta);
      }
      let parentActivity = match.activity || null;
      if (!parentActivity && raw?.summary?.startTimeInSeconds != null) {
        const summaryNorm = normalizeGarminActivitySummary(raw.summary, ctx.conn.user_email);
        if (ids.canonicalActivityId) {
          summaryNorm.external_id = ids.canonicalActivityId;
          summaryNorm.garmin_activity_id = ids.canonicalActivityId;
        }
        if (!cats.heart_rate) {
          summaryNorm.avg_hr = null;
          summaryNorm.max_hr = null;
          summaryNorm.hr_zones = null;
        }
        summaryNorm.detail_level = 'full';
        if (detail.laps.length > 0 && !summaryNorm.lap_count) summaryNorm.lap_count = detail.laps.length;
        await enrichActivityLocationAndWeather(summaryNorm);
        parentActivity = await svc.Activity.create(summaryNorm);
        stats.activitiesStored += 1;
      }
      if (!parentActivity) continue;

      const existingDetails = await svc.ActivityDetail.filter(
        { user_email: detail.user_email, activity_id: parentActivity.id },
        'created_date',
        50,
      );
      const plan = planActivityDetailUpsert(existingDetails);
      const record = {
        activity_id: parentActivity.id,
        user_email: detail.user_email,
        external_id: ids.canonicalActivityId || detail.external_id,
        provider: 'garmin',
        laps: detail.laps,
        samples: detail.samples,
      };
      if (plan.action === 'update') {
        await svc.ActivityDetail.update(plan.targetId, record);
      } else {
        await svc.ActivityDetail.create(record);
      }
      const actPatch = { detail_level: 'full' };
      if (match.garminActivityIdPatch && !parentActivity.garmin_activity_id) {
        actPatch.garmin_activity_id = match.garminActivityIdPatch;
      } else if (ids.canonicalActivityId && !parentActivity.garmin_activity_id && match.matchType !== 'start_time') {
        actPatch.garmin_activity_id = ids.canonicalActivityId;
      }
      if (detail.laps.length > 0 && !parentActivity.lap_count) actPatch.lap_count = detail.laps.length;
      await svc.Activity.update(parentActivity.id, actPatch);
      await svc.DeviceConnection.update(ctx.conn.id, { last_sync_at: nowIso });
      stats.activityDetailsStored += 1;
    }

    // 4. Health API summaries (dailies, sleeps, hrv, stressDetails — no GPS)
    const healthBatches = [
      { type: 'daily', items: batches.dailies, norm: normalizeGarminDailySummary, needs: (c) => c.workouts || c.hrv || c.readiness },
      { type: 'sleep', items: batches.sleeps, norm: normalizeGarminSleepSummary, needs: (c) => c.sleep },
      { type: 'hrv', items: batches.hrv, norm: normalizeGarminHrvSummary, needs: (c) => c.hrv },
      { type: 'stress', items: batches.stressDetails, norm: normalizeGarminStressSummary, needs: (c) => c.readiness || c.workouts },
    ];
    for (const batch of healthBatches) {
      for (const raw of batch.items) {
        const ctx = await loadEligibleUser(raw?.userId);
        if (!ctx) continue;
        if (!batch.needs(ctx.consent.collect.categories)) {
          stats.skippedNoConsent += 1;
          await svc.SyncEvent.create({
            user_email: ctx.conn.user_email,
            provider: 'garmin',
            event_type: 'daily_import',
            external_id: raw?.summaryId ? String(raw.summaryId) : null,
            received_at: nowIso,
            processed_at: nowIso,
            processing_status: 'skipped_no_consent',
          });
          continue;
        }
        const metric = batch.norm(raw, ctx.conn.user_email);
        await upsertDailyMetric(svc, metric, batch.type);
        await svc.DeviceConnection.update(ctx.conn.id, { last_sync_at: nowIso });
        stats.metricsStored += 1;
      }
    }

    return Response.json({ ok: true, stats });
  } catch (error) {
    console.error('[garminWebhook] error:', error.message);
    return Response.json({ error: 'Webhook processing error.' }, { status: 500 });
  }
});

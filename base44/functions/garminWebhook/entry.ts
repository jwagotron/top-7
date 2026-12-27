// @ts-nocheck
// DRAFT — NOT DEPLOYED. Garmin Connect Push Webhook Receiver (Activity API + Health API + Deregistration + Permissions).
// Strict guardrails:
// - Blocked completely while WEARABLES_BACKEND_ENABLED === false.
// - Restricts ingestion to synthetic test accounts while SYNTHETIC_DATA_ONLY === true.
// - Checks effective COLLECT consent on every summary; logs skipped_no_consent and stores nothing if absent.
// - Strips all GPS/location/route/sample fields before storing anything (Counsel no-GPS rule).
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import {
  assertWearablesAllowed,
  parseGarminPushPayload,
  normalizeGarminActivitySummary,
  normalizeGarminDailySummary,
  normalizeGarminSleepSummary,
  normalizeGarminHrvSummary,
  verifyGarminWebhookClientId,
} from '../../shared/wearables/garmin.js';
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

function mergeMetricExternalId(existingId, incomingId, metricType) {
  const parts = new Map();
  if (existingId) {
    for (const seg of String(existingId).split('|')) {
      const idx = seg.indexOf(':');
      if (idx > 0 && ['daily', 'sleep', 'hrv'].includes(seg.slice(0, idx))) {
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
  return ['daily', 'sleep', 'hrv']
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
      metricsStored: 0,
      duplicates: 0,
      skippedNoConsent: 0,
      skippedSyntheticGate: 0,
    };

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

    // 4. Health API summaries (dailies, sleeps, hrv — no GPS)
    const healthBatches = [
      { type: 'daily', items: batches.dailies, norm: normalizeGarminDailySummary, needs: (c) => c.workouts || c.hrv || c.readiness },
      { type: 'sleep', items: batches.sleeps, norm: normalizeGarminSleepSummary, needs: (c) => c.sleep },
      { type: 'hrv', items: batches.hrv, norm: normalizeGarminHrvSummary, needs: (c) => c.hrv },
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

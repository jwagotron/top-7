// @ts-nocheck
// Apple Health / HealthKit authenticated ingest endpoint for the native Top 7 iOS app.
// Strict guardrails:
// - Authenticated athlete only (base44.auth.me()).
// - Enforces WEARABLES_BACKEND_ENABLED / SYNTHETIC_DATA_ONLY and ConsentLedger eligibility.
// - Strips all GPS/coordinate/route fields; never collects HKWorkoutRoute.
// - Batch limits: max 50 workouts and 60 dailyMetrics per request.
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { canConnectWearable } from '../../shared/wearables/consent.js';
import { assertWearablesAllowed } from '../../shared/wearables/garmin.js';
import {
  normalizeAppleHealthWorkout,
  normalizeAppleHealthActivityDetail,
  normalizeAppleHealthDailyMetric,
  stripAppleHealthGps,
} from '../../shared/wearables/appleHealth.js';
import {
  extractLocationLabelFromTitle,
  fetchHistoricalWeatherForPlace,
} from '../../shared/wearables/weather.js';
import { consentFor } from '../../shared/wearablesServer.ts';

const MAX_WORKOUTS_PER_BATCH = 50;
const MAX_DAILY_METRICS_PER_BATCH = 60;
const DEFAULT_SCOPES = 'workouts,heart_rate,running_dynamics,sleep,hrv,resting_hr';

function applyWorkoutConsentCategories(activity, categories) {
  const out = { ...activity };
  if (!categories?.heart_rate) {
    delete out.avg_hr;
    delete out.max_hr;
    delete out.hr_zones;
  }
  return out;
}

function applyDetailConsentCategories(detail, categories) {
  if (!detail) return null;
  if (categories?.heart_rate) return detail;
  return {
    ...detail,
    laps: (detail.laps || []).map(({ avg_hr, max_hr, ...rest }) => rest),
    samples: (detail.samples || []).map(({ hr, ...rest }) => rest),
  };
}

function applyDailyMetricConsentCategories(metric, categories) {
  const out = {
    user_email: metric.user_email,
    date: metric.date,
    provider: 'apple_health',
    external_id: metric.external_id,
  };
  let hasAny = false;
  if (categories?.sleep) {
    if (metric.sleep_seconds != null) { out.sleep_seconds = metric.sleep_seconds; hasAny = true; }
    if (metric.sleep_score != null) { out.sleep_score = metric.sleep_score; hasAny = true; }
  }
  if (categories?.hrv && metric.hrv_ms != null) {
    out.hrv_ms = metric.hrv_ms;
    hasAny = true;
  }
  if (categories?.heart_rate && metric.resting_hr != null) {
    out.resting_hr = metric.resting_hr;
    hasAny = true;
  }
  if (categories?.readiness && metric.readiness_score != null) {
    out.readiness_score = metric.readiness_score;
    hasAny = true;
  }
  if (categories?.workouts && metric.steps != null) {
    out.steps = metric.steps;
    hasAny = true;
  }
  return hasAny ? out : null;
}

Deno.serve(async (req) => {
  try {
    if (req.method !== 'POST') {
      return Response.json({ error: 'Method not allowed' }, { status: 405 });
    }

    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch(() => null);
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const gate = assertWearablesAllowed({ userEmail: user.email });
    if (!gate.allowed) {
      return Response.json({ error: gate.message, reason: gate.reason }, { status: gate.status });
    }

    const body = stripAppleHealthGps(await req.json().catch(() => ({})));
    const action = body?.action === 'disconnect' ? 'disconnect' : 'sync';
    const userEmail = String(user.email).toLowerCase();
    const svc = base44.asServiceRole.entities;
    const nowIso = new Date().toISOString();

    if (action === 'disconnect') {
      const conns = await svc.DeviceConnection.filter(
        { user_email: userEmail, provider: 'apple_health' },
        '-created_date',
        10,
      );
      for (const conn of conns) {
        await svc.DeviceConnection.update(conn.id, {
          status: 'disconnected',
          sync_enabled: false,
          sync_cursor: null,
          disconnected_at: nowIso,
        });
      }
      await svc.SyncEvent.create({
        user_email: userEmail,
        provider: 'apple_health',
        event_type: 'oauth_disconnect',
        received_at: nowIso,
        processed_at: nowIso,
        processing_status: 'success',
        payload_summary: JSON.stringify({ disconnectedConnections: conns.length }),
      });
      return Response.json({ ok: true, disconnected: true });
    }

    // Enforce effective COLLECT consent and pilot eligibility (matching Garmin)
    const status = await consentFor(svc, user);
    const eligibility = canConnectWearable({
      ageStatus: status.ageStatus,
      residencyState: user.residency_state,
      ledger: status.ledger,
      email: user.email,
      birthDate: user.birth_date,
    });
    if (!eligibility.allowed || !status.collect?.granted) {
      await svc.SyncEvent.create({
        user_email: userEmail,
        provider: 'apple_health',
        event_type: 'activity_import',
        received_at: nowIso,
        processed_at: nowIso,
        processing_status: 'skipped_no_consent',
        payload_summary: JSON.stringify({ reason: eligibility.reason || 'no_collect_consent' }),
      });
      return Response.json(
        { error: 'Consent and eligibility requirements not met.', reason: eligibility.reason || 'no_collect_consent' },
        { status: 403 },
      );
    }

    const rawWorkouts = Array.isArray(body?.workouts) ? body.workouts : [];
    const rawDailyMetrics = Array.isArray(body?.dailyMetrics) ? body.dailyMetrics : [];
    if (rawWorkouts.length > MAX_WORKOUTS_PER_BATCH) {
      return Response.json(
        { error: `Too many workouts in one batch (max ${MAX_WORKOUTS_PER_BATCH}).` },
        { status: 400 },
      );
    }
    if (rawDailyMetrics.length > MAX_DAILY_METRICS_PER_BATCH) {
      return Response.json(
        { error: `Too many dailyMetrics in one batch (max ${MAX_DAILY_METRICS_PER_BATCH}).` },
        { status: 400 },
      );
    }

    const anchor = typeof body?.anchor === 'string' && body.anchor.trim()
      ? body.anchor.trim().slice(0, 256)
      : null;
    const deviceModel = typeof body?.deviceModel === 'string' && body.deviceModel.trim()
      ? body.deviceModel.trim().slice(0, 80)
      : null;

    // Upsert DeviceConnection for apple_health
    const existingConns = await svc.DeviceConnection.filter(
      { user_email: userEmail, provider: 'apple_health' },
      '-created_date',
      10,
    );
    const connPatch = {
      user_email: userEmail,
      provider: 'apple_health',
      oauth_type: 'on_device',
      status: 'connected',
      sync_enabled: true,
      last_sync_at: nowIso,
      scopes: DEFAULT_SCOPES,
      disconnected_at: null,
      error_message: null,
      ...(anchor ? { sync_cursor: anchor } : {}),
    };
    if (existingConns[0]) {
      await svc.DeviceConnection.update(existingConns[0].id, connPatch);
    } else {
      await svc.DeviceConnection.create(connPatch);
    }

    const categories = status.collect.categories || {};
    const stats = {
      workoutsCreated: 0,
      workoutsUpdated: 0,
      detailsStored: 0,
      metricsCreated: 0,
      metricsUpdated: 0,
      skippedInvalid: 0,
      weatherEnriched: 0,
    };

    // Upsert workouts + details
    if (categories.workouts) {
      for (const raw of rawWorkouts) {
        try {
          const normalized = applyWorkoutConsentCategories(
            normalizeAppleHealthWorkout(
              deviceModel && !raw?.device_name && !raw?.deviceName ? { ...raw, deviceName: deviceModel } : raw,
              userEmail,
            ),
            categories,
          );

          const existing = await svc.Activity.filter(
            { user_email: userEmail, provider: 'apple_health', external_id: normalized.external_id },
            '-created_date',
            5,
          );

          // Optional zero-GPS weather enrichment when a clean coarse location_label is provided
          const locLabel = normalized.location_label || extractLocationLabelFromTitle(normalized.title);
          if (locLabel) {
            normalized.location_label = locLabel;
            if (!existing[0]?.weather) {
              const weather = await fetchHistoricalWeatherForPlace({
                locationLabel: locLabel,
                startedAt: normalized.started_at,
                utcOffsetSec: normalized.utc_offset_sec || 0,
              });
              if (weather) {
                normalized.weather = weather;
                stats.weatherEnriched += 1;
              }
            }
          }

          let savedActivity;
          if (existing[0]) {
            savedActivity = await svc.Activity.update(existing[0].id, normalized);
            stats.workoutsUpdated += 1;
          } else {
            savedActivity = await svc.Activity.create(normalized);
            stats.workoutsCreated += 1;
          }

          const hasDetailData = (Array.isArray(raw?.laps) && raw.laps.length > 0) ||
            (Array.isArray(raw?.samples) && raw.samples.length > 0);
          if (hasDetailData && savedActivity?.id) {
            const detail = applyDetailConsentCategories(
              normalizeAppleHealthActivityDetail(raw, userEmail),
              categories,
            );
            const detailPayload = { ...detail, activity_id: savedActivity.id };
            const existingDetail = await svc.ActivityDetail.filter(
              { user_email: userEmail, activity_id: savedActivity.id },
              '-created_date',
              5,
            );
            if (existingDetail[0]) {
              await svc.ActivityDetail.update(existingDetail[0].id, detailPayload);
            } else {
              await svc.ActivityDetail.create(detailPayload);
            }
            stats.detailsStored += 1;
          }
        } catch (err) {
          console.error('[ingestAppleHealth] workout skipped:', err?.message);
          stats.skippedInvalid += 1;
        }
      }
    }

    // Upsert daily metrics
    for (const rawMetric of rawDailyMetrics) {
      try {
        const normalizedMetric = normalizeAppleHealthDailyMetric(rawMetric, userEmail);
        const gatedMetric = applyDailyMetricConsentCategories(normalizedMetric, categories);
        if (!gatedMetric) continue;

        const existing = await svc.DailyMetric.filter(
          { user_email: userEmail, provider: 'apple_health', date: gatedMetric.date },
          '-created_date',
          5,
        );
        if (existing[0]) {
          await svc.DailyMetric.update(existing[0].id, gatedMetric);
          stats.metricsUpdated += 1;
        } else {
          await svc.DailyMetric.create(gatedMetric);
          stats.metricsCreated += 1;
        }
      } catch (err) {
        console.error('[ingestAppleHealth] dailyMetric skipped:', err?.message);
        stats.skippedInvalid += 1;
      }
    }

    await svc.SyncEvent.create({
      user_email: userEmail,
      provider: 'apple_health',
      event_type: rawWorkouts.length > 0 ? 'activity_import' : 'daily_import',
      received_at: nowIso,
      processed_at: nowIso,
      processing_status: 'success',
      payload_summary: JSON.stringify(stats),
    });

    return Response.json({
      ok: true,
      syncedAt: nowIso,
      stats,
    });
  } catch (error) {
    console.error('[ingestAppleHealth] error:', error?.message);
    return Response.json({ error: 'Could not sync Apple Health data.' }, { status: 500 });
  }
});

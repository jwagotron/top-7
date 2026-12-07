// @ts-nocheck
// DRAFT — NOT DEPLOYED. Server helpers shared by the wearables function drafts.
// On activation: copy to base44/shared/wearables/server.ts and copy
// src/lib/wearables/{config,age,consent,sharing,normalize,consentText}.js beside it.
import { classifyAge } from './wearables/age.js';
import { effectiveConsent, NOTICE_VERSION } from './wearables/consent.js';
import { capSharingToCollection, normalizeCategories } from './wearables/sharing.js';

export const DELETE_WITHIN_DAYS = 45;
export const BACKUP_PURGE_MONTHS = 6;

export async function loadLedger(svc, athleteEmail) {
  return svc.ConsentLedger.filter({ athlete_email: String(athleteEmail).toLowerCase() }, 'recorded_at', 1000);
}

/** Effective collect and share consent for an athlete user record. Share is capped by collect. */
export async function consentFor(svc, athlete) {
  const ageStatus = athlete.age_band === 'under_13' ? 'blocked_under_13' : classifyAge(athlete.birth_date).status;
  const ledger = await loadLedger(svc, athlete.email);
  const opts = { ageStatus, birthDate: athlete.birth_date, currentNoticeVersion: NOTICE_VERSION };
  const collect = effectiveConsent(ledger, { ...opts, kind: 'collect' });
  const share = effectiveConsent(ledger, { ...opts, kind: 'share' });
  return {
    ageStatus, ledger, collect, share,
    coachVisible: capSharingToCollection(share.categories, collect.categories),
  };
}

export function requestMeta(req) {
  return {
    ip: req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || null,
    userAgent: (req.headers.get('user-agent') || '').slice(0, 300) || null,
  };
}

/**
 * Revoke every provider token for a user and stop sync. Garmin: call the user
 * deregistration endpoint; Google: POST https://oauth2.googleapis.com/revoke.
 * Exact Garmin endpoint comes from the Garmin developer docs after program approval.
 * Then delete the encrypted DeviceCredential rows and mark connections disconnected.
 */
export async function revokeAllProviders(svc, userEmail, revokeFns = {}) {
  const creds = await svc.DeviceCredential.filter({ user_email: userEmail }, '-created_date', 50);
  const results = [];
  for (const c of creds) {
    try {
      if (revokeFns[c.provider]) await revokeFns[c.provider](c);
      results.push({ provider: c.provider, revoked: true });
    } catch (e) {
      // Still delete our copy; log for manual follow-up. Never log token values.
      console.error(`[revokeAllProviders] ${c.provider} revoke failed: ${e.message}`);
      results.push({ provider: c.provider, revoked: false });
    }
    await svc.DeviceCredential.delete(c.id);
  }
  const conns = await svc.DeviceConnection.filter({ user_email: userEmail }, '-created_date', 50);
  for (const k of conns) await svc.DeviceConnection.update(k.id, { status: 'disconnected', sync_enabled: false, disconnected_at: new Date().toISOString() });
  return results;
}

export async function queueDeletion(svc, { userEmail, userId, reason, requestedBy }) {
  const now = new Date();
  const due = new Date(now.getTime() + DELETE_WITHIN_DAYS * 86400000);
  const backup = new Date(now); backup.setMonth(backup.getMonth() + BACKUP_PURGE_MONTHS);
  return svc.DataDeletionRequest.create({
    user_email: userEmail, user_id: userId || null, reason, requested_by: requestedBy,
    scope: 'wearable_data', status: 'pending', requested_at: now.toISOString(),
    due_by: due.toISOString(), backup_purge_by: backup.toISOString(),
  });
}

export { normalizeCategories };

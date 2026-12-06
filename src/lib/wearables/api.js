/**
 * Client wrappers for the wearables backend. While WEARABLES_BACKEND_ENABLED is
 * false every call resolves in preview mode and touches nothing: no entity reads
 * or writes, no function calls, no email.
 *
 * When enabled, calls go to the server functions drafted in /wearables-drafts
 * (requestGuardianConsent, revokeConsent, getMyWearableStatus, updateSharing).
 * Consent and sharing are written only by server functions, never directly from
 * the client, so an athlete cannot mark their own consent as granted.
 */
import { base44 } from '@/api/base44Client';
import { WEARABLES_BACKEND_ENABLED } from './config.js';
import { DEFAULT_SHARING, normalizeSharing } from './sharing.js';

const PREVIEW = { previewOnly: true };

async function invoke(name, payload) {
  const res = await base44.functions.invoke(name, payload || {});
  const data = res?.data ?? res;
  if (data?.error) throw new Error(data.error);
  return data;
}

export async function getMyWearableStatus() {
  if (!WEARABLES_BACKEND_ENABLED) {
    return { ...PREVIEW, dobOnFile: null, consentRecords: [], sharing: { ...DEFAULT_SHARING }, connections: [] };
  }
  const data = await invoke('getMyWearableStatus');
  return { ...data, sharing: normalizeSharing(data.sharing) };
}

export async function saveDateOfBirth(dob) {
  if (!WEARABLES_BACKEND_ENABLED) return { ...PREVIEW, dob };
  return invoke('saveDateOfBirth', { dob });
}

export async function requestGuardianConsent({ guardianName, guardianEmail, sharing }) {
  if (!WEARABLES_BACKEND_ENABLED) return { ...PREVIEW, status: 'pending' };
  return invoke('requestGuardianConsent', { guardian_name: guardianName, guardian_email: guardianEmail, sharing: normalizeSharing(sharing) });
}

export async function revokeConsent({ reason } = {}) {
  if (!WEARABLES_BACKEND_ENABLED) return { ...PREVIEW, status: 'revoked' };
  return invoke('revokeConsent', { reason: reason || '' });
}

export async function updateSharing(sharing) {
  if (!WEARABLES_BACKEND_ENABLED) return { ...PREVIEW, sharing: normalizeSharing(sharing) };
  return invoke('updateSharing', { sharing: normalizeSharing(sharing) });
}

export async function confirmGuardianConsent({ token, guardianTypedName, decision }) {
  if (!WEARABLES_BACKEND_ENABLED) return { ...PREVIEW, status: decision === 'approve' ? 'granted' : 'declined' };
  return invoke('confirmGuardianConsent', { token, guardian_typed_name: guardianTypedName, decision });
}

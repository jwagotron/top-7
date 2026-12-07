import { base44 } from '@/api/base44Client';

const VALID = ['athlete', 'coach'];

/**
 * Persist the chosen role (user_type) on the server. Retries a couple of times
 * on transient failures and THROWS if it still cannot save, so callers can show
 * an error instead of silently continuing with a localStorage-only role
 * (which left users without a role on any other device/browser).
 */
export async function saveUserRole(role, { attempts = 3, delayMs = 600 } = {}) {
  if (!VALID.includes(role)) throw new Error(`Invalid role: ${role}`);
  let lastError;
  for (let i = 0; i < attempts; i += 1) {
    try {
      await base44.auth.updateMe({ user_type: role });
      return true;
    } catch (err) {
      lastError = err;
      if (i < attempts - 1) await new Promise((r) => setTimeout(r, delayMs * (i + 1)));
    }
  }
  throw lastError || new Error('Could not save your role');
}

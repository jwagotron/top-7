import { useEffect, useState } from 'react';

// Tracks the setup step a user still has to finish right after choosing a role.
// Only the role chooser sets it, so a user who already had a role never sees
// the chooser or the setup again. Keyed by email so another account on the
// same device never inherits it, and it expires so a stale flag can't trap anyone.
const KEY = 'top7_onboarding_pending';
const EVENT = 'app:onboarding-changed';
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const STEPS = ['coach', 'athlete'];

function read() {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function setPendingOnboarding(email, step) {
  if (!email || !STEPS.includes(step)) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ email, step, at: Date.now() }));
  } catch {
    // Storage unavailable: the user simply lands on the dashboard.
  }
  window.dispatchEvent(new Event(EVENT));
}

export function clearPendingOnboarding() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
  window.dispatchEvent(new Event(EVENT));
}

export function getPendingOnboarding(email) {
  const value = read();
  if (!value || !email || value.email !== email || !STEPS.includes(value.step)) return null;
  if (!value.at || Date.now() - value.at > MAX_AGE_MS) return null;
  return value.step;
}

export function usePendingOnboarding(email) {
  const [step, setStep] = useState(() => getPendingOnboarding(email));
  useEffect(() => {
    const sync = () => setStep(getPendingOnboarding(email));
    sync();
    window.addEventListener(EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, [email]);
  return step;
}

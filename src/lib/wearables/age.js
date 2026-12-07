/**
 * Date-of-birth age gate. Pure functions, no I/O.
 * Policy (Overlord, Dec 6 2026): minimum age 13; under-18s need recorded guardian
 * consent before any wearable connects.
 */
export const MIN_AGE = 13;
export const ADULT_AGE = 18;

const DOB_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Parse a YYYY-MM-DD string into {y, m, d}; returns null when invalid. */
export function parseDob(value) {
  if (typeof value !== 'string') return null;
  const match = DOB_RE.exec(value.trim());
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1) return null;
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (d > daysInMonth) return null;
  return { y, m, d };
}

/** Whole years of age on `today` (a Date, compared in local calendar terms). */
export function ageOn(dob, today = new Date()) {
  const ty = today.getFullYear();
  const tm = today.getMonth() + 1;
  const td = today.getDate();
  let age = ty - dob.y;
  if (tm < dob.m || (tm === dob.m && td < dob.d)) age -= 1;
  return age;
}

/**
 * Classify a date of birth.
 * @returns {{status: 'invalid'|'future'|'blocked_under_13'|'minor_needs_guardian'|'adult', age: number|null}}
 */
export function classifyAge(dobString, today = new Date()) {
  const dob = parseDob(dobString);
  if (!dob) return { status: 'invalid', age: null };
  const age = ageOn(dob, today);
  if (age < 0) return { status: 'future', age: null };
  if (age > 120) return { status: 'invalid', age: null };
  if (age < MIN_AGE) return { status: 'blocked_under_13', age };
  if (age < ADULT_AGE) return { status: 'minor_needs_guardian', age };
  return { status: 'adult', age };
}

export function isMinorStatus(status) {
  return status === 'minor_needs_guardian';
}

/** ISO date (YYYY-MM-DD) of the 18th birthday, or null. Feb 29 births -> Mar 1 in non-leap years. */
export function eighteenthBirthday(dobString) {
  const dob = parseDob(dobString);
  if (!dob) return null;
  const y = dob.y + ADULT_AGE;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  if (dob.m === 2 && dob.d === 29 && !leap) return `${y}-03-01`;
  return `${y}-${String(dob.m).padStart(2, '0')}-${String(dob.d).padStart(2, '0')}`;
}

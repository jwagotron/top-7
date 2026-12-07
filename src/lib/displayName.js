/**
 * The name Top 7 shows for a person: the display_name they chose, then the account
 * full_name, then the email. Used everywhere a user's name is shown or snapshotted.
 */
export function displayName(u) {
  if (!u) return '';
  const pick = (v) => (typeof v === 'string' ? v.trim() : '');
  return pick(u.display_name) || pick(u.full_name) || pick(u.email);
}

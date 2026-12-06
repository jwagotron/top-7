/**
 * DRAFT guardian consent email. Nothing here sends mail.
 * Sending needs a server-side mechanism (see wearables-drafts/README.md):
 * Base44 Core SendEmail from a backend function, or a transactional email
 * provider. Both are not wired, by design, until Daniel approves.
 * House style: open with the recipient's name and a comma, never "Hi".
 */
import { describeSharing } from './sharing.js';

export function buildGuardianEmail({ guardianName, athleteName, confirmUrl, sharing, expiresHours = 168 }) {
  const { shared, notShared } = describeSharing(sharing);
  const name = String(guardianName || '').trim() || 'Parent or guardian';
  const athlete = String(athleteName || '').trim() || 'your athlete';
  const days = Math.round(expiresHours / 24);
  const subject = `Top 7: please approve ${athlete}'s watch connection`;
  const lines = [
    `${name},`,
    '',
    `${athlete} asked to connect a sports watch or fitness app (such as Garmin, Fitbit or Apple Health) to Top 7, the training app their cross country coach uses.`,
    'Because they are under 18, we need your permission before any watch data is collected.',
    '',
    'If you approve, their coach will be able to see:',
    ...(shared.length ? shared.map((s) => `  - ${s}`) : ['  - Nothing yet (all sharing is off)']),
    '',
    'Not shared with the coach:',
    ...(notShared.length ? notShared.map((s) => `  - ${s}`) : ['  - (none)']),
    '',
    'You or your athlete can change these settings or withdraw permission at any time from the Device Sync page, and withdrawing stops new data from being collected.',
    '',
    `To review and approve, open this link within ${days} days:`,
    confirmUrl || '[confirmation link]',
    '',
    "If you didn't expect this email, you can ignore it. Nothing is collected unless you approve.",
    '',
    'Top 7',
    'Privacy policy: https://top-7.app/privacy',
  ];
  return { subject, body: lines.join('\n') };
}

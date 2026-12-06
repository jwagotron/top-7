/**
 * DRAFT guardian invitation email. Nothing here sends mail (see wearables-drafts/README.md).
 * The email only invites the guardian to review; consent itself is given on the
 * in-app consent screens (collect and share, separately), never by email reply.
 * House style: open with the recipient's name and a comma, never "Hi".
 */
import { OPERATOR_NAME } from './config.js';

export function buildGuardianEmail({ guardianName, athleteName, confirmUrl, expiresHours = 168 }) {
  const name = String(guardianName || '').trim() || 'Parent or guardian';
  const athlete = String(athleteName || '').trim() || 'your athlete';
  const days = Math.round(expiresHours / 24);
  const subject = `Top 7: ${athlete} asked for your permission`;
  const body = [
    `${name},`,
    '',
    `${athlete} wants to connect a sports watch or fitness app (such as Garmin or Fitbit) to Top 7, the training app their cross country coach uses.`,
    'Because they are under 18, nothing is collected from the watch unless both you and your athlete agree.',
    '',
    'On the next page you will see exactly what could be collected and choose, separately:',
    '  1. What Top 7 may collect from the watch, and',
    '  2. What, if anything, the coach may see. Nothing is shared with the coach unless you both choose it.',
    'GPS location and routes are never collected.',
    '',
    `To review, open this link within ${days} days:`,
    confirmUrl || '[review link]',
    '',
    'You can withdraw permission and ask us to delete the data at any time.',
    "If you didn't expect this email, you can ignore it. Nothing is collected unless you approve.",
    '',
    `${OPERATOR_NAME} (Top 7)`,
    'Privacy policy: https://top-7.app/privacy',
    'Consumer Health Data Privacy Policy: https://top-7.app/health-privacy',
  ].join('\n');
  return { subject, body };
}

/**
 * DRAFT guardian invitation email. Nothing here sends mail (see wearables-drafts/README.md).
 * The email only invites the guardian to review; consent itself is given on the
 * in-app consent screens (collect and share, separately), never by email reply.
 * Includes a dedicated one-tap withdrawal link (Counsel memo §2.3).
 * House style: open with the recipient's name and a comma, never "Hi".
 */
import { OPERATOR_NAME, OPERATOR_ADDRESS, OPERATOR_CONTACT_EMAIL } from './config.js';

export function buildGuardianEmail({
  guardianName,
  athleteName,
  confirmUrl,
  withdrawUrl,
  rosterCodeHint = '',
  expiresHours = 168,
}) {
  const name = String(guardianName || '').trim() || 'Parent or guardian';
  const athlete = String(athleteName || '').trim() || 'your athlete';
  const days = Math.round(expiresHours / 24);
  const derivedWithdrawUrl = withdrawUrl || (confirmUrl ? `${confirmUrl}${confirmUrl.includes('?') ? '&' : '?'}mode=withdraw` : '[one-tap withdrawal link]');
  const subject = `Top 7: ${athlete} asked for your permission`;
  const body = [
    `${name},`,
    '',
    `${athlete} wants to connect a sports watch or fitness app (such as Garmin Connect, Fitbit / Google Health, Apple Health, or Android Health Connect) to Top 7, the training app their cross country coach uses.`,
    'Because they are under 18, nothing is collected from the watch unless both you and your athlete agree.',
    '',
    'On the review page you will see exactly what could be collected, verify your athlete’s team roster code, and choose separately:',
    '  1. What Top 7 may collect from the watch,',
    '  2. What, if anything, the coach may see. Nothing is shared with the coach unless you both choose it, and',
    '  3. Accept the Top 7 Terms of Use on behalf of your athlete.',
    'GPS location and routes are never collected.',
    ...(rosterCodeHint ? ['', `Have your athlete’s team roster code ready (hint: ends in ${String(rosterCodeHint).slice(-4)}).`,] : []),
    '',
    `To review and choose, open this link within ${days} days:`,
    confirmUrl || '[review link]',
    '',
    'One-tap withdrawal (anytime):',
    'Open this one-tap link at any time to withdraw. Withdrawing immediately stops coach sharing and marks connected watch services for immediate disconnection and token revocation.',
    'Permanent deletion of previously synced health data is optional: you can tick the deletion checkbox on that page when you withdraw, or send a separate deletion request. Deletion is completed within 45 days, and backups are purged within 6 months.',
    derivedWithdrawUrl,
    '',
    "If you didn't expect this email, you can ignore it. Nothing is collected unless you approve.",
    '',
    `${OPERATOR_NAME} (Top 7) — ${OPERATOR_ADDRESS}`,
    `Questions or support: ${OPERATOR_CONTACT_EMAIL}`,
    'Privacy Policy: https://top-7.app/privacy',
    'Consumer Health Data Privacy Policy: https://top-7.app/health-privacy',
    'Terms of Use: https://top-7.app/terms',
  ].join('\n');
  return { subject, body, withdrawUrl: derivedWithdrawUrl };
}
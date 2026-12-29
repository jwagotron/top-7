import { base44 } from '@/api/base44Client';

/**
 * Report / block support for App Store Guideline 1.2 (user-generated content).
 *
 * No new entities: safety records are stored as CoachMessage rows that the user
 * sends to themselves, marked with a reserved subject prefix. CoachMessage
 * row-level security already lets a user create rows where sender_email is their
 * own email and read rows where they are the sender or the recipient, so a
 * self-addressed record is private to its owner (and admins).
 *
 *   [[T7-BLOCK]]          body = JSON { blocked_email, blocked_name, blocked_at }
 *   [[T7-REPORT]]         body = JSON { content_type, content_id, reported_user_email, ... }
 *   [[T7-REPORT-NOTICE]]  copy delivered to the reporter's coach (when the coach is not the reported user)
 *
 * These rows are hidden from every normal message list.
 */

export const BLOCK_SUBJECT = '[[T7-BLOCK]]';
export const REPORT_SUBJECT = '[[T7-REPORT]]';
export const REPORT_NOTICE_SUBJECT = '[[T7-REPORT-NOTICE]]';
const PREFIX = '[[T7-';

export const REPORT_REASONS = [
  { value: 'harassment', label: 'Harassment or bullying' },
  { value: 'offensive', label: 'Offensive or inappropriate content' },
  { value: 'safety', label: 'Safety concern' },
  { value: 'spam', label: 'Spam or unwanted messages' },
  { value: 'other', label: 'Something else' },
];

export function isSafetyRecord(msg) {
  return typeof msg?.subject === 'string' && msg.subject.startsWith(PREFIX);
}

export function parseSafetyBody(msg) {
  try {
    const v = JSON.parse(msg?.body || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

const norm = (e) => String(e || '').trim().toLowerCase();

/** Load the signed-in user's own safety records (blocks + reports they filed). */
export async function loadMySafetyRecords(userEmail) {
  if (!userEmail) return [];
  const rows = await base44.entities.CoachMessage.filter({ sender_email: userEmail }, '-created_date', 500);
  return (rows || []).filter((m) => isSafetyRecord(m) && norm(m.recipient_email) === norm(userEmail));
}

export function blockedEmailsFrom(records) {
  return new Set(
    (records || [])
      .filter((m) => m.subject === BLOCK_SUBJECT)
      .map((m) => norm(parseSafetyBody(m).blocked_email))
      .filter(Boolean)
  );
}

export function blockRecordsFrom(records) {
  return (records || []).filter((m) => m.subject === BLOCK_SUBJECT);
}

/** The other person in a message, from the signed-in user's point of view. */
export function otherParty(msg, userEmail) {
  if (!msg) return '';
  return norm(msg.sender_email) === norm(userEmail) ? msg.recipient_email : msg.sender_email;
}

export function isHiddenByBlock(msg, userEmail, blocked) {
  if (!blocked || blocked.size === 0) return false;
  return blocked.has(norm(otherParty(msg, userEmail)));
}

// Basic objectionable-language filter applied before a message or comment is posted.
// Deliberately short; reports and blocks cover everything else.
const BLOCKED_TERMS = [
  'fuck', 'shit', 'bitch', 'asshole', 'bastard', 'dick', 'cunt', 'slut', 'whore',
  'faggot', 'fag', 'nigger', 'nigga', 'retard', 'kys', 'kill yourself',
];
const TERM_RE = new RegExp(
  '\\b(' + BLOCKED_TERMS.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')).join('|') + ')\\b',
  'i'
);

export function containsObjectionableLanguage(text) {
  return TERM_RE.test(String(text || ''));
}

export const OBJECTIONABLE_MESSAGE =
  'This contains language that is not allowed on Top 7. Please edit it and try again.';

async function findMyCoaches(userEmail) {
  try {
    const memberships = await base44.entities.TeamMembership.filter({ athlete_email: userEmail, status: 'active' });
    return [...new Set((memberships || []).map((m) => m.coach_email).filter(Boolean))];
  } catch {
    return [];
  }
}

export async function blockUser({ user, blockedEmail, blockedName }) {
  if (!user?.email || !blockedEmail) throw new Error('Missing user');
  if (norm(user.email) === norm(blockedEmail)) throw new Error('You cannot block yourself');
  const existing = await loadMySafetyRecords(user.email);
  if (blockedEmailsFrom(existing).has(norm(blockedEmail))) return null;
  return base44.entities.CoachMessage.create({
    sender_email: user.email,
    sender_name: 'Top 7 Safety',
    recipient_email: user.email,
    subject: BLOCK_SUBJECT,
    body: JSON.stringify({
      blocked_email: blockedEmail,
      blocked_name: blockedName || blockedEmail,
      blocked_at: new Date().toISOString(),
    }),
    read: true,
  });
}

export async function unblockUser(blockRecordId) {
  return base44.entities.CoachMessage.delete(blockRecordId);
}

/**
 * Save a content report and notify the reporter's coach in-app when appropriate.
 * Returns { report, notifiedCoaches }.
 */
export async function reportContent({ user, role, contentType, contentId, reportedUserEmail, reportedUserName, reason, details, snapshot }) {
  if (!user?.email) throw new Error('Not signed in');
  const reportedAt = new Date().toISOString();
  const payload = {
    reporter_email: user.email,
    reporter_role: role || null,
    content_type: contentType,
    content_id: contentId,
    reported_user_email: reportedUserEmail || null,
    reported_user_name: reportedUserName || null,
    reason,
    details: details || '',
    snapshot: String(snapshot || '').slice(0, 500),
    reported_at: reportedAt,
    status: 'open',
  };
  const report = await base44.entities.CoachMessage.create({
    sender_email: user.email,
    sender_name: 'Top 7 Safety',
    recipient_email: user.email,
    subject: REPORT_SUBJECT,
    body: JSON.stringify(payload),
    read: true,
  });

  let notifiedCoaches = 0;
  if (role !== 'coach') {
    const coaches = await findMyCoaches(user.email);
    for (const coach of coaches) {
      if (norm(coach) === norm(reportedUserEmail) || norm(coach) === norm(user.email)) continue;
      try {
        await base44.entities.CoachMessage.create({
          sender_email: user.email,
          sender_name: 'Top 7 Safety',
          recipient_email: coach,
          subject: REPORT_NOTICE_SUBJECT,
          body: JSON.stringify({ ...payload, report_id: report?.id || null }),
          read: false,
        });
        notifiedCoaches += 1;
      } catch {
        // The report itself is saved; a failed coach notice must not fail the report.
      }
    }
  }
  return { report, notifiedCoaches };
}

/** Reports a coach or admin should review (notices sent to them, plus admins' view of all reports). */
export async function loadReportsForReview(user) {
  if (!user?.email) return [];
  const rows = await base44.entities.CoachMessage.list('-created_date', 500);
  return (rows || []).filter((m) => {
    if (m.subject === REPORT_NOTICE_SUBJECT) return norm(m.recipient_email) === norm(user.email);
    if (m.subject === REPORT_SUBJECT) return user.role === 'admin' || norm(m.sender_email) === norm(user.email);
    return false;
  });
}

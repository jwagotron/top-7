/**
 * Pure helpers for coach-athlete link invitations and athlete acceptance.
 * Coaches can invite athletes (creating a pending AthleteInvitation), but a
 * CoachAthleteRelationship is ONLY created after the invited athlete explicitly
 * accepts via the respondToCoachInvite server function.
 */

export const VALID_INVITE_DECISIONS = ['accept', 'decline'];

export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

/** Filter pending invitations addressed to the signed-in athlete. */
export function pendingInvitesForAthlete(invitations = [], athleteEmail) {
  const target = normalizeEmail(athleteEmail);
  if (!target) return [];
  return invitations.filter(
    (inv) =>
      inv &&
      inv.status === 'pending' &&
      normalizeEmail(inv.athlete_email) === target &&
      normalizeEmail(inv.coach_email) !== target
  );
}

/**
 * Validate an athlete's response to a coach invitation before applying it.
 * Used both in client UX and mirrored in base44/functions/respondToCoachInvite/entry.ts.
 */
export function validateCoachInviteResponse({ invitation, actorEmail, decision }) {
  if (!invitation) return { ok: false, status: 404, error: 'Invitation not found.' };
  if (!VALID_INVITE_DECISIONS.includes(decision)) {
    return { ok: false, status: 400, error: 'Decision must be accept or decline.' };
  }
  const actor = normalizeEmail(actorEmail);
  if (!actor) return { ok: false, status: 401, error: 'Sign in required.' };
  if (normalizeEmail(invitation.athlete_email) !== actor) {
    return { ok: false, status: 403, error: 'Only the invited athlete can respond to this invitation.' };
  }
  if (invitation.status !== 'pending') {
    return { ok: false, status: 409, error: `This invitation is already ${invitation.status}.` };
  }
  return { ok: true, status: 200, error: null };
}

/**
 * Compute the new AthleteInvitation patch and optional CoachAthleteRelationship record
 * when an athlete accepts or declines a coach invitation.
 */
export function buildCoachInviteTransition({
  invitation,
  athleteDisplayName,
  decision,
  existingRelationships = [],
  now = new Date(),
}) {
  const iso = now.toISOString();
  if (decision === 'decline') {
    return {
      invitationPatch: { status: 'canceled' },
      relationshipToCreate: null,
      alreadyLinked: false,
    };
  }
  const coachEmail = normalizeEmail(invitation.coach_email);
  const athleteEmail = normalizeEmail(invitation.athlete_email);
  const alreadyLinked = existingRelationships.some(
    (r) =>
      r &&
      r.status === 'active' &&
      normalizeEmail(r.coach_email) === coachEmail &&
      normalizeEmail(r.athlete_email) === athleteEmail
  );
  return {
    invitationPatch: { status: 'accepted', accepted_at: iso },
    alreadyLinked,
    relationshipToCreate: alreadyLinked
      ? null
      : {
          coach_email: coachEmail,
          athlete_email: athleteEmail,
          athlete_name: String(athleteDisplayName || invitation.athlete_name || athleteEmail).trim(),
          status: 'active',
          start_date: iso.split('T')[0],
        },
  };
}

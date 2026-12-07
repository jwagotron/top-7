import { base44 } from '@/api/base44Client';

/**
 * Work out who should be able to read a workout comment besides its author:
 * the athlete the workout belongs to and that athlete's coach(es).
 * Stored on the comment at creation (athlete_email, coach_emails) because
 * row-level security rules cannot join across entities.
 * Never throws: on any failure the comment is created author-only, as before.
 */
export async function resolveCommentParticipants(workoutId, user, role) {
  const out = {};
  try {
    const planned = await base44.entities.PlannedWorkout.filter({ id: workoutId });
    const pw = planned?.[0];
    if (pw) {
      if (pw.assigned_to && typeof pw.assigned_to === 'string') out.athlete_email = pw.assigned_to;
      if (pw.created_by) out.coach_emails = [pw.created_by];
      if (!out.athlete_email && role === 'athlete') out.athlete_email = user?.email;
      return out;
    }
  } catch {
    // fall through
  }
  try {
    // A run the athlete logged themselves: the athlete is the commenter (or the owner).
    if (role === 'athlete' && user?.email) {
      out.athlete_email = user.email;
      const memberships = await base44.entities.TeamMembership.filter({ athlete_email: user.email, status: 'active' });
      const coaches = [...new Set((memberships || []).map((m) => m.coach_email).filter(Boolean))];
      if (coaches.length) out.coach_emails = coaches;
    }
  } catch {
    // author-only fallback
  }
  return out;
}

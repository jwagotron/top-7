import { base44 } from '@/api/base44Client';

// Workout ids whose completion is being saved right now. A double tap (or two
// buttons for the same workout) fires before React re-renders the disabled
// button, so the guard has to be synchronous and shared across components.
const inFlight = new Set();

/** Returns false if a completion for this workout is already being saved. */
export function beginCompletion(workoutId) {
  if (!workoutId || inFlight.has(workoutId)) return false;
  inFlight.add(workoutId);
  return true;
}

export function endCompletion(workoutId) {
  inFlight.delete(workoutId);
}

export function isCompletionInFlight(workoutId) {
  return inFlight.has(workoutId);
}

/**
 * Looks up the athlete's existing completion record for a planned workout on the
 * server, so a stale cache never leads to a second record being created.
 */
export async function findExistingCompletion(athleteEmail, plannedWorkoutId) {
  if (!athleteEmail || !plannedWorkoutId) return null;
  try {
    const rows = await base44.entities.WorkoutCompletion.filter(
      { athlete_email: athleteEmail, planned_workout_id: plannedWorkoutId },
      '-completed_at',
      5,
    );
    return rows?.[0] || null;
  } catch {
    return null;
  }
}

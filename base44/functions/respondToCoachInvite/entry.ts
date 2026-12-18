import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';

/**
 * Athlete-only: accept or decline a pending AthleteInvitation from a coach.
 * Creates the active CoachAthleteRelationship via service role ONLY when the
 * invited athlete explicitly accepts, enabling CoachAthleteRelationship.create
 * RLS to be locked to admin-only at release time.
 */
Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch(() => null);
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const invitation_id = body?.invitation_id;
    const decision = body?.decision;

    if (!invitation_id || !['accept', 'decline'].includes(decision)) {
      return Response.json(
        { error: 'invitation_id and decision ("accept" | "decline") are required' },
        { status: 400 }
      );
    }

    const invites = await base44.asServiceRole.entities.AthleteInvitation.filter({ id: invitation_id });
    if (!invites.length) {
      return Response.json({ error: 'Invitation not found' }, { status: 404 });
    }

    const inv = invites[0];
    const actorEmail = String(user.email || '').trim().toLowerCase();
    const invAthleteEmail = String(inv.athlete_email || '').trim().toLowerCase();
    const invCoachEmail = String(inv.coach_email || '').trim().toLowerCase();

    if (actorEmail !== invAthleteEmail) {
      return Response.json(
        { error: 'Only the invited athlete can respond to this invitation' },
        { status: 403 }
      );
    }

    if (inv.status !== 'pending') {
      return Response.json(
        { error: `Invitation is already ${inv.status}` },
        { status: 409 }
      );
    }

    if (decision === 'decline') {
      await base44.asServiceRole.entities.AthleteInvitation.update(invitation_id, {
        status: 'canceled',
      });
      return Response.json({ success: true, status: 'canceled' });
    }

    const now = new Date();
    const existing = await base44.asServiceRole.entities.CoachAthleteRelationship.filter({
      coach_email: invCoachEmail,
      athlete_email: invAthleteEmail,
      status: 'active',
    });

    let relationshipId = existing[0]?.id || null;
    if (!relationshipId) {
      const athleteName = String(
        user.display_name || user.full_name || inv.athlete_name || actorEmail
      ).trim();
      const created = await base44.asServiceRole.entities.CoachAthleteRelationship.create({
        coach_email: invCoachEmail,
        athlete_email: invAthleteEmail,
        athlete_name: athleteName,
        status: 'active',
        start_date: now.toISOString().split('T')[0],
      });
      relationshipId = created?.id || null;
    }

    await base44.asServiceRole.entities.AthleteInvitation.update(invitation_id, {
      status: 'accepted',
      accepted_at: now.toISOString(),
    });

    return Response.json({
      success: true,
      status: 'accepted',
      relationship_id: relationshipId,
    });
  } catch (err) {
    return Response.json({ error: err?.message || 'Server error' }, { status: 500 });
  }
});

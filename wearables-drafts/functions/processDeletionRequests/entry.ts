// @ts-nocheck
// DRAFT — NOT DEPLOYED. Scheduled daily (Base44 workflow/cron). Admin-only when called by hand.
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { revokeAllProviders } from '../../shared/wearablesServer.ts';

/**
 * Completes pending DataDeletionRequests well before due_by (45 days): revokes tokens,
 * deletes Activity (device-sourced), DailyMetric and SyncEvent rows for the user.
 * The ConsentLedger is KEPT (about 3 years, as proof of consent and withdrawal) per memo.
 * Backups: Base44 manages platform backups; written confirmation of the backup
 * retention window is still needed to promise the 6-month purge (README open item).
 */
Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch(() => null);
    if (user && user.role !== 'admin') return Response.json({ error: 'Forbidden' }, { status: 403 });
    const svc = base44.asServiceRole.entities;
    const pending = await svc.DataDeletionRequest.filter({ status: 'pending' }, 'requested_at', 50);
    let done = 0;
    for (const r of pending) {
      try {
        await revokeAllProviders(svc, r.user_email, {});
        for (const name of ['Activity', 'DailyMetric', 'SyncEvent']) {
          let batch;
          do {
            batch = await svc[name].filter({ user_email: r.user_email }, '-created_date', 200);
            for (const row of batch) {
              if (name === 'Activity' && row.provider === 'manual') continue; // hand-logged workouts are not wearable data
              await svc[name].delete(row.id);
            }
          } while (batch.length === 200 && batch.some((x) => x.provider !== 'manual'));
        }
        await svc.DataDeletionRequest.update(r.id, { status: 'completed', completed_at: new Date().toISOString() });
        done += 1;
      } catch (e) {
        console.error(`[processDeletionRequests] request ${r.id} failed: ${e.message}`);
        await svc.DataDeletionRequest.update(r.id, { last_error: String(e.message).slice(0, 300) });
      }
    }
    return Response.json({ processed: done, pending: pending.length - done });
  } catch (error) {
    console.error('[processDeletionRequests] error:', error.message);
    return Response.json({ error: 'Deletion run failed.' }, { status: 500 });
  }
});

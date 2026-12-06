# wearables-drafts (NOT DEPLOYED)

Server-function drafts for the wearables foundation. They live **outside**
`base44/functions/` on purpose: Base44 applies files saved under `base44/` to the
platform, and these functions depend on entities that don't exist yet
(see /home/box/top7/proposed-entities/README.md on the agent box, mirrored in the report).

## Functions
| Function | Who calls it | What it does |
|---|---|---|
| getMyWearableStatus | athlete | Own age status, guardian consent state, sharing, connections (no tokens). |
| saveDateOfBirth | athlete | Neutral age screen. Stores DOB for 13+; only `age_band: under_13` for under-13s. Set once. |
| requestGuardianConsent | athlete 13–17 | Creates pending ConsentRecord (token hash only, 7-day expiry, max 3/day, supersedes old link) and emails the guardian. **Email sending not wired.** |
| confirmGuardianConsent | guardian (public) | Approve (typed name required) or decline via token. Single use. |
| revokeConsent | athlete | Revokes consent, disconnects devices, turns off coach sharing; Phase 2 adds upstream token revocation. |
| updateSharing | athlete | Writes the five sharing flags + an audit SyncEvent. |
| getTeamActivities | coach/admin | getTeamCompletions pattern: active TeamMembership check, then per-athlete sharing filter. |
| getAthleteWellness | coach/admin | One athlete's DailyMetric, opt-in categories only. |

Shared logic: the pure modules in `src/lib/wearables/` are written to run in Deno too.
At activation copy them to `base44/shared/wearables/` (Base44 convention for code shared
between functions) — the drafts already import from `../../shared/wearables/*.js`.

## Guardian email: what's needed to send
Nothing sends today. `requestGuardianConsent` calls `sendGuardianEmail()`, which throws.
To turn it on, pick one (decision for Overlord/Daniel):
1. **Base44 Core `SendEmail`** from the backend function (this app's core integrations
   are backend-only). Need to confirm: sender address/domain, whether it can email
   people who aren't app users, deliverability, and any credit cost.
2. **Transactional provider** (Postmark/SendGrid/Resend): API key in Base44 Secrets,
   SPF/DKIM on the sending domain. **May cost money → Daniel's yes.**
Either way: never log the token or full email body; one link at a time; 7-day expiry.
The email text is in `src/lib/wearables/guardianEmail.js` (opens with the guardian's
name and a comma).

The guardian landing page `src/pages/GuardianConfirm.jsx` exists but is **not routed**:
add `<Route path="/guardian-confirm" element={<GuardianConfirm />} />` (public) in
`src/App.jsx` after the p0-fixes branch merges, to avoid a merge conflict.

## deleteMyAccount extension (notes, not applied)
`base44/functions/deleteMyAccount/entry.ts` already deletes Activity, DeviceConnection
and GarminSyncEvent by `user_email`. When the proposed entities go live, add — BEFORE
deleting DeviceConnection:
1. For each `DeviceCredential` of the user: call the provider's deregistration/revoke
   endpoint (Garmin user deregistration; Google OAuth token revoke), then delete the row.
   Continue on upstream failure but record it (we must still delete our copy).
2. `deleteRecords('DeviceCredential', { user_email: email })`
3. `deleteRecords('DailyMetric', { user_email: email })`
4. `deleteRecords('SyncEvent', { user_email: email })`
5. `deleteRecords('ConsentRecord', { athlete_email: email })` — decide with legal review
   whether a minimal consent audit (dates, version, no token) must be retained instead.
6. Private files referenced by `Activity.route_file_uri` / `SyncEvent.payload_file_uri`.
7. Note: the function filters by `user_email` exactly; new ingestion stores emails
   lowercase, so also match lowercase.
The User row is still deleted last.

## Guardrails in force
- `WEARABLES_BACKEND_ENABLED = false` (src/lib/wearables/config.js): UI is preview-only.
- `MINORS_LEGAL_HOLD = true`: no real minor can connect until Daniel's legal review;
  test accounts (`+t7test@` or `@example.com`) only, with synthetic data.

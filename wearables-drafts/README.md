# Wearables server drafts (NOT deployed)

Branch `wearables-foundation`. These files sit outside `base44/functions/` on purpose: they depend on
entities that are not approved yet (see `/home/box/top7/proposed-entities/README.md` on the bot box), and
functions saved under `base44/` can deploy live. Policy follows Counsel's memo of Dec 6, 2026.

## Functions
| Function | Who calls it | What it does |
|---|---|---|
| saveDateOfBirth | athlete | Neutral age + state, one submission (409 on retry). Under-13: stores only `age_band`, blocks wearables and queues deletion of any wearable data. Coaches skip it. |
| getMyWearableStatus | athlete | Own age status, state, ledger (without IP/UA), guardian request status, connections. |
| recordConsent | athlete | Appends the athlete's own collect or share grant/decline. Checks notice version and hash against the server's copy. |
| requestGuardianConsent | athlete (13-17) | Creates a GuardianRequest (token hash only, 7-day expiry, 3/day limit). Email sending NOT wired. |
| getGuardianRequest | public | Minimal context for the guardian page: athlete first name, coach names, status. |
| confirmGuardianConsent | public | Verifies the token (single use) and typed signature, then writes SEPARATE guardian collect and share ledger rows (share capped to collect). |
| revokeConsent | athlete | Share: coach access ends immediately. Collect: also revokes provider tokens, disconnects, stops sync and exports. Optional deletion request. |
| processDeletionRequests | scheduled daily / admin | Deletes device Activity, DailyMetric and SyncEvent rows well inside 45 days. Keeps ConsentLedger (proof of consent, about 3 years). |
| getTeamActivities | coach | getTeamCompletions pattern (active TeamMembership). Filters each athlete by effective SHARE consent from the ledger. View only. |
| getAthleteWellness | coach | Same for daily metrics (sleep, HRV/resting HR, readiness). View only. |

`shared/wearablesServer.ts` holds consentFor (effective consent, share capped by collect),
revokeAllProviders and queueDeletion.

## Rules every future sync/ingest function must follow
- Check `canConnectWearable` and effective COLLECT consent before every fetch and every webhook ingest. With no
  consent, log `skipped_no_consent` and store nothing. This also covers turning 18 (old consents stop counting
  automatically) and notice changes.
- Run every payload through the normalizers (which whitelist fields) and `stripForbidden`. No location, no raw payloads, no FIT files kept.
- Request only the scopes `requiredScopes(provider, collection)` returns. Never location scopes.
- No exports of minors' health metrics (CSV/PDF/bulk). Coach views are read-only.
- Never log tokens or health values. Log ids and counts only.

## Guardian email (draft only, nothing sends)
`src/lib/wearables/guardianEmail.js` builds the text (opens with the guardian's name and a comma).
`requestGuardianConsent` calls `sendGuardianEmail()`, which throws on purpose. Before wiring it:
1. Pick a sender. Base44's built-in email integration (cost and limits not verified) or a transactional provider
   (paid, so Daniel's yes is needed). Needs a verified sending domain (SPF/DKIM) for top-7.app and a support reply-to.
2. Outside counsel to approve the final wording.
3. Decide guardian email link vs. the guardian's own account linked by roster invite code (memo §2.4 prefers the account).
4. A guardian withdrawal path (link in every email plus a support route) to be built with step 3.

## deleteMyAccount extension (not edited on this branch)
The live function already deletes Activity, DeviceConnection and GarminSyncEvent by `user_email`. Once the
entities exist, add: revokeAllProviders (token revoke + delete DeviceCredential) BEFORE deleting connections;
delete DailyMetric, SyncEvent and GuardianRequest; create a DataDeletionRequest(reason `account_deletion`)
to track the backup purge. Keep ConsentLedger rows (per memo) but drop ip and user_agent from them.

## Not routed yet
`src/pages/GuardianConfirm.jsx` needs `<Route path="/guardian-consent" element={<GuardianConfirm />} />` (public)
in `src/App.jsx`. That file is being edited on the p0-fixes branch, so add the route after p0-fixes merges.

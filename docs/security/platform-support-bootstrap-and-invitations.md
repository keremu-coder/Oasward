# Platform support: first administrator, invitations and cleanup

Status: written 2026-12-03 for migration 046 (committed, not applied to production). Everything below describes what the database enforces and what still has to be done by a person. It does not claim that an invitation screen exists. It does not.

## What the database now enforces (tested in `db/tests/46_support_invite_controls.sql`)

- The first invitation can be issued with no inviter only while no support operator has ever existed, and only if no other invitation is open. It is recorded as `bootstrap_issued`.
- After one operator exists, every invitation must name an active operator. No inviter, an unknown inviter or a suspended inviter is refused.
- An email that already belongs to staff, or already has an open invitation, gets one generic refusal (`support_invite_not_available`). The function does not say which of the two it was.
- Only the SHA-256 hash of the token is stored. Expiry is 1 to 72 hours. Issuance takes a lock so two invitations cannot race.
- Cancelling is by an active operator; it shortens the expiry to now. An expiry can be moved earlier, never later. An accepted invitation cannot change.
- Every event (`issued`, `bootstrap_issued`, `accepted`, `cancelled`, `expired`) goes into `support_invite_events`. No runtime role can read, change or delete that table. Acceptance is recorded by a trigger, so application code cannot skip it.
- `core.sweep_support_auth()` records expired invitations once, removes used or expired sign-in challenges and old rate-limit rows after a day, and never deletes an invitation.
- Only the separate `oasward_support_admin` role can issue, cancel or sweep. The ordinary app, the customer sign-in role and the staff sign-in role cannot.

## Creating the first administrator (not yet possible end to end)

Who must authorise: the founder, in writing, naming the person and the email address. Nobody else.

1. Founder approves applying migrations 044, 045 and 046 to production. They have not been applied.
2. Founder creates a login-capable database role for the administrator tool, with a password stored only in the founder's password manager, and grants it `oasward_support_admin`. The migrations create no login role on purpose. I will not create or rotate credentials.
3. The founder (or a person the founder names) generates a random token of at least 32 characters offline, hashes it with SHA-256, and calls `core.create_support_operator_invite(email, name, hash, 24, null)`. The token itself is given to the operator through a channel other than the one carrying the email address (for example in person).
4. The operator opens the enrolment link on their own device and registers a passkey that requires user verification (Face ID, fingerprint or PIN).
5. The founder checks `support_invite_events`: one `bootstrap_issued` and one `accepted`. If either is missing, or there is an `expired` before `accepted`, the process is repeated from step 3.

The bootstrap path closes itself: after the first operator exists, a call with no inviter is refused.

## Recovery and revocation

- Lost device: the operator tells the founder. The founder suspends the operator (setting the status to `suspended` closes every open session at once), then invites the operator again from an active administrator.
- Left the company or suspected misuse: set the status to `revoked`. Sessions close immediately. Credentials stay in the table as evidence.
- If the only administrator is lost, there is no way back in through the application. Recovery is a founder-authorised database operation, recorded in writing. A second administrator should be invited as soon as the first exists so this never happens.

## Still outstanding (not done, not claimed)

1. No administrator-facing route or screen issues or cancels invitations, and nothing delivers the invitation by email. Today it is a database call by a trusted person.
2. The staff sign-in connection (`OASWARD_SUPPORT_AUTH_URL`) and the administrator login role do not exist in production.
3. The cleanup function needs a schedule (Supabase scheduled job or founder cron). Until then expired rows pile up harmlessly but are not recorded as expired.
4. Rejected acceptances (wrong or expired token) are not written to the trail; only the rate limiter sees them.
5. An independent review of 044 and 045 for security-definer and search-path issues is still to be done beyond what the existing tests check.

## Review of migrations 044 and 045 (2026-12-03, local database with all migrations applied)

Checked by query, not by reading alone:

- Every `security definer` function in `core` has a fixed `search_path`. None lacks one.
- No runtime role (`oasward_app`, `oasward_auth`, `oasward_support`, `oasward_support_auth`, `oasward_support_admin`) holds any privilege on any staff table.
- The ordinary app and customer sign-in roles can run only the customer-consent functions (grant, revoke, list, check) and trigger functions that cannot be called directly. They cannot run any staff sign-in, invitation or session function.
- Trigger functions that were still executable by everyone (`close_support_sessions_on_operator_status`) are now locked in 046. Row security is now also on for every staff table, so a mistaken future grant would still show nothing.
- `core.authorize_support_access` checks operator active, session match, session unrevoked, authenticated within 10 minutes, unexpired, grant on the exact tenant and scope, and writes allowed and denied attempts to the tenant audit chain.

Built (migration 048, not applied to production): the first staff read of customer data. `core.support_company_summary` takes a session, a company, a scope and a purpose. It finds the operator from the session, finds the company's open grant for that scope, and calls `authorize_support_access`. Only a `true` answer lets it read, and it returns counts and yes/no answers only (`diagnostics`: audit event count, audit chain intact, open holds; `read_summary`: active members, holds by state). A refusal returns nothing and the denial is in the company's audit trail. The route is `POST /api/support-auth/company`, limited to 10 attempts per 10 minutes per staff session, and the screen is the "Look at a company" panel. The reply to a refusal is the same whatever the reason, so it does not reveal whether a company exists or has given permission.

Known limits: staff must be given the company reference by the customer. Every attempt, including denied ones, writes to that company's audit trail, so the per-session limit is the only brake on audit noise. No read returns a record, a name or an amount.

Not done: an independent person has not reviewed these functions. The queries above find configuration mistakes, not logic mistakes.

## Staff administration (migration 047, 2026-12-03)

An administrator signed in to `/platform-support` can now see all staff, invite another staff member, cancel an open invitation, suspend or revoke another operator, and add or remove their own passkeys. Every action is a database function that re-checks the session itself (live, not revoked, operator active). Anything that changes something also needs a passkey check from the last 10 minutes, enforced in the database, not only on screen. Every action is written to an append-only record (`support_staff_events`).

Rules the database enforces (test `db/tests/47_support_staff_admin.sql`):

- You cannot suspend or revoke yourself. Status changes lock every active operator first, in id order, then check the session again. Two administrators cannot suspend each other at the same time and leave nobody active (`db/tests/47_staff_status_race.sh`).
- You cannot remove your last passkey, and you can hold at most five.
- A suspended operator's sessions end at once, and the status cannot be changed again.
- A passkey-adding challenge cannot be used to sign in, and an old or wrong challenge is refused.
- The ordinary app role and the customer sign-in role cannot run any of these functions.

The invitation token is generated by the server, shown once to the administrator, and only its hash is stored. All operators are equal administrators. There are no lower roles yet.

Still not built: customer-support access (staff reading a customer's diagnostics or summary after the customer's owner grants it), email delivery of invitations, and a scheduled run of `sweep_support_auth()`.


## Scheduled cleanup (migration 049)

`core.sweep_support_auth_scheduled()` runs the same cleanup as `sweep_support_auth` (records expired invitations once; removes used or old sign-in challenges and rate-limit rows; never deletes invitations or the audit trails) and returns counts only. The staff sign-in login can run it; the original function stays with the support administrator role only. `GET /api/cron/support-sweep` calls it once a day (03:17 UTC, `vercel.json`). The route answers 401 unless `Authorization: Bearer <CRON_SECRET>` matches exactly (Vercel sends this itself when `CRON_SECRET` is set; a secret shorter than 32 characters is refused). To turn it on in production: apply migration 049, set `CRON_SECRET` (32 or more random characters), redeploy. Until then the route refuses everyone and nothing is cleaned.

## Invitation by email

An administrator can tick "Email the invitation to this person". The server makes the token as before (random 32 bytes, only the sha256 is stored), then emails a link of the form `/platform-support#invite=<token>`. The token is after the `#`, so browsers never send it to any server and it does not appear in access logs. The support page reads it once, puts it in the invitation field and removes it from the address bar and history entry.

If the email cannot be sent, the invitation still exists and the token is shown once to the administrator, who can hand it over another way or cancel it. When the email is sent, the token is not returned to the administrator's browser at all.

Limits, stated plainly: email is not a private channel. Whoever opens the link first can register a passkey, so keep the time short and cancel unused invitations. The first-admin bootstrap stays manual and is unchanged.

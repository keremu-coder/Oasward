# AI handover

Latest assignment: A-047-RACE, on branch `support-staff-admin`, pull request #144.

Main at the start of this assignment was `02f832968a5bbc8ec08e2907bf208b168e26f2ba` (PR #143 merged). PR #144 was open, mergeable, and its checks were green before this change. There is no execution ledger before this file. The previous staff-administration work is that pull request, not a separate unverified claim.

## What changed

`core.staff_set_status` used to check the caller, then update the other operator. Two callers could each pass that check and suspend the other. The function now locks every active operator, in id order, before it reads the session again or changes a status. If the caller is no longer active after the lock, it refuses. The append-only event is written only after that.

The screen and the API were not changed. Suspended operators already lose their sessions through the trigger in migration 045. That was already tested.

## Do not repeat

- Do not reopen the rate-limit, TLS, or account-number findings unless the code has regressed. They are recorded in `docs/OASWARD_CRITICAL_GAP_REGISTER.md`.
- Do not apply migration 047, or 044–046, to production from an AI session. The founder has not approved that.
- Check 47191821151 on `e818cc0` is green (check, browser, screens, database). The race script printed `ok 47_staff_status_race.sh`. Do not merge #144 until the founder approves applying migrations 044–047. Merging deploys code that calls `core.staff_*`, which fails closed until 047 is applied.

## Next assignment

After the founder approves applying 044–047, the next code assignment is the customer-approved support-access gate: a staff read of customer diagnostics must call `core.authorize_support_access` and stop when it returns false. That route does not exist yet. See the end of `docs/security/platform-support-bootstrap-and-invitations.md`.

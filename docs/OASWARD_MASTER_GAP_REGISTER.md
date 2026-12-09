# Master gap register

The examined findings, with evidence, live in `docs/OASWARD_CRITICAL_GAP_REGISTER.md`. This file only points at them so a later session does not start a second register.

Open, and not changed in A-047-RACE:

- C-ACCT. **Superseded 2026-12-08: sealing is ON in production and verified.** (Old text: Account-number sealing is off in production until the founder saves `OASWARD_ACCOUNT_KEY` offline and authorises a backfill.)
- C-OWNER-AUTH. Production device check is still relaxed. Do not switch it until the founder has tested recovery.
- C-LEGACY-KEY. The legacy store still uses the broad database key. No production change without approval.
- C-LOCK. The global purchase lock is still in place. Not measured in this assignment.
- C-OWNER-SCOPE. Platform staff can now administer other staff on branch `support-staff-admin` (PR #144, migration 047). Customer-approved access to customer records is still not built.
- C-IP. Rate limiting still trusts the first `X-Forwarded-For` value.

Added by A-047-RACE:

- Two active staff administrators could suspend each other and leave no active administrator. Fixed in the pull request, pending the database test on that commit. Not in production.

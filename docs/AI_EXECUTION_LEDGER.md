# AI execution ledger

Statuses: NOT_STARTED, IN_PROGRESS, BLOCKED, COMPLETED_VERIFIED, COMPLETED_PENDING_EXTERNAL_ACTION, NEEDS_REVIEW, REJECTED.

Only COMPLETED_VERIFIED means the code and the relevant tests support that status. This file records assignments from the point it was created. It does not restate older work as if it had been re-run.

| ID | Date | Owner | Issue or PR | Files | Objective | Status | Tests | Result | Remaining | Commit | Next |
|---|---|---|---|---|---|---|---|---|---|---|---|
| A-047-RACE | 2026-12-03 | Grok | PR #144 | `db/core/047_support_staff_admin.sql`, `db/tests/47_staff_status_race.sh`, `docs/security/platform-support-bootstrap-and-invitations.md` | Stop two staff administrators suspending each other at the same time and leaving nobody active. | COMPLETED_PENDING_EXTERNAL_ACTION | `bash db/test.sh` run locally on Postgres: all files ok, including `47_support_staff_admin.sql` and `47_staff_status_race.sh`. The first CI run of the race test failed on an ambiguous `id` in the test's own SQL (fixed: `s.id`). | Lock every active operator in id order before a status change, then re-check the session. | Migration 047 is not applied to production (founder approval needed). CI database job on the fix commit must be green before merge. | See the commit on `support-staff-admin`. | Founder decision on applying 044–047 to production, then the customer-approved support-access gate. |

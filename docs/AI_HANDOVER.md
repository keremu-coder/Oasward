# AI handover

## Current state (2026-12-16)
Main was `9faab1b` (Owner Home, #231). Assignment A-DETECT-070 adds migration `070_short_history_splits.sql`: the three harder invoice evasions are questions when the supplier has a short history, and the seeded ordinary sets are quiet (0 of 60 and 0 of 60). Proved on PGlite, not on production. Do not describe that score as real-world accuracy. A split inside an account with more than 8 invoices in 180 days is still not seen. Migration 070 is not applied until this change is on main and the usual production migrate has run.



## Current state (2026-12-14), read this first
Main is at the merge of #217 plus whatever was merged after it (check `git log`). Migrations 001 to 063 are applied to production; 064 is written and tested locally only and is NOT approved. Merging to main deploys to production automatically, so nothing is merged without the founder's explicit word.
Open pull requests: #211 (shared rate limiting; its SQL `db/mavren_ratelimit.sql` is not applied), #218 (passkey challenges answered once), #219 (stronger spare codes), #220 (Stage D notes), #221 (Stage C evidence), plus this one. #213 and #216 are superseded.
Read `docs/OASWARD_CRITICAL_GAP_REGISTER.md` (section added 2026-12-14) for every finding and its status. Do not claim passkey security: no real device or library cryptography has been run. Do not apply the #211 SQL, migration 064 or `MAVREN_DEVICE_CHECK=strict` without the founder's explicit approval. The founder's authenticator moved to a different app on a PC after the phone's entry failed; the owner should confirm the spare codes and a new recovery key are on paper before anything else changes.
Next engineering items: wait for the founder's decisions above; then the phased move of the older record store into `core`; real-phone and offline checks; typecheck, lint and build once CI or an installed toolchain exists.

---

## Current state (2026-12-07), read this first
Newer than everything below. Migrations 001 to 063 are applied to production (see A-APPLY-MIGRATIONS in the ledger); the 054 to 062 items below describe what each one does and are no longer pending. Production runs main with OASWARD_LICENSED=yes. Items of 054 (founder, bank dispatch claim, unreviewed), 055 (name on the bank letter must match), 056 (anonymous tip channel), 057_gate_photo, 058 to 060 (founder: morning red list, surprise stock counts, diesel baseline; not reviewed by me) 061 (payment spot-checks) and 062 (outside witness). The orders screen has no gate-photo step yet. Applying any of them needs the founder's explicit approval. Built since the pentest rounds: `/screen` (browser-only statement screen, `lib/statementscreen.ts`), the name-match gate (`lib/namematch.ts`, `verifyAccount` in `lib/evidence.server.ts`), the tip channel (`lib/tips.server.ts`, `/tip`, `/tips`) and payment spot-checks (`lib/spotchecks.server.ts`, `/spot-checks`). Before 055 and 056 are applied the app still checks the name itself; the tip channel does not work at all without 056 (no link can be made; sending a tip fails with a generic error). Outside witness for owner overrides built (`lib/witness.server.ts`, `/witness`, `/witnesses`; unusable until 062 is applied). Still to build: forwardable proof pack, dormant-account watch, detection measured on real data. See `docs/AI_EXECUTION_LEDGER.md` (A-STATEMENT-SCREEN, A-NAME-GATE, A-TIPS) and the gap register (P-NAME-GATE, P-TIPS).

Latest assignment: A-047-RACE, on branch `support-staff-admin`, pull request #144.

Main at the start of this assignment was `02f832968a5bbc8ec08e2907bf208b168e26f2ba` (PR #143 merged). PR #144 was open, mergeable, and its checks were green before this change. There is no execution ledger before this file. The previous staff-administration work is that pull request, not a separate unverified claim.

## What changed

`core.staff_set_status` used to check the caller, then update the other operator. Two callers could each pass that check and suspend the other. The function now locks every active operator, in id order, before it reads the session again or changes a status. If the caller is no longer active after the lock, it refuses. The append-only event is written only after that.

The screen and the API were not changed. Suspended operators already lose their sessions through the trigger in migration 045. That was already tested.

## Do not repeat

- Do not reopen the rate-limit, TLS, or account-number findings unless the code has regressed. They are recorded in `docs/OASWARD_CRITICAL_GAP_REGISTER.md`.
- Do not apply migration 047, or 044–046, to production from an AI session. The founder has not approved that.
- Do not merge #144 until the database job is green on the commit that fixes the race test (the first version had an ambiguous `id` in its SQL; fixed, passes locally).

## A-048-GATE (support-access gate)

Branch `support-access-gate`. Migration 048 adds `core.support_company_summary`, which calls the 044 gate and returns counts only. Route `POST /api/support-auth/company` and a panel on `/platform-support`. Local database tests pass; TypeScript and unit tests rely on CI because the package registry was unreachable here. CI was green on f2c0517. Do not apply 047/048 to production without founder approval.

## A-LOCK-MEASURE (shared lease)

Branch `per-company-lock`. No behaviour change: the lease logs wait and hold times. `scripts/lease-bench.mjs` is a simulation, not a measurement. Per-company sharding was rejected as unsafe; see C-LOCK in the critical gap register. Do not shard the lease. Move flows to the core database instead.

## A-PAY-ONCE (payments)

Tests only. The core payment path is exactly-once under 4 real concurrency scenarios. No real bank connector exists: `liveRail` in lib/rail.ts is a generic placeholder that POSTs to `{OASWARD_BANK_URL}/transfers` and is not GTBank, NIBSS or Mono payouts. It runs only if OASWARD_BANK_URL and OASWARD_BANK_KEY are both set; do not set them. With them unset, no money moves. A future connector needs an outbox, retry and a bank-side idempotency key (the payment id). See the payment section of the critical gap register.

## A-OWNER-AUTH (authority)

`docs/security/authority-matrix.md` lists who may do what. Owner visits into a company are now recorded in that company's trail. The real decision (one install per customer group, or a shared install needing the customer's grant) is the founder's. Do not change `isOwner()` to `role === "chairman"`.

## A-TRUSTED-PROXY

`clientSource` now trusts only `x-real-ip` or the last `x-forwarded-for` entry, validated as an address. See `lib/source.test.ts`.

## A-SWEEP

Migration 049, a daily cron route and a test. NOT live until 049 is applied to production and `CRON_SECRET` is set. See the bootstrap document.

## A-ACCT-SEAL (live)

Account-number sealing is ON in production and all 12 existing values are sealed. Do not rotate or remove `OASWARD_ACCOUNT_KEY`. If it is lost, sealed numbers must be re-entered. A first real write of a new account number through the app has not been observed yet: watch the runtime errors the first time a supplier account is added.

## Next assignment

After the founder approves applying 044–047, the next code assignment is the customer-approved support-access gate: a staff read of customer diagnostics must call `core.authorize_support_access` and stop when it returns false. That route does not exist yet. See the end of `docs/security/platform-support-bootstrap-and-invitations.md`.

## A-INVITE-MAIL: staff invitation email

Added `mailTo` (subject-carrying mail door), `lib/support-invite-mail.ts`, `staffInvite` sendEmail flag, a checkbox in the staff panel, and `#invite=` handling in the support console. To verify after deploy: invite a second admin with the box ticked, confirm the mail arrives and the link pre-fills the invitation field, and that the address bar is cleared. Open: no mail has yet been sent from production for this feature.

## A-OWNER-CONSENT: owner consent gate

Built: grant/revoke by the company's chief executive (`grantOwnerAccess`, `revokeOwnerAccess` in `lib/door.server.ts`), enforcement in `openCompany`, `liveSeat` (moves the owner home when permission ends) and `groupBrief` (no figures for a company that has not allowed it), API field `ownerAccess` on `/api/company`, and `app/owner-access-panel.tsx` shown to the chief executive only when the setting is on. Storage is a sealed per-company record `owner-access-<company>.json`; no database migration.

Before switching it on in production (`MAVREN_OWNER_CONSENT=required` in Vercel Production, then redeploy): (1) every existing company's chief executive must know to allow access when the founder needs in, otherwise the founder is locked out of them by design; (2) try it on one test company first: grant, open, revoke, confirm the owner is moved home; (3) confirm the audit lines appear in that company's trail.

## A-STORE-PLAN, A-FRAUD-MEASURE, A-RESTORE-LOAD (2026-12-04)

Read `docs/security/legacy-store-migration-plan.md`, `docs/security/fraud-detection-measurement.md` and `docs/security/restore-and-load-evidence.md`. Run `bash db/measure/run.sh` (also in CI), `bash db/restore_drill.sh` and `bash db/measure/load.sh` (needs pgbench; not in CI). Migration 050 is in the repo and passes all 53 database tests locally, but is not applied to production: it needs the founder's approval. Next engineering step: Phase 1 of the store plan (sign-in counters) after real lease timings are read from production logs.

## A-DETECT-WIDER (2026-12-05)

`db/core/051_detection_wider.sql` replaces `core.supplier_flags` again (it builds on 050; apply 050 then 051) and adds `core.detect_value`. Same flag names. The harness baseline (`db/measure/fraud_baseline.txt`) was moved on purpose to the new numbers, so CI now guards the wider rules. The decision for the founder is in `docs/security/fraud-detection-measurement.md`: take 050 and 051, take only part, or keep today's rules. Do not apply either to production without that decision and a restore drill.

## A-CUMULATIVE (2026-12-05)

`db/core/052_cumulative_approval.sql` adds `procurement_policy.cumulative_window_days` (default 7), `core.supplier_exposure`, and replaces `decide_purchase_order` and `approve_payment` (copied from 025 with the cumulative check added). Apply order if the founder agrees: 050, 051, 052. Each is independent in effect; 052 is the one that adds friction for real users. Founder decision recorded in `docs/security/fraud-detection-measurement.md`.

## Handover 2026-12-16

Migrations 070 and 071 are development only and not approved for production; apply nothing without backup and owner approval. Code falls back to the bill-book freeze if 070 is missing and refuses releases if the freeze cannot be read. #232 must not merge alone; merge #233 on top of it only on the owner's word.

## Handover 2026-12-17

/api/freeze is the only freeze switch and needs the owner six numbers. 070 and 071 remain development only and are not approved for production. A six-number code is reusable inside its roughly 90 second window (existing behaviour).

## Handover 2026-12-18

Freeze migrations are 071, 072 and 073, development only. 073 must be applied after 071. Without 073 the code falls back to the bill-book freeze and an in-process replay claim, and says so. #232 and #233 are stacked and both contain current main.

Handover addendum 2026-12-18: apply 073 only with `--single-transaction`; recovery and reversal scripts are in `db/core/recovery/` and `db/core/rollback/` and are never run by the migration tooling. Refusal recording gaps are listed in the audit memo.

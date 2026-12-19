# Test evidence

## A-047-RACE (2026-12-03)

Command intended: `bash db/test.sh` with `PGHOST`, `PGUSER` and `PGPASSWORD` pointing at a throwaway Postgres 16.

This session could not install or start Postgres (the sandbox rejected `setgroups` while installing the package). The new script was therefore not executed here. That is not a pass.

The script is `db/tests/47_staff_status_race.sh`. `db/test.sh` runs every `db/tests/*.sh` after the migrations. The GitHub Actions `database` job is the run that counts.

Expected:

- The suspension statement exits non-zero.
- The error text contains `lock timeout`.
- Both `race-a@example.invalid` and `race-b@example.invalid` stay `active`.

`db/tests/47_support_staff_admin.sql` was not modified. It should still pass: a single administrator suspending another does not wait on any other lock.


## A-FRAUD-MEASURE / A-RESTORE-LOAD (2026-12-04)

Commands run locally against Postgres 16 (PGHOST=localhost PGUSER=postgres):
- `bash db/test.sh`: all database tests pass, including the new `51_detection_evasion.sql` (53 ok lines, no FAIL).
- `bash db/measure/run.sh`: `fraud_scenarios=15 detected=8 evasion_scenarios=8 evasion_detected=1 legit_lookalikes=9 legit_flagged=6 background_mid=60 background_mid_flagged=7 background_small=60 background_small_flagged=1`. Raw: `docs/evidence/fraud-eval-2026-12-04.txt`.
- `bash db/restore_drill.sh`: ok, 505 rows in 80 tables, counts and content hashes match, truncated dump refused. `DRILL_TAMPER=1` makes it fail (shown). Raw: `docs/evidence/restore-drill-2026-12-04.txt`.
- `TENANTS=6 PER=120 CLIENTS=8 bash db/measure/load.sh`: 840 payments, books consistent. Raw: `docs/evidence/db-load-2026-12-04.txt`.

Not done: production backup restore, hosted-database load test, insider-flag measurement, a real-world accuracy figure.

## A-DETECT-WIDER (2026-12-05)

Local, Postgres 16: `bash db/test.sh` gave 54 ok lines and no FAIL (new `52_detection_wider.sql`). `bash db/measure/run.sh`: `fraud_scenarios=18 detected=15 evasion_scenarios=11 evasion_detected=8 legit_lookalikes=9 legit_flagged=5 background_mid=60 background_mid_flagged=10 background_small=60 background_small_flagged=6`. Raw: `docs/evidence/fraud-eval-2026-12-05.txt`. Not done: any real-company measurement; production application.

## A-CUMULATIVE (2026-12-05)

Local, Postgres 16: `bash db/test.sh` gave 55 ok lines and no FAIL (new `53_cumulative_control.sql`; the 54 earlier tests are unchanged and pass with 052 in place). Not done: production application; a measurement of how often real companies would be asked for the owner or a director.

## 2026-12-06 pentest rounds 1-3
- `tsx --test "lib/**/*.test.ts"`: 411 tests before round 3; round 3 adds 2 (sender fallback and refusal). 3 tests fail in my sandbox only because dependencies are missing there (TLS-override test, owner-face test, screens test); the same 3 fail without my changes; CI passes them. CI on #158 and #159: check, database, browser, screens and Vercel all green.
- `bash db/test.sh` (local Postgres 16): every file ok including new `54_send_and_links.sql` with 053 in place.
- `bash db/measure/run.sh`: detected 15 (baseline 15), look-alikes flagged 5 (5), mid-size background flagged 10 (10), small background flagged 6 (6). Unchanged by 053.
- Hostile ledger fuzz (27,145 edits by five non-owner roles): 0 escalations. Cross-tenant calls to every definer helper from the app role: nothing returned. Git history (108 commits) scanned for key patterns: none.
- Not tested: the live site (the sandbox network refuses oasward.com), a live bank, a hosted-database load.

## 2026-12-07 statement screen and name-match gate
- `npx tsx --test lib/statementscreen.test.ts`: 14 pass. `npx tsx --test lib/namematch.test.ts lib/evidence.server.test.ts`: 21 pass.
- `bash db/test.sh` (local Postgres 16): every file ok including new `56_name_match_gate.sql` with 055 in place.
- Not tested: the live site; the `/screen` page in a real browser (CI `screens` and `browser` jobs only).

## 2026-12-07 tip channel
- `bash db/test.sh` (local Postgres 16): every file ok including new `57_anonymous_tips.sql` with 056 in place. `npx tsx --test lib/tips.server.test.ts`: 6 pass. Full unit run: 446 pass, 3 fail (the same 3 sandbox-only dependency failures).
- Not tested: the public tip page in a real browser or on production.

## 2026-12-07 spot-checks and the gate-photo repair
- `bash db/test.sh` (local Postgres 16): every file ok including `62_spot_checks.sql` (061 in place) after the gate-photo repair. `npx tsx --test lib/spotchecks.server.test.ts`: 4 pass. CI database job (includes the purchase journey) green on the repair PR.
- Not tested: the journey locally (the sandbox could not reach its throwaway database); the pages in a real browser; production.

## 2026-12-08 outside witness
- `bash db/test.sh` (local Postgres 16): every file ok including `63_outside_witness.sql` (062 in place). `npx tsx --test lib/witness.server.test.ts lib/tips.server.test.ts`: 12 pass. Local tsc is unreliable in this sandbox; CI is the arbiter.

## 2026-12-08 production migration check (read-only queries after applying 054-063)
`select md5(pg_get_functiondef(...))` for 29 definitions: identical to a local Postgres 16 build of `db/core/*.sql`. 91 tables in `core`, none without RLS. Supabase security advisor: no ERROR-level findings, only INFO (RLS enabled, no policy) on 14 intentionally closed tables. Not run: any screen on production.

## 2026-12-09 audit export
`npx tsx --test lib/auditpack.test.ts lib/routes.authority.test.ts lib/routes.sweep.test.ts`: 8 pass, 0 fail (5 new in auditpack: agreement with database on real chains, per-field tamper, gap/reorder/relink/mixed/empty, paged start, manifest). Fixture built on local Postgres 16 with synthetic data only. Not run: the route against production.

## 2026-12-09 personal-data export
`npx tsx --test lib/mydata.server.test.ts lib/routes.authority.test.ts lib/routes.sweep.test.ts`: all pass. Against a local Postgres 16 built from `db/core/*.sql` with one synthetic company: the scan returned 63 tables; the generated query ran without error on all 63 for the owner's identity and returned 11 rows with no hash, secret, account number or storage reference in them. Not run: the route on production; a second person's data in the same company (only one synthetic company member checked).
## 2026-12-09 monitoring
`npx tsx --test lib/monitor.server.test.ts lib/routes.authority.test.ts lib/routes.sweep.test.ts`: all pass. Not run: a real webhook delivery, the `onRequestError` hook inside a running Next server, `/api/health` against the production database.
## 2026-12-10 detection coverage (migration 064, local only)
`bash db/test.sh` (local Postgres 16, 064 in place): 68 files ok including `66_detection_coverage.sql`. `bash db/measure/run.sh`: original set 16 of 18 detected (baseline 15 before 064), look-alikes flagged 5, background flagged 10 of 60 and 6 of 60 (unchanged); wide set 26 of 26 detected, 3 of 3 refused, look-alikes flagged 1, background flagged 0 of 190, holdout 8 of 14. `npx tsx --test lib/classify.test.ts lib/watch.server.test.ts lib/insight.server.test.ts lib/routes.*.test.ts`: 15 pass. Not run: 064 on production; CI (billing-blocked).

## 2026-12-11 latency region and offline script files
`tsx --test lib/offline.test.ts`: 6 pass (two new: script files are saved with each screen; `vercel.json` pins one region). A headless Chromium run against a stand-in server using the real `public/sw.js`: old worker saved 1 script file and no script ran offline on /practice, /payables, /trips; new worker saved 40 and all three ran. Not run: typecheck, build, the full suite (dependencies unavailable in this session), a real latency measurement on oasward.com (unreachable from here), CI (billing-blocked).

## 2026-12-14 security remediation (local only; CI did not run)
Run with `/opt/npm-tools/node_modules/.bin/tsx --test <file>` and a stand-in for `@simplewebauthn/server` (so no passkey cryptography ran):
`session.logout` 7, `signin.body` 4, `owner.state` 9, `enrol.flow` 6, `ratelimit` 8 (#211), `passkey.challenge` 8 (#218), `spare.codes` 7 (#219), `tenant.isolation` 2 (#221), `qr` 3, plus the existing `seats` 3, `door` 3, `guard.door` 5, `routes.authority` 2, `account.erase` 1, `counter.door` 4, `store.door` 1, `rotate.door` 1, `codehash` 3, `totp` 1: all pass. `face.skip` 1 of 2 passes: its "cannot skip the face" test calls the real library through `faceOptions` and fails against the stand-in, with or without these changes.
QR: 32 of 32 generated codes (versions 1 to 10) decoded exactly by OpenCV; the real setup component rendered in Chromium at 390 px wide decoded to the exact address and key. TOTP checked against the six RFC 6238 SHA-1 vectors.
`bash db/test.sh` on a throwaway Postgres 16 with `db/core/001` to `064`: 66 SQL and 3 shell tests passed (064 is not approved for production). `db/mavren_ratelimit.sql` on a throwaway database with `db/mavren.sql`: applies twice; counts 1 to 30 then 31; window resets; anon has no access; 8 parallel sessions gave exactly 200.
Not run: project typecheck, lint, build, the full TypeScript suite, browser and accessibility jobs, dependency audit, secret scan, any test against the live site or the real Supabase project, any real authenticator app, any real passkey device. No claim of passkey security is made.

## Hardening round (2026-12-16, local only, CI has not run)

`bash db/test.sh` 77 files pass on a throwaway Postgres 16 (includes 72 hold release roles, 73 payment freeze, 74 freeze race, 75 security attempts). `npm test` 592 pass, 0 fail. `tsc --noEmit`: one error, pre-existing (`lib/enrol.flow.test.ts`). `next build` passes. Mutation testing: 4 mutants (remove hold-release authority check, remove direct-update guard, disable freeze guard, remove freeze owner check), all killed. No lint config and no e2e suite exist, so neither was run. Recovery notification: provider hand-off tested with a mocked provider only; no real email or SMS was delivered to a real phone.

Final correction round 2026-12-17: `bash db/test.sh` 77 files pass (test 73 now covers direct INSERT of approved/instructed/submitted payments, approved payroll and crew sheets); `npm test` 600 pass, 0 fail; `tsc --noEmit` clean (enrol test fixed with `Object.assign`, same value); `next build` passes; no lint config exists, lint not run; freeze route tests (fresh code, wrong, expired, locked, staff seat, DB down, 070 missing, lift failure) pass; 9 mutants killed (3 route, 1 ledger route, 4 database insert/guard, plus the earlier 4). Real app driven in Chromium as a signed-in owner at 1440, 390, 320: freeze dialog text correct, no overflow, no errors, six-number box present (run without the core database, so it showed the bill-book-only wording). GitHub CI not run (billing). Not tested: real phone, real delivery, migrations on any real database.

## Security correction round (2026-12-18, local only, CI has not run)

`npx tsc --noEmit` clean. `npm test` 611 pass, 0 fail. `bash db/test.sh` 80 files pass on a throwaway Postgres 16, including 77 (step-up at the database, replay claims) and 78 (40 simultaneous connections: one winner for one time-step; one step-up changes the freeze once). Route tests (21) cover missing, wrong, expired, replayed and locked codes, replay across routes and across simulated instances, database down (unknown), mismatch, legacy flag never copied, database write failures, lift failure, and refusal-recording failure. Mutants killed: setter ignores step-up, step-up not spent, claim always wins, action-binding trigger removed, hold insert unguarded, replay claim removed, fresh-code check removed. Browser: real built app, signed-in owner cookie minted locally, 1440/390/320, states off/on/mismatch/real (unknown shown as text only; its status response was a mock). Touch swipe gestures could not be exercised in the headless browser (the control test also failed to scroll), so touch scrolling is NOT verified. No real device, no real phone, no real notification delivery.

## Final correction round (2026-12-18, local only, CI has not run)

Added: `lib/holds.freeze.route.test.ts` (all six states, both mismatch directions and NOT_USED with the bill book on or off; API contract has no `frozen` Boolean; release and finish refused with 423 and no database release call and no code spent; reject allowed in every state; refusal recorded), `lib/held.freezenotice.test.ts` (screen wording per state, no unfrozen wording except OFF, checking state before first answer, release buttons only when the server allows, panel first render), `db/tests/79_migration_reversal_and_recovery.sh` (071 reversal and 073 recovery on throwaway databases). Mutation: disabling the server release check fails 7 route tests; removing one drop from the 071 reversal and one statement from the 073 resume script each fail test 79. Full-suite results are in the report for this round.

## 071 rollback guard (2026-12-18, local only)

`db/tests/80_rollback_071_guard.sh` cases A to I pass; `db/tests/79` still passes. Original defect reproduced before the fix (freeze table, 5 guards and `assert_not_frozen` removed on a 001-073 database with an active freeze).

## 071 reversal: concurrency and preservation (2026-12-19, local only)

`db/tests/81_rollback_071_concurrency.sh` passes 17 checks; `80` 11; `79` 6; full `bash db/test.sh` 83 entries. Mutants killed: no second pass, no step_up_events lock, no payment_freezes lock, no 073 precondition, no isolation guard in 071, no lock timeout, no search_path pinning.

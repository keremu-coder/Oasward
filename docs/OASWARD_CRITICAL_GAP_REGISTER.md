# Critical gap register (investor red-team mission)

Started 2026-12-02. This register is built finding by finding. A row is only "Closed" when a test or a check shows it. Items not yet examined are listed as such, not guessed.

## Version

- The adviser cites commit `bc3cfa4`. It exists: it is the merge of PR #134 (mismatch resolution and owner export). Main has moved on since (PRs #135, #136, #137). Findings below were checked against main at the time of each check; the production settings were read by name from Vercel (values of secrets were not read).

## Findings examined so far

| ID | Adviser claim | Evidence | Reproduced? | Severity | Status | Founder involvement |
|---|---|---|---|---|---|---|
| C-TLS | The database link silently skips certificate verification | `sslFor()` in `lib/core.server.ts` used `rejectUnauthorized:false` when no CA was set. Production does have `OASWARD_CORE_CA` (Supabase root CA) set, so production was verifying. | In code: yes. In production: no. | P1 (a deploy that lost the variable would have run unverified, silently) | **Closed in code**, PR #137: production without a CA now refuses to connect; only `OASWARD_CORE_ALLOW_UNVERIFIED=yes` overrides. 4 tests. | None. Do not remove `OASWARD_CORE_CA`. |
| C-ACCT | Account numbers were stored in plain text | Sealing code (`lib/accounts.server.ts`, AES-256-GCM, per-company key from HKDF) existed but the key was not set in production. | **Closed in production on 2026-12-04.** | P0 | **COMPLETED_VERIFIED.** The founder made the key offline and set `OASWARD_ACCOUNT_KEY` in Vercel Production (hidden secret). Production redeployed (`dpl_Ef9MzhR4Pg3xskFsSxnBM59XwqHy`, main `e548947`). Backfill run by the founder with the owner login after a verified backup: dry run 12, apply sealed 12 (4 supplier, 2 workers, 6 casual workers), second run 0. Independent read-only check: 0 plain 10-digit values, 12 sealed, 0 other formats; the seven account-number columns in `core` are all covered. | Keep two offline copies of the key. Never rotate it without `OASWARD_ACCOUNT_KEY_OLD` and the script. Not covered: account numbers inside the older record store, which has its own encryption (`MAVREN_DATA_KEY`). |
| C-OWNER-AUTH | Owner sign-in is relaxed in production | `MAVREN_DEVICE_CHECK=relaxed` is set for production and preview, with the comment "TEMPORARY... must be strict before launch". | Yes | P0 before any real customer | **Open.** Needs Face ID working on the owner's phone and a second-device recovery path tested first; switching early could lock the owner out. | Test Face ID and recovery, then approve the change |
| C-LEGACY-KEY | The legacy store uses a broad database key | `MAVREN_DB_KEY` is set in production; `lib/store.ts` uses it for the people/codes store. | Yes | P1 (the core business records already use the restricted login; the legacy store holds people and codes) | **Open.** Needs a phased move of the legacy store into `core` behind the restricted login. Plan to be written; no production change without authorisation. | Approve phases; no key rotation without approval |
| C-LOCK | One shared lease serialises every change for every company | `serial()` in `lib/store.ts` wraps 41 route handlers in 36 files; `mavren_acquire` in `db/mavren.sql` has one row (id = 1), 30 s lease, 10 s patience, 40-120 ms retry. It protects the older record store (`mavren_records`), which is the live store (`MAVREN_STORE=supabase`). | Yes, in code. **Cost in production: not measured.** Simulation only (`scripts/lease-bench.mjs`, model, not a measurement): with a 400 ms hold the ceiling is 2.5 changes per second for all companies together, and 10 writers at 0.5 changes/s each already see 43% refused after 10 s; with a 150 ms hold, 20 such writers see 24% refused. | P1 for scale; safe (errs towards slow, then refuses with a retry message) | **Open, with a changed plan.** Sharding the lease per company is NOT safe today: `lib/door.server.ts` keeps about 13 records shared by all companies (strikes, keys, factors, codes, group, home company, people, alerts, links, recovery), and many changes read and decide across several records under the lease. Per-company locks would let two companies' requests interleave on those. The record `mavren_put` version check would turn the race into refused saves, not silent loss, but that is a user-facing failure on money paths. The safe route is to move flows to the core database (per-tenant advisory lock already exists, `db/core/001_foundation.sql`) rather than shard the old lock. Step 1 (done here): the lease now logs `{event:"mavren_lease", waitMs, holdMs}` per change, with no record names, so real numbers can be read from production logs. | After a week of real traffic, read the `mavren_lease` lines and send them (or let me read them) |
| C-OWNER-SCOPE | The install owner reads every company on the install with no customer consent, which bypasses the consent gate (044-048) if the owner seat is Oasward's | `isOwner()` is true only for seat `owner`; `openCompany` lets it move into any company. A company CEO is confined (tested). | Yes, in code. Whether it is a gap depends on who holds the owner seat (a holding group: by design; unrelated customers: a gap). | P0 for multi-customer operation | **Partly closed.** Each owner visit to a company is now recorded in that company's audit trail, and the visit is refused if it cannot be recorded (`lib/door.server.ts`, test in `lib/ceo.seat.test.ts`). Founder chose a shared install, so the consent gate is now **built in code but not switched on** (`MAVREN_OWNER_CONSENT=required`; CEO grants 1-72 h, revocable; `lib/owner.consent.test.ts`). Status: code complete, CI-verified once merged, NOT live until the setting is turned on and tried on a test company. | Switch on in Production after the trial steps in `docs/AI_HANDOVER.md`; a lawyer should review app-store privacy wording |
| C-IP | Rate limiting trusted the first `X-Forwarded-For` value | `clientSource` in `lib/door.server.ts` used the first entry, which a caller can prefix with chosen values. | Yes in code; believed not exploitable on Vercel (the platform sets the header); not tested before. | P2 | **Closed in code.** Only `x-real-ip`, else the last forwarded entry, and only if it is a real address; anything else counts as `unknown`. Staff routes already used `x-real-ip` validated with `isIP`. Tests: `lib/source.test.ts`. Not verified: Vercel's own rate-limit rules (a screenshot from the founder is still wanted). | Send a screenshot of the Vercel firewall rate-limit settings |

## Payment exactly-once (examined 2026-12-04)

| ID | Question | Finding | Evidence |
|---|---|---|---|
| P-ONCE-CORE | Can the core database pay or confirm the same payment twice? | **No, under the tested concurrency.** One payment per invoice (`unique (invoice_id)`), row lock plus a state trigger on every step, a unique bank reference per company, callbacks keyed on (provider, event id) with body hash. | `db/tests/49_payment_race.sh`: two submissions with different references (one wins, one reference); two confirmations (one wins, one audit event); two payment requests for one invoice (one payment); one callback delivered 8 times at once (one record, 7 duplicates counted) then applied 8 times at once (one confirmation). Run locally and in CI. |
| P-ONCE-LEGACY | Can a legacy release be replayed or removed from the browser? | Release-then-reject is refused (existing test). Replay and wipe covered by a new test in `lib/author.test.ts`; passed in CI. Release in the legacy path is a recorded decision, not a bank transfer. | `lib/author.test.ts` |
| P-NO-CONNECTOR | Does any code send money to a bank? | **Not to a real bank.** `submit_payment_to_bank` records a step. `liveRail` in `lib/rail.ts` is a generic placeholder that POSTs to `{OASWARD_BANK_URL}/transfers`; it is not GTBank, NIBSS or Mono payouts and runs only if OASWARD_BANK_URL and OASWARD_BANK_KEY are both set. Do not set them. Real payment execution stays off (founder rule). | Code read: `db/core/006_payments.sql`, `041_bank_callbacks.sql`. |
| P-REPLAY-UX | A retried submit with the same reference | Safe but unfriendly: it is refused as out of order, not answered with the first result. A future connector must send the payment id as its idempotency key to the bank and treat that refusal as already done. | Design note for the connector; not built. |
| P-SEND-SOD | Can the person who requested or approved a payment press Send or record the bank reference? | **App layer: no** (since #159: `senderMayAct` in the payments route, buttons hidden, tested). **Database layer: yes (migration 053, applied to production 2026-12-08).** `db/core/053_send_separation_and_links.sql` adds `submit_payment_to_bank(..., p_sender)`, refuses requester and approver, writes `payments.sent_by`, names the sender in the audit line and removes the old form from the app role. | `db/tests/54_send_and_links.sql` (local Postgres 16): requester, approver, a seat without payment.instruct, the system identity, a null sender and a wrong recorder are all refused; a third finance person succeeds; the app role is denied the old form. |
| P-NAME-GATE | Does anything compare the name on the bank letter with the account name and the supplier name before an account is verified? | **App layer: yes** (the verifier must type the letter name; `lib/namematch.ts`, tested). **Database layer: yes (migration 055, applied 2026-12-08).** `db/core/055_name_match_gate.sql` refuses a mismatch unless a written reason of 20+ characters is recorded, and removes the old five-argument verify from the app role. | `db/tests/56_name_match_gate.sql` and `lib/evidence.server.test.ts` / `lib/namematch.test.ts`. Not covered: the proposer still types the account name, and there is no live bank name enquiry. |
| P-TIPS | Can staff report theft without signing in and without giving a name? | **Yes (migration 056, applied 2026-12-08).** `db/core/056_anonymous_tips.sql`: private link whose secret is hashed, no sender stored, 30 a day, lockout on wrong secrets, owner and auditor read, reading audited without the text. | `db/tests/57_anonymous_tips.sql` (local Postgres 16) and `lib/tips.server.test.ts`. A tip is a lead only: no person field, no automatic action, closing needs an outcome (confirmed / not confirmed / unfounded) and a note. Not covered: a sender can still type a name into the text and a person can still choose to act on a tip alone; a tip about the owner is read by the owner; writing style can identify a sender; no live test of the public page on production. |
| P-SPOT-CHECKS | Does anything check payments nobody can predict will be checked? | **Yes (migration 061, applied 2026-12-08).** `db/core/061_spot_checks.sql`: random draw by the database, no repeats, checker must be uninvolved, result and note required, audited without the note. | `db/tests/62_spot_checks.sql` and `lib/spotchecks.server.test.ts`. Not covered: the checker compares by hand; no schedule is enforced; only payments made through Oasward are drawn. |
| P-WITNESS | Can the owner quietly step around a control with nobody outside knowing? | **Yes (migration 062, applied 2026-12-08).** `db/core/062_outside_witness.sql`: up to 3 outside witnesses with private read-only links; they see every override event of the last 90 days plus the audit-chain head; the owner sees when they last looked; ending a link is shown to the witness. | `db/tests/63_outside_witness.sql` and `lib/witness.server.test.ts`. Not covered: the witness must look; the owner picks the witness; nothing is emailed; not tried in a real browser or on production. |
| P-SPLIT-LINK | Do two supplier records still split a purchase? | **Narrower.** 053 adds up orders and payments across records that share a bank account number, or whose names or account names are equal apart from Ltd/Limited/Nig/Enterprises/Co/Plc. **Still open:** two records with different accounts AND different names are not linked; nothing in the database can see that. | Test 54 (links by account, by name, an unrelated control that is unchanged). Applied to production with 053. |

Limits: these tests prove the database rules, not a bank. A connector, an outbox with retry, and bank-side idempotency are still to be built and tested before any real money moves.

## Added 2026-12-04: store plan, fraud measurement, restore and load evidence

| ID | Status |
|---|---|
| C-LOCK | Plan written: `docs/security/legacy-store-migration-plan.md` (16 record kinds, 4 phases, dual write then shadow read then flag cut-over). Still **open**: nothing moved; the real lease cost is unmeasured; Phase 1 needs the founder's approval. |
| C-DETECT-MEASURE | Update 2026-12-05 (b): migration 052 (applied) closes order and payment splitting as a control (`db/tests/53_cumulative_control.sql`); open: splitting across unlinked suppliers, insider flags unmeasured. Update 2026-12-05 (a): migration 051 (applied) detects all 15 original variants but 0 of 3 harder ones, at the cost of more false alarms (10 of 60 mid-size, 6 of 60 small); founder decision needed. Earlier text: Harness built (`db/measure/run.sh`, in CI). On the synthetic set: 7 of 7 ordinary and 1 of 8 evasion fraud variants detected; look-alikes flagged 6 of 9; ordinary suppliers flagged 7 of 60 (mid-size) and 1 of 60 (small). **Open:** no real-world accuracy exists; insider flags unmeasured; migration 050 is applied. |
| C-RESTORE | Drill now checks content hashes and refuses a truncated dump (`db/restore_drill.sh`). **Open:** the production backup has not been restored into an isolated project by me, and no recovery time is recorded for production. |
| C-LOAD | Database payment path measured at about 240 to 260 payments per second on a 2-core test machine (`db/measure/load.sh`). **Open:** no production-like or hosted-database load test; the legacy lease remains the known limit. |

## Not yet examined (no claim made)

Payment outbox and a real bank connector (none exists, so no money moves); evidence object storage and delivery origin; per-tenant bank adapters; multi-currency; Nigerian tax rules; supplier verification sources; subscription billing; ERP integrations; POS and cash control; mobile readiness; legal register. Each will get a row with the same fields when examined.

## Rules followed

No production migration, key rotation, or live setting change has been made in this mission. Production variables were listed by name only.

## Production-readiness mission ledger (opened 2026-12-14)

One line per finding. Categories: Critical blocker / High risk / Medium risk / Low risk / Verified complete. Nothing is "Verified complete" without live or CI evidence, and none exists yet.

| ID | Finding | Status in code | Category |
|---|---|---|---|
| PR-A1 | Owner authenticator and recovery work on a real phone and recovery path | Setup and clock fixes merged (#212, #214, #215, #217); recovery on a real phone not tested | High risk (single factor point of failure until spare codes and recovery key are on paper) |
| PR-A2 | Strict device check | Not enabled, correctly | Medium risk (enable only after approved recovery test) |
| PR-B1 | Evidence scanning with a real engine | Code exists; no real engine run | Critical blocker for any claim "files are scanned" |
| PR-B2 | Content checks before storing | PR #223, tests local, not merged | Medium risk until merged and live |
| PR-C1 | Legacy record store (global lease) migrated into Core DB | Not started; plan is phased, not per-company locks | High risk (scale) |
| PR-D1 | Shared rate limit for sign-in | PR #211, SQL not applied | High risk |
| PR-D2 | Rate limits for tips, witness, uploads, exports | Map written (`docs/security/rate-limit-coverage-map.md`); not built | Medium risk |
| PR-D3 | Bank webhook signature verification before live bank | Not verified; no live bank | Critical blocker for live bank only |
| PR-E1 | Document intelligence (OCR, extraction, comparison) | Not built | Phase 3 |
| PR-F1 | Hired-equipment payment blocking, logistics-to-stock reconciliation, supplier risk holds | Not built | Phase 2 |
| PR-G1 | Group/site/department hierarchy, investigations centre, command centre, onboarding and demo | Not built | Phases 4-5 |
| PR-H1 | Fraud detection measurement, mobile testing, pen test | Not done | Phase 6 / founder |
| PR-I1 | CI never runs (GitHub billing) | Founder action | High risk |

Open PRs awaiting the founder's word: #211, #218, #219, #220, #221, #222, #223. Migration 064 and `db/mavren_ratelimit.sql` are not approved for production.


## Added 2026-12-14: consolidated security directive (statuses use: FIXED AND VERIFIED / FIXED BUT NOT FULLY VERIFIED / NOT FIXED / NEEDS OWNER APPROVAL / ACCEPTED RISK)
Nothing below is FIXED AND VERIFIED: every item was tested locally only, CI has not run, and the live site could not be reached from the working environment.

| ID | Finding | Status | Evidence / next |
|---|---|---|---|
| S-LOGOUT | A replayed ended, revoked or expired seat cookie could end the person's newer sign-ins | FIXED BUT NOT FULLY VERIFIED (merged #209) | `lib/session.logout.test.ts` 7; live behaviour unchecked |
| S-OWNER-STATE | Public list said the owner had a code when none existed; malformed body answered as "no code" | FIXED BUT NOT FULLY VERIFIED (#208, #210) | `owner.state` 9, `signin.body` 4 |
| S-GENERIC | Non-owner sign-in told apart seat unknown, no code and wrong code | FIXED BUT NOT FULLY VERIFIED (#208) | one sentence, one hash check on every path, reasons only in the server log |
| S-UNKNOWN-LOCK | Unknown seat names are never locked after repeated misses | ACCEPTED RISK | seat list is public; a record per unknown name is an attacker-controlled growth; per-source limits bound the work; review after #211 and firewall rules |
| S-RATE | Request limit was per server instance | NEEDS OWNER APPROVAL (#211 open; SQL not applied) | code falls back to the old limit until the SQL exists |
| S-CHALLENGE | A passkey challenge cookie stayed valid ten minutes and could be replayed | FIXED BUT NOT FULLY VERIFIED (#218 open) | one-time use, fail closed; library cryptography and a real device untested |
| S-COUNTER | A passkey counter that went back was not checked by us | FIXED BUT NOT FULLY VERIFIED (#218 open) | tested as a function only |
| S-SPARE | Spare codes were 32 bits with an unsalted fast hash | FIXED BUT NOT FULLY VERIFIED (#219 open) | new codes 80 bits, scrypt; old codes still work, so old weak codes remain until their owners make new sets (plan in `docs/security/spare-codes.md`, needs approval) |
| S-SETUP-CLOCK | People locked out of authenticator setup by a wrong phone clock or time zone | FIXED BUT NOT FULLY VERIFIED (#214, #215, #217 merged) | not tried with a real authenticator app by me |
| S-MATCHED-PATH | `X-Matched-Path` response header | NOT FIXED (platform header) | cannot be removed from the app; low risk |
| S-SECURITY-TXT | No `security.txt` | NEEDS OWNER APPROVAL | needs a monitored contact and expiry (#220) |
| S-FIREWALL | No edge rate-limit rules | NEEDS OWNER APPROVAL | suggested rules in #220 |
| S-TENANT-DB | Tenant isolation in the core database | FIXED BUT NOT FULLY VERIFIED | `bash db/test.sh` 66 SQL and 3 shell tests pass locally (#221); not run against production |
| S-TENANT-LEGACY | Older record store isolates companies by record name, not by the database | NOT FIXED | needs the phased move into `core` (C-LOCK, C-LEGACY-KEY), owner approval |
| S-RECOVERY-STRICT | Recovery never tested on a real phone; strict device check not on | NEEDS OWNER APPROVAL | test first, then set `MAVREN_DEVICE_CHECK=strict` |
| S-PENTEST | No independent penetration test | NOT FIXED | founder to commission |
| S-CI | CI cannot run (GitHub billing) | NOT FIXED | founder to fix billing; until then no change is independently checked |

- PR-F1b (2026-12-14): logistics-to-stock reconciliation questions added in code (`db/core/066_stock_trip_flags.sql`, test 68 passes locally; depends on unapproved 064). Not applied; thresholds unmeasured. Category: Medium risk until applied and tuned. Supplier risk holds not started.

- PR-F1a (2026-12-14): hired-equipment payment above certified value is now held in code (`db/core/065_hire_payment_hold.sql`, test 67 passes locally). Not applied to production: waiting for approval, see `docs/security/migration-065-approval.md`. Category: Medium risk until applied. The remaining Phase 2 items (logistics-to-stock reconciliation, supplier risk holds) are not started.

- PR-F1c (2026-12-14): supplier risk holds in code (`db/core/067_supplier_account_hold.sql`, test 69 passes locally). Not applied to production; needs 065 first. Category: Medium risk until applied. Phase 2 code items now all built but none applied.

- PR-G1a (2026-12-14): sites, departments and project placement in code (`db/core/068_sites_departments.sql`, test 70 passes locally). Not applied; no screen uses it. Group roll-up, site-scoped roles and legacy group migration are NOT built. Design in `docs/OASWARD_ENTERPRISE_STRUCTURE.md`. Category: foundation only.

- PR-E1a (2026-12-14): document intelligence first layer in code (`lib/docintel.ts`, 7 tests pass locally, synthetic text; one synthetic PDF and PNG checked by hand). Not connected to uploads, no storage, no production worker, no external AI. Design and open decisions in `docs/OASWARD_DOCUMENT_INTELLIGENCE.md`. Category: Medium risk if anyone presents it as live.

- PR-U1 (2026-12-15): owner Home redesigned (see `docs/OASWARD_OWNER_HOME_REDESIGN.md`). Verified in a browser harness only, not in the real app; navigation restructure, charts, onboarding states and company switcher not done. Category: Medium risk until checked in the real app on a preview deployment.

- PR-G2a (2026-12-14): investigations queue in code (`db/core/069_case_queue.sql`, test 71 passes locally): source, assignee, due date, overdue and unassigned call-outs. Not applied; no screen calls it yet. Category: foundation only.

- PR-H1 (2026-12-16): payment freeze across both payment systems and permanent refused-attempt records in code (`db/core/070_payment_freeze.sql`, `071_security_attempts.sql`; development only, NOT approved for production, applied only to throwaway databases). Tests 72 to 75 pass locally. Real-phone recovery and real notification delivery are NOT tested. See `docs/OASWARD_PAYMENT_FREEZE_AND_SECURITY_AUDIT.md`.

- Correction 2026-12-18: the freeze migrations are numbered 071 (freeze), 072 (security attempts) and 073 (step-up and time-step claim) because main already holds 070. Entries above that say 070 or 071 mean 071 and 072. Development only, NOT approved for production. Read-only check of the production project showed none of them applied.

- Final correction 2026-12-18: the held-payments API no longer hides UNKNOWN, NOT_INSTALLED or NOT_USED behind `frozen: false` (explicit state; release fails closed). The 071 rollback memo is corrected (5 triggers, 9 functions, 1 table) and tested; 073 has a tested forward-recovery plan (no rollback). OPEN, MEDIUM: refusals in the payables route, bill-book release refusals and several owner-gated routes are not recorded in the core security record (attempt visibility only; the refusals themselves hold). Recommended as a separate task.

- 2026-12-18 HIGH (071 rollback after 073 removed freeze enforcement): fixed in `db/core/rollback/071_payment_freeze.down.sql` (executable guard, tested by `db/tests/80`). Throwaway databases only; independent review found one further issue (stale snapshot) which was fixed and tested. Not applied anywhere persistent.

- 2026-12-19: second review of the 071 reversal found and fixed: stale-snapshot bypass of the freeze guard itself (MEDIUM), 073 without 071 reported complete (MEDIUM), reversal deadlocking legitimate freeze operations (LOW/MEDIUM). Tests 80 and 81. OPEN, LOW: permitted pre-073 reversal can deadlock with a concurrent writer (one side aborted, all or nothing); do it in a maintenance window.

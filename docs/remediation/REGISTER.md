# Oasward remediation register (live)

Last updated: 26 Dec 2026. Source revision for every statement below: GitHub `main` = `7c8bfb4f8bc58ef658cf4d5594001649899b8fae` unless a PR is named. Production app = Vercel deployment `dpl_8ageyNR4RY4xTGbnJz48P1pHuvJe` built from that same commit (verified 26 Dec). Production database migration history (read-only list, 26 Dec) = 73 entries ending `073_freeze_step_up`; **074 onward are NOT applied**. Vercel firewall (read-only): rule "Sign-in rate limit" on `/api/enter` (120 requests/minute/IP) active; managed rule groups are in **log** mode only.

Status words: CONFIRMED, PARTIALLY CONFIRMED, FIXED LOCALLY, PR OPEN, MERGED, PRODUCTION VERIFIED, FALSE POSITIVE, OUTDATED, NOT REPRODUCED, NOT TESTED. "Independent review" is **none** for every row: only the author (an AI) and one AI sub-reviewer have looked; no human specialist has.

## Reconciliation of source, deployment and database
| ID | Fact | Status |
|---|---|---|
| S-1 | Git main = deployed app commit (7c8bfb4) | PRODUCTION VERIFIED (Vercel metadata) |
| S-2 | Migrations 074, 075, 076 are merged in Git but not applied in production | PRODUCTION VERIFIED (migration list) — so hire-claim freeze gap (074), public freeze-lock formula (075) and notification fix (076) are live-exposed |
| S-3 | An earlier note said "production stops at 063, no freeze tables" | OUTDATED: 071-073 are applied (list shows them) |
| S-4 | Earlier claim "no firewall rule" | OUTDATED: a sign-in rate-limit rule exists. The in-memory per-instance limiter in the app still exists; managed rule groups only log |
| S-5 | App at 7c8bfb4 may call database objects from 074-076 that production lacks | NOT TESTED (to do: grep call sites and exercise against a 073-level database) |

## Findings
| ID | Sev | Finding | Status | Repro | Root cause | Fix / test / PR | Remaining risk |
|---|---|---|---|---|---|---|---|
| R-01 | Critical | 4-person ghost-worker collusion and 10x raise raise 0 flags | CONFIRMED | PR #252 `06_payroll_projects.sql` + detection row | detection rules do not combine relationships, timing and missing independent work evidence | none yet | high |
| R-02 | Critical | Administrator can edit confirmed hire days (app login cannot) | FIXED LOCALLY, PR OPEN | #252 `GAP:` row | no immutability trigger on `hire_logs` | #255 migration 080 (guard, request/verify/owner-apply correction workflow, append-only history); tests 99, 100 (8 concurrent rounds, fails without the lock), 101 (rollback keeps history); PG16 + PG17 full suite ok. The #252 `GAP:` row is NOT yet flipped (needs 080 in that suite) | not applied; superuser who disables triggers is not stopped (history still records the change); no independent review |
| R-03 | Critical | Same file hash accepted for another subject | FIXED LOCALLY, PR OPEN | #252 | no per-tenant uniqueness/related-subject check | #257 migration 081: reuse link + third-person ruling before acceptance, same file/same subject refused; tests 102-104 (negative controls), PG16 full suite ok, PG17 ok (one fixture fixed and re-run alone) | not applied; reuse is compared inside one company only; three colluding role holders can still pass it; no independent review |
| R-04 | High | Future-dated evidence accepted | FIXED LOCALLY, PR OPEN | #252 | no upper bound on captured-at | #257 (081): refused beyond 5 min; capture and custody times forced to the server clock; test 102 | not applied |
| R-05 | High | Evidence changed after acceptance | FIXED LOCALLY, PR OPEN (state edits were possible; content was already immutable) | #257 test 102 | state column could be set directly | #257 (081): state guard (forward only, final states), TRUNCATE guard, supersession as the only replacement | not applied; superuser with the switch set by hand |
| R-06 | High | One reviewer advancing every evidence stage / submitter controlling verification | CONFIRMED (the app did all three steps for one person in one click; auditor checked and accepted in ~25 fixtures) -> FIXED LOCALLY, PR OPEN | #257 | no stage separation | #257 (081): accepter must differ from submitter and checker; consumer triggers refuse submitter/accepter as verifier; app now checks then a second person accepts | not applied; worker verification not covered (no evidence id stored) |
| R-07 | Critical | Deleting the latest audit events, or rewriting history consistently, is not detected | FIXED LOCALLY, PR OPEN | #252 `GAP:` | chain only checks internal consistency, no outside anchor | #258 migration 082: anchors, owner receipt lines, status and receipt check; tests 105-107 pass PG16+PG17 (suites 101/0); GitHub Actions run 52296014638 on the branch: all 6 jobs success (one run). LIMIT: detection reaches only back to the newest copy kept outside the database; automatic outside publication not done (a decision, may cost money). Not applied to production; no independent review | high |
| R-08 | High | verify_quantity accepts count above authorised | FIXED LOCALLY, PR OPEN | #252 | missing bound | #253 migration 079 + tests | not applied; no human review |
| R-09 | Medium | Invoice number case variants; one document backs two invoices | FIXED LOCALLY, PR OPEN | #252 | missing checks | #253 | as above |
| R-10 | Low | verified count 0 accepted | CONFIRMED | #252 `GAP:` | may be legitimate (empty truck) | decision needed | low |
| R-11 | High | PO to a different supplier than quoted | NOT TESTED | needs second verified supplier | check exists in code (`quotation_mismatch`) | none | unknown |
| R-12 | High | Fuel/stock detection raised 0 flags | NOT TESTED (single-event probe only; not proof) | #252 | no realistic scenario set yet | none | unknown |
| R-13 | High | Requester who also holds the send right | NOT TESTED | needs a role combination fixture | - | none | unknown |
| R-14 | High | Refusals recorded in a separate transaction | MERGED (#238) but NOT TESTED by me; migration 072 applied in production | - | - | - | PRODUCTION VERIFIED not claimed |
| R-15 | High | Sign-in guessing scales with instances | PARTIALLY CONFIRMED: firewall rule exists; in-process limiter per instance remains | read-only config | - | none | medium |
| R-16 | Medium | Managed firewall rule groups are log-only | CONFIRMED (read-only config) | - | configuration | none (needs owner decision) | medium |
| R-17 | High | 7 security-definer functions executable by PUBLIC | CONFIRMED in production (read-only) | PR #245 | default privilege | #245 migration 077 | not applied |
| R-18 | Medium | `step_up_spend_ctx` has no row-level security | CONFIRMED in production | #246 | omitted | #246 migration 078 | not applied |
| R-19 | Medium | `/api/enter` disclosed seat counts before sign-in | PR OPEN | tests in #243 | - | #243 | not deployed |
| R-28 | High | CI jobs `secrets` and `database` failed on every PR once Actions ran | MERGED (#256, a4f0fc2); independent-runner result seen on the PR branch (GitHub Actions run 52181784445: all 6 jobs success, including database foundation tests, signed-in journey, restore drill and detection measurement) | user report 27 Dec; run 52063347272 | gitleaks flagged 3 test constants; workflow ran DB tests before `npm ci`; the journey had never run in CI and had two stale fixtures (sample PDF 39 bytes vs the 40-byte file-check minimum; second owner six-number in one 30 s window is a replay) | #256 | not merged; one run only; other PR branches need to pick this up (rebase after merge) to go green |
| R-20 | Low | Owner notice used a browser pop-up | PR OPEN | #244 | - | #244 (4 mutation-checked tests) | not deployed |
| R-21 | Medium | PG16 test 80 case D failed once under heavy load | CONFIRMED once, NOT REPRODUCED since; cause unknown | one failing full run | unknown | #242 fixed an unrelated shared-path defect | open |
| R-22 | Low | `owner.firstkey` race test hard-coded a spare code | FIXED LOCALLY, PR OPEN | cause proven (delay either device) | test assumption | #249 | AI review only |
| R-23 | High | GitHub Actions cannot start (billing notice) | CONFIRMED, BLOCKED (owner to look at billing) | - | - | local runner `scripts/ci-local.sh` (#241) | no CI evidence exists |
| R-24 | High | Backup restore never demonstrated | NOT TESTED: backup files not available here | - | - | - | high |
| R-25 | High | Two books (bill book vs company records) can disagree; headline reads as company money | NOT TESTED (screen review pending) | - | design | - | high |
| R-26 | High | Matched invoice reads as proof of delivery | NOT TESTED (wording review pending) | - | - | - | high |
| R-27 | Medium | Fraud scores are not a catch rate; tuned on the sheet | CONFIRMED by documentation; no sealed evaluation set yet | - | - | evaluation framework pending | - |

Review package, runbooks: #250 (077/078), #251 (074-076). Lock-contention measurements for 077/078 are in #250.

## Update 28 Dec

- #256 (CI fix) merged by the owner. Not deployed anything: merging changes no production data or settings.
- #255 (R-02): GitHub Actions run 52294374410 on the rebased branch, all 6 jobs success. Still draft, no independent review, adversarial `GAP:` row in #252 not yet flipped.
- #257 (R-03): the first run after rebase failed only in the signed-in journey (journey accepted evidence with one person, 081 needs two; a retry re-sent the same file and was refused as a duplicate). Fixed (journey follows two-person acceptance; the same person re-sending the same file gets their existing record). Unit tests 700/0, journey 11/11 locally. New CI result not yet seen.
- #258 (R-04): see R-07.
- Production unchanged: migrations still end at 073. The freeze-lock stall (app login can hold the freeze lock) is fixed by 075, which is merged in Git but NOT applied; it stays open until the owner approves applying it.

## Production change log

### 2026-12-29 (UTC): migrations 074, 075, 076 applied to production (owner's explicit approval; these three only)
- Backup before: `oasward-backup-2026-12-29.dump` (owner-taken, `pg_restore --list` OK, 1,701 entries). NO restore drill performed.
- Before: migrations ended at `20261219221235 073_freeze_step_up` (73). After: `20261229100343 076_freeze_notification_token` (76).
- Applied, each alone: `20261229100141 074_freeze_hire_claims`; `20261229100158 075_freeze_lock_secret`; `20261229100343 076_freeze_notification_token`. Source files at main 84401a5 (sha256 recorded in the report). Each succeeded; no deviation, no rollback used.
- Schema diff before/after (437 -> 443 objects): added `hire_claim_freeze_guard()` + trigger, `freeze_lock_secret` + trigger, `freeze_life` + trigger; replaced `freeze_lock_key(uuid)` and `set_payment_freeze(...)`; nothing removed, no other grants changed.
- Row counts unchanged (audit events 156, hire claims 1); no tenant frozen; no advisory locks held.
- Not applied: 077-082. No PR merged. No Vercel setting changed. Live deployment unchanged (84401a5, READY); no runtime errors in the hour after.
- Not tested on production (would need a write): freeze/hire-claim behaviour. Verified offline on PG16 + PG17 (tests 71-76, 78-81, 90-92, 94: 14/14).

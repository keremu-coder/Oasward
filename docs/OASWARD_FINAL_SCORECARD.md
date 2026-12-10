# Scorecard (current state, 2026-12-10)

This page describes the product as it is now. Scores are 0 to 10 and are capped by evidence that exists: a control with a passing test that runs against the real database is worth more than a document, and nothing counts as proven against a real customer, a real bank or an outside tester until one has happened. A 5 means "built and tested here, not independently checked". Earlier versions of this page are in git history; they are not the current view.

## Evidence base
- Database: 68 test files run against a fresh Postgres 16 on every change (`bash db/test.sh`), covering tenant isolation, separation of duties, the audit chain, payments, evidence scanning, detection rules and more. All pass locally as of this date.
- Fraud measurement: `bash db/measure/run.sh` runs two labelled sets and fails if detection falls or false alarms rise (see `docs/security/fraud-detection-measurement.md`).
- Application: unit tests, a route sweep with no sign-in, a route-authority check, and signed-in journey tests in CI.
- Production: migrations 001 to 063 applied and checked read-only (91 core tables, all with row-level security). Migration 064 (wider detection) is written and tested locally and is **not applied** pending the founder's approval.
- Not done anywhere: an independent penetration test, a production restore, a real bank, a real customer, a signed-in browser click-through on a phone, load beyond the database payment path.
- CI note: GitHub Actions is currently blocked by an account billing limit, so recent changes were verified locally and not by CI.

## Scores
| # | Standard | Score | Evidence | Not yet shown |
|---|---|---|---|---|
| 1 | Security | 6 | Forced row-level security on every tenant table, functions with fixed search path, route sweep, nonce CSP, dependency audit and secret scan in CI, private-key-free audit receipts | Penetration test; edge rate limit proof |
| 2 | Fraud prevention | 7 | The database refuses one person doing two money steps, two live workers or casual workers on one account, name mismatch on a bank letter, a send by the requester or approver, and cumulative splits; anonymous tips, surprise checks and an outside witness exist | Misuse by a real owner; a pilot |
| 3 | Fraud detection | 5 | Original set 16 of 18 (a 17th is stopped by the approval control); wider set 26 of 26 plus 3 of 3 refused by the database, but that set was written knowing the rules; a holdout written afterwards scored 4 of 14 on first look and 8 of 14 after fixing the defensible gaps | No real data; the holdout is small; recall on unseen shapes is about half at best |
| 4 | False-alarm control | 5 | Look-alikes flagged 5 of 9 (original) and 1 of 8 (wider); ordinary background flagged 10 of 60 mid-size and 6 of 60 small (original rules, unchanged by 064) and 0 of 190 (wider) | Real false-alarm rate unknown; assumed invoice sizes |
| 5 | Missed-fraud reduction | 5 | Misses are found by adding unseen variants; 18 evasion variants closed so far | Unknown unknowns |
| 6 | Financial control | 7 | Six separate money steps, minor-unit amounts, company approval limit, cumulative approval, race tests | Real bank; real money |
| 7 | Independent verification | 3 | Evidence states; the manual rail says "Not verified by a bank" | No bank-authenticated confirmation |
| 8 | Evidence integrity | 6 | Hashes, custody history, quarantine until a scan is recorded, gate photo required, audit chain with an offline checker | No real scan engine configured |
| 9 | Accountability | 7 | Append-only hash-chained audit, offline-verifiable export, signed receipts code, outside witness of owner overrides | Signing key not set; no off-database copy yet |
| 10 | Owner authority | 6 | Owner-only actions, step-up, recovery keys, owner-consent gate, witness | Face ID and recovery not yet tested on a phone; strict device check off |
| 11 | Accuracy and reliability | 3 | Tests pass | No accuracy measured on real data |
| 12 | Explainability | 5 | Flags carry reasons, labels and explanations | Not shown to real owners |
| 13 | Usability | 4 | Phone-first screens fixed from screenshots | No usability or accessibility test |
| 14 | CEO experience | 4 | Morning, decide and offer screens | Not click-tested on a device |
| 15 | Operational practicality | 3 | Pilot guide, kit and manual rail | No real operation yet |
| 16 | Customer value | 2 | Documents | No customer validation |
| 17 | Enterprise readiness | 3 | Brief, security docs, data export for a person and for a company | No pen test, SSO, accessibility or load test |
| 18 | Scalability | 3 | Database payment path about 240 to 260 payments a second on a small test machine | No hosted load test |
| 19 | Maintainability | 6 | Wide test base, audit and secret-scan jobs, dependabot | CI currently blocked by billing |
| 20 | Resilience | 3 | Offline service worker; restore method proven locally | Real-phone offline; production restore |
| 21 | Privacy | 5 | Row-level isolation, sealed account numbers, personal-data export, company export | No lawyer review; no DPIA |
| 22 | Commercial viability | 2 | Brief and pricing guide | No customer, no revenue |
| 23 | Deployment readiness | 5 | Live on Vercel and Supabase, migrations applied and checked, error-alert hook and health check built | No webhook, uptime monitor or on-call person yet |
| 24 | Integration reliability | 3 | Callback route with signature, replay window and idempotency (tested with fakes) | No provider, no sandbox |
| 25 | Business continuity | 3 | Backup and incident documents | Never exercised |
| 26 | Customer onboarding | 3 | Onboarding and offboarding documents | Never used with a customer |
| 27 | Trust | 3 | Honest limits stated; simulated demo labelled | No third-party assurance |
| 28 | Adaptability | 4 | Bank rail behind one interface; rules are data | Other banks, other countries |
| 29 | International readiness | 3 | Currency units per ISO 4217 in code | Local law, language, banks outside Nigeria |
| 30 | Long-term defensibility | 2 | Audit and detection design | No customers, no data advantage yet |

Average: 4.3 of 10. This is an honest current figure, not a target. Items 11, 15, 16, 22, 26 and 30 cannot rise without a real pilot.

## Readiness by stage
| Stage | Verdict |
|---|---|
| Concept quality | Strong |
| Implementation quality | Good for the core |
| Verified test quality | Strong in the database and unit tests; browser, external and real-world checks missing |
| Supervised pilot | Ready once the founder items in `OASWARD_CRITICAL_FINDINGS.md` that touch a pilot are done |
| Unsupervised real money | Not ready |
| Real customer data | Account numbers are sealed; recovery on a phone still to be tested |
| Commercial deployment | Not ready: no bank agreement, no customer validation |
| Enterprise deployment | Not ready |
| International expansion | Not started |

## What would raise the scores
A pilot with real closed cases, an independent penetration test, a production restore, a bank sandbox, the signing key and an off-database copy of the audit receipts, and a lawyer's review.

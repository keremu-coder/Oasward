# Final scorecard

2026-12-02 (re-verified; see `OASWARD_SCORECARD_REVERIFICATION.md`). Scores are 0 to 10 and are capped by what tests actually ran. A document is not evidence of a working control. Where no test exists, the score says so and stays low. Nobody should read a 5 here as "half secure": it means "built, partly tested, not independently checked".

## Test base used for every row
- Database: 43 test runs on a fresh Postgres on every change; all pass (local 2026-12-02; CI green on #132).
- Unit: 366 run locally, 364 pass; the 2 failures are sandbox-only (stubbed passkey package, missing esbuild). CI green.
- Signed-in purchase journey: 10 tests through real routes, cookies and Postgres in CI (server-level).
- Route sweep (no sign-in), labelled detection scenarios (10 cases, written by the builder), browser smoke test on 5 public pages.
- Not run anywhere: signed-in browser click-through (screens), Face ID in a journey, accessibility, load, penetration test, production restore, real-phone offline, real bank, any real customer.

## Scores
| # | Standard | Score | Evidence | Not tested | Next action |
|---|---|---|---|---|---|
| 1 | Security | 5 | Forced row-level security, route sweep, enforced nonce CSP, red-team review, pay-file formula fix | Pentest, edge rate limit, dependency scan, device check strict | Penetration test; confirm rate limit and Dependabot |
| 2 | Fraud prevention | 6 | Database refuses one person doing two payment steps, now also shown end to end through signed-in routes; holds with owner six-number release; bank-reference guards | Real-world misuse; owner as fraudster | Pilot with one company |
| 3 | Fraud detection | 4 | 6 of 6 labelled fraud patterns seen | Only 6 cases, written by the builder; no real data | Run on a real company's history in a pilot |
| 4 | False-positive control | 4 | 2 of 4 look-alikes flagged; owner can explain, flag stays visible | Real false-positive rate unknown | Measure in pilot; tune rules |
| 5 | False-negative reduction | 4 | Two missed patterns found and closed | Unknown unknowns | Add scenarios from real cases |
| 6 | Financial control | 6 | Six separate money steps, amounts in minor units; approval limit now a company policy | Concurrency stress beyond DB tests; no customer has set a limit | Pilot |
| 7 | Independent verification | 3 | Evidence states exist; manual rail marked "Not verified by a bank" | No bank-authenticated confirmation | Bank agreement |
| 8 | Evidence integrity | 5 | SHA-256, custody history, type and byte checks, nosniff; quarantine until a recorded scan says clean (tested with a stand-in service, infected and outage paths in the journey). Not raised: no real engine has run, and the review step was broken in production until #132 | Real engine; content truth | Choose and run an engine; EICAR test |
| 9 | Accountability | 6 | Append-only hash-chained audit; chain check | Production audit review | Auditor walkthrough in pilot |
| 10 | Owner authority | 5 | Owner-only actions, authority model, step-up | Sole-owner fraud; recovery on a phone | Recovery test on phone |
| 11 | Accuracy and reliability | 3 | Tests pass | No accuracy measured on real data | Pilot measurement |
| 12 | Explainability | 5 | Flags carry reasons and details; explanations recorded | User comprehension untested | Show to 3 real owners |
| 13 | Usability | 4 | Screens fixed from real screenshots; phone first | No usability test; no accessibility test | Watch 3 owners use it |
| 14 | CEO experience | 4 | Morning, decide, offer screens exist; the owner's morning view is checked in the journey (server data) | The screens were not clicked; a screen-level fault survived until the journey | Browser click-through |
| 15 | Operational practicality | 3 | Pilot guide and pilot kit, manual rail | No real operation yet | Supervised pilot |
| 16 | Customer value | 2 | Documents only | No customer validation | Pilot with one company |
| 17 | Enterprise readiness | 2 | Brief, security docs | Pentest, load, accessibility, SSO | See standards 1, 18 |
| 18 | Scalability | 2 | Indexed Postgres | No load test | Load test |
| 19 | Maintainability | 6 | CI with three jobs; wide test base | Dependency health | Keep gates; Dependabot |
| 20 | Resilience | 3 | Offline service worker with test; restore method proven locally | Real-phone offline; production restore | Restore drill |
| 21 | Privacy | 4 | Isolation, deletion route, data protection doc | Account numbers still plain; no legal review | Say "key saved"; privacy lawyer |
| 22 | Commercial viability | 2 | Brief and pricing guide | No customer, no revenue | Sell one pilot |
| 23 | Deployment readiness | 4 | Live on Vercel and Supabase, migrations applied | Backups restored; monitoring alerts | Restore drill; alerting |
| 24 | Integration reliability | 3 | Bank adapter; callback route with signature, replay window, idempotency (tests with fakes). Not raised: no provider, field names assumed | No live bank or sandbox | Bank agreement and sandbox test |
| 25 | Business continuity | 3 | Backup and incident docs | Never exercised | Incident and restore drill |
| 26 | Customer onboarding | 3 | Onboarding and offboarding docs | Never used with a customer | Use in pilot |
| 27 | Trust | 3 | Honest limits document; labelled simulated demo | No third-party assurance | Pentest report; pilot reference |
| 28 | Adaptability | 4 | Bank rail behind one interface; rules are data | Other banks, other countries | Second bank adapter when known |
| 29 | International readiness | 2 | Currency codes on money | Local law, language, banks outside Nigeria | Not before Nigerian pilot |
| 30 | Long-term defensibility | 2 | Audit and detection design | No data advantage yet, no customers | Collect labelled outcomes from pilots |

Average: 3.8 of 10.

## Readiness by stage
| Stage | Verdict |
|---|---|
| Concept quality | Strong |
| Implementation quality | Good for the core; gaps listed above |
| Verified test quality | Partial: database and unit strong, browser and external checks missing |
| Production readiness | Not ready for unsupervised real money |
| Supervised pilot | Ready, once the founder P0 items are done and checked |
| Real customer data | Not before account numbers are sealed and recovery is tested |
| Commercial deployment | Not ready: no bank agreement, no customer validation |
| Enterprise deployment | Not ready |
| International expansion | Not ready; do not start |

## Recommendation
- **Strong:** separation of duties enforced by the database, tenant isolation, audit chain, honest labelling of what is simulated.
- **Weak:** nothing independent confirms a payment; detection is measured on 10 cases; no real user has run it.
- **Next action:** you finish the P0 list, then run one supervised pilot.
- **Stop building:** new screens and new documents. There are enough.
- **Prioritise:** the pilot, the bank conversation, the penetration test.
- **Greatest value:** labelled outcomes from real cases, which no competitor can copy quickly.
- **Greatest risk:** a real company trusting "protected" when the bank step is not independently confirmed.

# Execution scoreboard

> Historical: work done up to 2026-12-02. For what is built now see `OASWARD_PRODUCT_CAPABILITY_MATRIX.md` and `OASWARD_LAUNCH_GATES.md`.

2026-12-02. Status words: Done (built, tested, merged), Partly (some of it), Open, Blocked (needs you or a third party). "Done" never means "proven with a real customer or a real bank".

## Completed work
| Area | Status | PR | Honest note |
|---|---|---|---|
| Bank rail, three providers and guards | Done | earlier | Real bank confirmation Blocked on an agreement |
| Detection quality report and screen | Done | earlier | Not run in a signed-in browser |
| Two missed fraud rules (split payments, near-duplicates) | Done | earlier | Now reads the company approval limit |
| Flag explanations | Done | earlier | Owner only; flag stays visible |
| Route authorization sweep | Done | earlier | |
| Nonce CSP, enforced | Done | earlier | Inline styles still allowed |
| Pay-file formula injection fix | Done | #126 | |
| Red-team review, scorecard | Done | #126, #127 | Scores capped by tests that ran |
| Configurable approval limit (company policy, 24h delay on raises) | Done | #128 | Tested in database and unit tests and in the journey; no customer has used it |
| Classification labels on findings | Done | #129 | Mapping is builder judgement, accuracy unmeasured |
| Bank callback route (signature, replay window, idempotency, exact match) | Done, not live | #130 | Tested with fakes. No provider, no sandbox; field names assumed. Not claimed live |
| Evidence malware-scan quarantine | Done, no real engine | #131 | Tested with a stand-in service. No real engine has run |
| Signed-in purchase journey test in CI | Done (server-level) | #132 | 10 tests, real routes, real cookies, real Postgres. Not a browser click-through; no Face ID |
| Fix: document review failed in production | Done | #132 | Found by the journey; production code follows main |
| Mismatch resolution record (owner writes what was found; payment stays a mismatch) | Done, screen not click-tested | this PR | Migration 043 applied to production, additive |
| Owner export of company records | Done | this PR | JSON, no account numbers; tested in the journey |
| Pilot kit | Done (written) | this PR | Never used with a customer |
| Re-verification of scorecard claims | Done | this PR | `OASWARD_SCORECARD_REVERIFICATION.md` |

## Awaiting you (nothing here is marked done on your behalf)
| Area | Status | Waiting for |
|---|---|---|
| Account-number encryption | Blocked | You say "key saved" |
| Device check strict | Blocked | Face ID working on your phone |
| Owner recovery phone test | Blocked | You |
| Real scan engine and EICAR test | Blocked | You choose and run it |
| Bank agreement, sandbox, callback secret, system seat | Blocked | You and a provider |
| Edge rate limit, Dependabot | Blocked | A screenshot from you; cannot be verified from here |
| Penetration test | Blocked | You hire it |
| Lawyer review, pilot terms | Blocked | You |
| A real pilot customer | Blocked | You |

## Open engineering
| Area | Status | Note |
|---|---|---|
| Signed-in browser click-through | Open | Server-level journey exists; screens are not clicked |
| Company closure | Open | Needs your retention decision |
| Accessibility, load | Open | |

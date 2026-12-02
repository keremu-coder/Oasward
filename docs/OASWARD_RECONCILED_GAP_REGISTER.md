# Reconciled gap register

Checked against source on 2026-11-30. Old documents (`EXISTING_IMPLEMENTATION_AUDIT.md`) describe the earlier single-ledger system and are partly out of date: the newer `core` database enforces row-level security (forced) on its tables, has sealed audit chains, and has the modules listed below. The old audit is not corrected here line by line.

## Verified in source and tests
- Core database: 43 migrations (001–043; production lists 43 after 043 was applied 2026-12-02). 44 database test runs all pass locally (2026-12-02) and CI was green on #132. Unit tests run locally 2026-12-02: 366 run, 364 pass; the 2 failures are sandbox-only (passkey package stub, esbuild missing). Production: 67 of 71 core tables have forced row-level security; the other 4 (role_permissions, legacy_orgs, bank_reference_index, bank_callbacks) cannot be read or written by the app logins at all (checked), only through database functions.
- Detection rules in code: insider_flags (7 rules plus later ones: heat-number reuse, stock short on delivery, casual account match, casual sheet spike, hire paid over certified), supplier_flags (7), fuel, trip, payroll, project flags.
- Evidence objects carry a SHA-256, submitter, custody history and state; states include INDEPENDENTLY_VERIFIED. A hash is not proof the content is true.
- Payments: separate request, approval, instruction, submission, confirmation and reconciliation; confirmer cannot reconcile. Real bank confirmation does not exist (see BANK_RAIL.md).
- Security headers set (HSTS, X-Frame-Options, CSP).

## Gaps
| ID | Gap | Pri | Status | Depends on |
|---|---|---|---|---|
| G1 | Two labelled fraud patterns missed | P1 | Closed in 038. The limit is now the company policy (migration 040, #128); proven with tests, not with a customer | Me |
| G2 | Two known false positives (recurring rent; sister companies' shared account) | P1 | Owner can now explain them (migration 039): flag stays visible, marked, expires. Not run in a browser | Me |
| G3 | Detection quality report has no screen | P1 | Screen built (/detection-quality, owner and auditors); not run in a browser | Me |
| G4 | No bank-authenticated confirmation | P0/P1 | Callback route built with signature check, 5-minute window, forever-idempotent event ids, exact-one reference match (migration 041, #130); tested with fakes only. Not live: no provider, no sandbox, field names assumed | Bank agreement (you) |
| G5 | Account numbers still plain until key saved | P0 | Built, waiting | You (key) |
| G6 | Device check relaxed in production | P0 | Open | You |
| G7 | Owner recovery not run on a phone | P0 | Open | You |
| G8 | No end-to-end browser test | P1 | Partly closed: CI loads 5 public pages in Chromium (smoke), and a signed-in purchase journey now runs through the real route handlers, signed cookies and a real Postgres in CI (#132, 10 tests). It is server-level, not a screen click-through, and does not exercise Face ID. A true signed-in browser click-through is still open | Me |
| G9 | No malware scanning on evidence files | P1 | Built (migration 042, #131): files quarantined as pending until a recorded scan says clean; infected stays infected; outage never means clean; tested incl. the journey with a stand-in service. No real engine run: the founder must choose and run ClamAV or a vendor service and do an EICAR test | You (engine), me (wiring) |
| G10 | No independent penetration test | P1 | Not done | You |
| G11 | Detection findings carry no classification label | P1 | Built (#129): labels on supplier-watch and investigation chips. The mapping is builder judgement, unmeasured | Me |
| G12 | No performance or load test at enterprise volume | P2 | Not done | Me |
| G13 | Accessibility not tested | P2 | Not done | Me |
| G14 | Money in legacy ledger is whole naira in JS numbers; core uses minor units | P2 | Core fine | Me |
| G16 | CSP allowed inline scripts | P1 | Closed: per-request nonce policy, report-only first, then enforced. Style attributes still allow inline styles. Public pages checked in a real browser in CI; signed-in screens checked by hand on one phone | Me |
| G17 | No edge rate limit; no dependency scan | P0/P1 | Blocked: Vercel firewall change refused; registry unreachable. Steps in founder register | You |
| G15 | AI assistant not implemented, so no AI defenses needed yet; prompt-injection design must precede any AI feature | P2 | By design | Me |

Not yet audited in this pass: mobile projects, every API route's authorization (direct-API tests incomplete per old audit), dependency vulnerability scan, CSP strictness, rate limits.


2026-11-30: the founder said the edge rate-limit rules and Dependabot are done. Neither could be verified from here (the live firewall still showed no custom rules; GitHub settings are unreadable). Treated as unverified until a screenshot or a 429 test confirms.


Found by the browser smoke test (2026-12-01): a bundled library tries `Function("return function*(){}")` as a feature test, inside try/catch. The content security policy blocks it and the library carries on. Harmless, and allow-listed in the smoke test by chunk name; any other violation fails the test.
| G18 | Document review always failed in production (row lock the app login may not take) | P0 | Found by the journey test 2026-12-02; fixed and merged in #132. Production code redeploys from main. Before this, accepting any uploaded file from the app could not complete | Closed |
| G19 | A payment confirmation that differs from the instruction has no recovery step | P1 | Partly closed (migration 043): the owner can record a written resolution; payment stays a mismatch. Database test and route refusals tested; the screen form is not click-tested | Me |
| G20 | No self-service export or company closure | P1 | Export built (owner downloads records as JSON; account numbers and file locations left out; tested in the journey). Company closure still open and needs a retention decision | Me, then you |

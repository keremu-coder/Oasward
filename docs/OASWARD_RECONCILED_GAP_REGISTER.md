# Reconciled gap register

Checked against source on 2026-11-30. Old documents (`EXISTING_IMPLEMENTATION_AUDIT.md`) describe the earlier single-ledger system and are partly out of date: the newer `core` database enforces row-level security (forced) on its tables, has sealed audit chains, and has the modules listed below. The old audit is not corrected here line by line.

## Verified in source and tests
- Core database: 39 migrations (001–039; production lists the same 39, read-only check 2026-12-01), 40 test files (one is a helper), all passing locally and in CI on the last merge. Unit tests: 331 of 334 pass locally (2 known local failures from a missing package, 1 skipped).
- Detection rules in code: insider_flags (7 rules plus later ones: heat-number reuse, stock short on delivery, casual account match, casual sheet spike, hire paid over certified), supplier_flags (7), fuel, trip, payroll, project flags.
- Evidence objects carry a SHA-256, submitter, custody history and state; states include INDEPENDENTLY_VERIFIED. A hash is not proof the content is true.
- Payments: separate request, approval, instruction, submission, confirmation and reconciliation; confirmer cannot reconcile. Real bank confirmation does not exist (see BANK_RAIL.md).
- Security headers set (HSTS, X-Frame-Options, CSP).

## Gaps
| ID | Gap | Pri | Status | Depends on |
|---|---|---|---|---|
| G1 | Two labelled fraud patterns missed | P1 | Closed in 038; limit is hard-coded at NGN 1,000,000, should read company policy | Me |
| G2 | Two known false positives (recurring rent; sister companies' shared account) | P1 | Owner can now explain them (migration 039): flag stays visible, marked, expires. Not run in a browser | Me |
| G3 | Detection quality report has no screen | P1 | Screen built (/detection-quality, owner and auditors); not run in a browser | Me |
| G4 | No bank-authenticated confirmation; no webhook route | P0/P1 | Open | Bank agreement |
| G5 | Account numbers still plain until key saved | P0 | Built, waiting | You (key) |
| G6 | Device check relaxed in production | P0 | Open | You |
| G7 | Owner recovery not run on a phone | P0 | Open | You |
| G8 | No end-to-end browser test | P1 | Partly closed: CI now builds the app and loads 5 public pages in Chromium (scripts/smoke.mjs). It checks status, headers, script and policy errors, and that API routes are closed to strangers. The signed-in purchase journey is still not driven through screens | Me |
| G9 | No malware scanning on evidence files | P1 | Not found in source | Me (provider) |
| G10 | No independent penetration test | P1 | Not done | You |
| G11 | Detection findings carry no classification label (information required / control deviation / anomaly ...) | P1 | Not found in source | Me |
| G12 | No performance or load test at enterprise volume | P2 | Not done | Me |
| G13 | Accessibility not tested | P2 | Not done | Me |
| G14 | Money in legacy ledger is whole naira in JS numbers; core uses minor units | P2 | Core fine | Me |
| G16 | CSP allowed inline scripts | P1 | Closed: per-request nonce policy, report-only first, then enforced. Style attributes still allow inline styles. Public pages checked in a real browser in CI; signed-in screens checked by hand on one phone | Me |
| G17 | No edge rate limit; no dependency scan | P0/P1 | Blocked: Vercel firewall change refused; registry unreachable. Steps in founder register | You |
| G15 | AI assistant not implemented, so no AI defenses needed yet; prompt-injection design must precede any AI feature | P2 | By design | Me |

Not yet audited in this pass: mobile projects, every API route's authorization (direct-API tests incomplete per old audit), dependency vulnerability scan, CSP strictness, rate limits.


2026-11-30: the founder said the edge rate-limit rules and Dependabot are done. Neither could be verified from here (the live firewall still showed no custom rules; GitHub settings are unreadable). Treated as unverified until a screenshot or a 429 test confirms.


Found by the browser smoke test (2026-12-01): a bundled library tries `Function("return function*(){}")` as a feature test, inside try/catch. The content security policy blocks it and the library carries on. Harmless, and allow-listed in the smoke test by chunk name; any other violation fails the test.

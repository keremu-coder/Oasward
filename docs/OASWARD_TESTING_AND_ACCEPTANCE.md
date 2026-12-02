# Testing and acceptance

Counts marked "local, 2026-12-02" were run in the build sandbox that day; everything else is from CI on the latest merge. All three CI checks (check, database, browser) were green on #132.

- **Database tests:** 43 runs (42 SQL files, one of which is a helper, and one concurrency script; local, 2026-12-02: all 43 ok, none failing) run against a fresh Postgres on every change (`bash db/test.sh`). They cover separation of duties, holds, audit chains, row-level security, sealing, the demo flag, the bank-reference rule, detection quality and flag explanations.
- **Unit tests:** local, 2026-12-02: 366 run, 364 passing, 2 failing. The two failures are sandbox-only: a passkey package stub ("By default the owner cannot skip the face") and `lib/screens.test.ts` (esbuild missing). CI installs both packages and was green.
- **Signed-in purchase journey (new, #132):** `bash db/journey.sh`, 10 tests, run in the CI `database` job against a real Postgres with all 42 migrations. It signs in as eight real seats and drives the real route handlers: request, approval, supplier verification with independent bank proof, quotation, order, delivery evidence, invoice, held payment and owner release (with the owner's six numbers), approval, instruction, bank reference, confirmation, reconciliation, audit trail, owner morning view; then refusals (no sign-in, cross-site, forged cookie, wrong seat, repeats, out-of-order steps), an infected upload and a scanner outage. It is server-level, not a browser click-through. It found one real production bug (document review always failed) that no earlier test had caught.
- **Route sweep:** every API route called with no sign-in; none answers success outside sign-in and register (`lib/routes.sweep.test.ts`).
- **Labelled detection scenarios:** 6 fraud patterns seen of 6; 2 of 4 legitimate look-alikes flagged (db/tests/38).
- **Restore drill:** method proven on a local database only.

## Not performed
The full purchase journey in a browser (CI runs one click path: budget, request, approval, nine screens, accessibility scan with 0 findings, 400-read load check p95 216 ms on a CI runner), passkey/Face ID steps, independent accessibility audit, load at production scale, real-phone offline, penetration test, production restore, concurrency stress beyond the database tests, mobile store builds.

## Acceptance for a supervised pilot
All of the founder register P0 items done and checked; one company, one month, cases closed by someone other than the opener; review of this report for the rules that fire most.

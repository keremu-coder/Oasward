# Testing and acceptance

Counts are from CI on the latest merge unless marked.

- **Database tests:** 40 files (one is a helper) run against a fresh Postgres on every change (`bash db/test.sh`). They cover separation of duties, holds, audit chains, row-level security, sealing, the demo flag, the bank-reference rule, detection quality and flag explanations.
- **Unit tests:** 341 at the last full CI run, 340 passing; 1 skipped. Locally two fail only because a package cannot be installed in the build sandbox.
- **Route sweep:** every API route called with no sign-in; none answers success outside sign-in and register (`lib/routes.sweep.test.ts`).
- **Labelled detection scenarios:** 6 fraud patterns seen of 6; 2 of 4 legitimate look-alikes flagged (db/tests/38).
- **Restore drill:** method proven on a local database only.

## Not performed
Browser end-to-end journeys, accessibility, load and performance, real-phone offline, penetration test, production restore, concurrency stress beyond the database tests, mobile store builds.

## Acceptance for a supervised pilot
All of the founder register P0 items done and checked; one company, one month, cases closed by someone other than the opener; review of this report for the rules that fire most.

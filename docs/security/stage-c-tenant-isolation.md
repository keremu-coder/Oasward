# Stage C: tenant isolation evidence (13 December 2026)

## Database layer (run locally, throwaway Postgres 16, schema files `db/core/001` to `064`)
`bash db/test.sh`: **66 SQL tests and 3 shell tests, all passed.** This includes `01_tenancy.sql`, `65_isolation_sweep.sql` (as the app login with company A named, no tenant table shows a row of company B or any row when no company is named, no tenant table without row-level security is readable, the app login cannot write a tenant table directly) and the three concurrency/race tests (`05`, `47`, `49`).
Limits: this proves the repository's schema, not the production database. Migration 064 is part of this local run and is **not approved for production**; production has 001 to 063. The production database was not touched.

## Application layer (the older record store; two synthetic companies, local)
`lib/tenant.isolation.test.ts` (2 tests, pass), alongside the existing `seats.test.ts` (a code and an added person belong to one company), `ceo.seat.test.ts` (a CEO sees only their company) and `session.logout.test.ts` (ending a sign-in in one company never ends the same seat in another):
- repeated wrong tries on a seat in company A lock it there; the same seat name from the same source still signs in to company B;
- A's code does not open B and B's code does not open A;
- a cookie for A is a seat in A, a cookie for B a seat in B;
- changing a code in B ends B's sign-ins; the same seat name in A stays signed in.

## Not covered
- The shared record store keeps about 13 records for all companies (strikes, keys, factors, codes, group...), isolated by the scope in each record's name and not by the database. That is the open item C-LOCK/C-LEGACY-KEY in the gap register: moving those flows into the core database (where row-level security enforces it) is the real fix and needs the owner's approval of the phases.
- No test ran against production or against a real second customer.
- Typecheck, lint, build and CI did not run.

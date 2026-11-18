# Testing and acceptance

## What was executed (2026-11-18)

Database foundation, local Postgres 16.15, run with `db/test.sh`:

- `01_tenancy.sql`: cross-tenant reads, no-context sees nothing, direct writes refused for the app role, cross-tenant function calls refused, authority cannot be self-granted or granted by an administrator, money checks, no floating-point columns. Passed.
- `02_release_hold.sql`: no role can release; owner without fresh authentication refused; stale and someone else's authentication refused; reason required; missing evidence refused; deliberate override recorded; retry idempotent; reused key refused; closed hold stays closed; reject path; delegated and revoked authority; last authority protected. Passed.
- `03_evidence.sql`: declaration is not independent; submitter cannot verify or accept; permissions per step; accepted evidence cannot be rejected; custody and access recorded; content immutable; evidence unlocks release only for the same subject and type. Passed.
- `04_audit_chain.sql`: append-only; edits and deletions by a privileged operator are detected; checkpoints agree with the chain or are flagged. Passed.
- `05_concurrency.sh`: two simultaneous decisions on one hold produce one winner; a concurrent retry is recognised; 40 concurrent audit writes keep one unbroken chain. Passed.
- Mutation check: the schema was deliberately broken 10 ways (owner check removed, fresh authentication not required, hold not locked, audit lock removed, tenant policy opened up, authentication not consumed, independence check removed, evidence guard removed, audit append-only removed). Every breakage made at least one test fail. One mutation (removing FORCE on row security) was equivalent for the app role and is not a gap.

Application: 173 unit and integration tests passed locally with the webauthn package stubbed. CI was green on the latest merges.

## Not yet tested

Direct HTTP tests of every API route; tenant isolation through the running app; the migration reader and dry run; evidence storage failure; database and queue failure; backup restoration; performance and load; the thirty fraud simulations (none are built); any penetration test.

## Running the database tests

`PGHOST=... PGUSER=... db/test.sh` against any Postgres 16 you can create databases on. It makes and drops a throwaway database and never touches existing ones.

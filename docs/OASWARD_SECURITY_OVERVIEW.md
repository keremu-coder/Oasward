# Security overview

What is true of the code today, each with where to check it. Nothing here is a claim of being unbreakable.

- **Sign-in:** access code, then a six-number device step; passkey option; escalating lockouts (`lib/door.server.ts`, `lib/guard.ts`).
- **Sessions:** signed cookies, revocable; seats scoped to one company (`lib/door.server.ts`).
- **Every request:** same-origin check on state-changing routes; every core route resolves a live seat and permissions before any query (`lib/seatcore.server.ts`); `lib/routes.sweep.test.ts` proves none answers success without sign-in.
- **Authorisation:** decided by the database from role permissions, not by screen code (`core.has_permission`).
- **Company separation:** every core table has row-level security, forced; a company id must be set per transaction (`db/core`, tests in `db/tests`).
- **Money:** separate people for request, approval, instruction, confirmation, reconciliation; critical release needs the owner and fresh step-up; the bank rail marks anything not confirmed by a bank as "Not verified by a bank" (`docs/BANK_RAIL.md`).
- **Audit:** chained, append-only; explanations, evidence custody and holds cannot be edited or deleted.
- **Secrets:** account numbers can be sealed with AES-256-GCM per company; switched on in production (verified 2026-12-08).
- **Headers:** HSTS, nosniff, frame deny, restrictive permissions policy, CSP set per request in `middleware.ts`: scripts run only with that request's random value (no `unsafe-inline` for scripts); inline styles still allowed.
- **Tests:** database tests run in CI on every change (40 files, one a helper); 341 unit tests, 340 passing in CI at the last merge.

Not verified: external penetration test, dependency scan, edge rate limiting, load behaviour, real-phone offline and recovery behaviour, real bank integration, production backup restore.

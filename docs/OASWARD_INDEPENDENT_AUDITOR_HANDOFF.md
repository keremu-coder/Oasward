# Handoff for an independent security tester (draft, 2026-12-08)

No independent audit or penetration test has been done. This is the pack to give the tester.

## What to test
- Repository: `keremu-coder/Oasward`, branch `main`. Current production code is whatever Vercel last built from `main` (check the deployment's commit).
- Live database migrations: 001-053 only. Repository has 054-063; see `docs/OASWARD_MIGRATION_COMPATIBILITY.md`. Tell the tester which are applied on the day.
- Role and permission matrix: seeds in `db/core/001_foundation.sql` and later files that insert into `role_permissions`.
- Tenant isolation: forced RLS with `core.current_tenant()`; tests in `db/tests`. Tests run as superuser, so they assert through functions and explicit filters, not through RLS alone. The tester should test RLS directly as `oasward_app`.

## Evidence to give
- `docs/OASWARD_REMEDIATION_REGISTER.md` (open findings, honest status)
- `docs/OASWARD_DATABASE_SECURITY_REPORT.md`
- `docs/security/fraud-detection-measurement.md` and `docs/evidence/` (synthetic only)
- `docs/OASWARD_TEST_EVIDENCE.md`, CI runs on each pull request (check, database, browser, screens, audit)

## Known open items (do not rediscover)
Device check relaxed until the founder tests Face ID and recovery on a phone; no malware scanner configured; no branch protection; legacy store key; audit receipts are signed only once the founder sets the signing key (no key set yet); no restore drill; no real-data detection rates; bank rail not live (simulated or manual only).

## Rules for the tester
Use synthetic companies only. No real money. No customer data. Report to the founder.

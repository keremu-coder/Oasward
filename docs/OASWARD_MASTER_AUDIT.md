# Master audit (builder's own, 2026-12-09)

Not an independent audit. Index of evidence, and an honest status.

- Isolation: forced row security on all 91 core tables, none without (`docs/OASWARD_TENANT_ISOLATION_REPORT.md`, `65_isolation_sweep.sql`).
- Database security: `docs/OASWARD_DATABASE_SECURITY_REPORT.md`.
- Money controls: `docs/OASWARD_FINANCIAL_CONTROL_TEST_REPORT.md`.
- Fraud detection: `docs/OASWARD_FRAUD_DETECTION_REPORT.md`.
- Evidence and audit chain: `docs/OASWARD_EVIDENCE_INTEGRITY_REPORT.md`.
- Backup and recovery: `docs/OASWARD_BACKUP_AND_RECOVERY.md` (method proven locally only).
- Open blockers: `docs/OASWARD_CRITICAL_FINDINGS.md`, gates in `docs/OASWARD_LAUNCH_GATES.md`.
- Handoff for an outside reviewer: `docs/OASWARD_INDEPENDENT_AUDITOR_HANDOFF.md`.

Status: not globally production-ready. Strong database-level controls with tests; open items are mostly external (keys, restore drill, pen test, legal, pilot).

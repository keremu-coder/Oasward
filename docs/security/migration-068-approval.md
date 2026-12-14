# Migration 068 – sites and departments (approval request, NOT applied)

- **Files:** `db/core/068_sites_departments.sql`, `db/tests/70_sites_departments.sql`.
- **Purpose:** let a company name its sites and departments and place projects on them. See `docs/OASWARD_ENTERPRISE_STRUCTURE.md`.
- **Data impact:** two new empty tables (RLS forced, tenant-scoped), two new nullable columns on `projects` (`site_id`, `department_id`) with composite foreign keys, new functions, new permissions for owner/director/finance/auditor. Existing rows and behaviour unchanged.
- **Backup / rollback:** take a backup first (status unknown, founder to confirm). Rollback: drop the five functions, drop the two project columns and constraints, drop the two tables, delete the two role_permissions rows.
- **Tests:** full SQL suite passes on throwaway Postgres 16 including the isolation sweep (test 65); test 70 fails without 068. Synthetic data only.
- **Downtime:** none expected (adding nullable columns). **Status:** awaiting approval. Builds on 064–067 only in file order; it does not depend on them.

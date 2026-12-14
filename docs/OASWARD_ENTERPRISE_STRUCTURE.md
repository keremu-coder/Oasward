# Enterprise structure: group, company, site, department, project (Phase 4, 2026-12-14)

## Today
- **Company = tenant** in the Core DB (`organizations`). Every table carries `tenant_id` and row-level security is forced; test 65 sweeps every tenant table.
- `legal_entities` exist for owner authority and holds, but no other table is organised by them.
- **Group** exists only in the legacy record store (`group.json`: list of companies, who has which one open). A group owner switches between companies; there is no cross-company query.
- Projects belong to a company. There were no sites or departments.

## Built in this step (migration 068, not applied)
- `sites` and `departments` per company, closed rather than deleted, owner/director only (`site.manage`), logged.
- Projects can be placed on a site and a department of the **same company** (composite keys refuse anything else).
- `core.site_rollup`: projects, budget and spent by site, read-only (`site.watch`: owner, director, finance, auditor).
- Tests: `db/tests/70_sites_departments.sql` (permissions, duplicates, cannot place on another company's site, cannot close a site in use, company B reads none of A's rows). Full SQL suite including the isolation sweep passes locally.

## Not built, with the reasoning
1. **Group roll-up across companies.** The rule that protects customers is that one query never reads two tenants. A group view must be built as one call per company, each under that company's own context and the group owner's explicit authority, then combined in the app, or from a per-company summary table the group owner is allowed to read. This needs a design review and approval before any code, because getting it wrong breaks tenant isolation. Not started.
2. **Site-scoped roles.** A person limited to one site or department is not built. Today roles are company-wide. Adding it means every read path must filter by site, which is a large change; do it per module, starting with stock and payments.
3. **Moving existing modules onto sites** (stock locations, payroll by site, fuel by site). Each needs its own migration and tests.
4. **Legacy group record migration.** Planned as phases into the Core DB, not by replacing the global lease with per-company locks. Not started.

## Honest status
Foundation tables and one read-only roll-up are built and tested locally. Nothing is applied to production and no screen uses them yet. Category: foundation only.

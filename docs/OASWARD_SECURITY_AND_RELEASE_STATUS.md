# Security and release status

Checked 2026-12-03 against GitHub, not against the live database.

- Main: `02f832968a5bbc8ec08e2907bf208b168e26f2ba`. Latest merged security work is PR #143.
- Open: PR #144, branch `support-staff-admin`. Migration 047 is in that branch only.
- Migrations 044, 045, 046 and 047 are not known to be applied to production. The repository documents say 044–046 have not been applied. This session did not connect to Supabase, so the live migration list was not read. Do not treat the repository as proof of the live database.
- No production deploy, secret, or migration was performed in A-047-RACE.
- Merging #144 deploys application code that calls `core.staff_*`. Those calls fail closed until 047 is applied. Do not merge until the founder has decided the migration order.

# Deployment options and recovery (draft, 2026-11-23)

## 1. Shared cloud (now)
One Supabase project (eu-west-2) and one Vercel app; companies separated by row security. Cheapest; right for pilots. Weakness: a platform-wide failure affects everyone.

## 2. Dedicated project per customer
Same migrations applied to a project owned for one customer. Choose when a customer demands data isolation or a different region. Cost: per-project fee, migrations applied N times (script it, run tests first), N sets of keys.

## 3. Private or SSO-protected (later)
Vercel SSO protection or private network access for large customers. Needs a paid plan and the founder's decision (C19). Not built.

## 4. Backup and restore runbook (C15)
Facts from Supabase docs (verify in the dashboard): Pro, Team, Enterprise projects get daily backups (7, 14, up to 30 days). PITR is an add-on (about 2 minutes worst-case data loss; turning it on stops daily backups). Free projects have no automatic backups. Not restored: Storage files, custom role passwords (reset after restore), subscriptions and replication slots.

Plan check: Supabase dashboard, Project settings, Billing. If free, either upgrade before any real customer or take scheduled `supabase db dump` copies stored off-site.

Restore drill (founder, about 30 minutes):
1. Dashboard, Database, Backups: note the latest backup time.
2. Restore to a NEW project (never in place first); wait for it to come up.
3. In the new project, run: `select count(*) from core.audit_events;` and compare with production.
4. Run the audit chain check used in `04_audit_chain.sql` and confirm intact.
5. Reset passwords for roles oasward_core and oasward_app; check that app role cannot write tables.
6. Record date, backup time, time taken, result in the roadmap; delete the test project.

Targets to promise customers only after the drill: data loss up to 24 hours (daily) or minutes (PITR); restore time as measured.

Disaster recovery: restore to new project, repoint Vercel environment variables, redeploy, confirm sign-in.

# Backup and recovery

## What is proven
`db/restore_drill.sh` dumps a filled database, restores it into an empty one, and checks that row counts match across all tables, every audit chain still verifies, and the log is still append-only. It was run on a local database (499 rows, 66 tables at the time). That proves the method, not production.

## What is not proven
- Production backups: depends on the Supabase plan. Point-in-time recovery and retention length have not been confirmed by me. **Founder action:** confirm the plan, take a manual backup before item 8, and run a real restore into a separate project.
- Restoring the sealing key: if `OASWARD_ACCOUNT_KEY` is lost, sealed account numbers cannot be read and must be typed again. Keep two copies outside Vercel.
- Restoring the owner: recovery key made in advance, never run on a phone.
- App recovery: Vercel keeps previous deployments; promote one to roll back.

## Procedure (restore into a new project)
1. Create a new Supabase project. 2. Restore the latest backup into it. 3. Run the checks in `db/restore_drill.sh` against it (row counts, audit chain verification). 4. Point a preview deployment at it and sign in as the owner. 5. Only then decide whether to switch production.
Never restore over production without the checks.

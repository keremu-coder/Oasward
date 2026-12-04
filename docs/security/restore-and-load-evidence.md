# Restore drill and load test: what they prove, and what they do not

Both run against a throwaway Postgres 16 on a 2-core test machine, from the committed migrations. Nothing here touches production.

## Restore drill: `bash db/restore_drill.sh`

Builds a database from the migrations, fills it through the real functions (the demo yard), dumps it (custom format), restores it into a second empty database and checks:
- row counts of every core table match (80 tables, 505 rows in the run);
- **a content hash of every table matches** (new today: the same row count is not the same data);
- the restore is rejected for a **truncated** dump (new today);
- every tenant's audit chain still verifies, and the audit log is still append-only;
- timings printed: dump 0.15 s and restore 0.84 s for this small database (not a statement about production size).

`DRILL_TAMPER=1 bash db/restore_drill.sh` changes one restored row on purpose; the drill then fails with the table named. That shows the content check can fail. Output: `docs/evidence/restore-drill-2026-12-04.txt`.

**Not proven:** that the **production** backup restores. That needs the same steps with a real production backup in an isolated project, and a recorded recovery time. The founder said a fresh production backup was taken and verified earlier; its restore into an isolated project has not been run by me.

## Load test: `bash db/measure/load.sh`

Prepares committed invoices (each with its whole order, delivery, evidence and match chain), then runs the payment lifecycle (request, owner approval, instruction, submit to bank), one invoice per transaction, with pgbench. Output: `docs/evidence/db-load-2026-12-04.txt`. With 840 invoices over 7 companies:

| Run | Clients | Payments | Throughput | Average latency |
|---|---|---|---|---|
| spread over 6 companies | 1 | 120 | 241 per second | 4.1 ms |
| spread over 6 companies | 8 | 600 | 262 per second | 30.6 ms |
| all clients on one company | 8 | 120 | 252 per second | 31.8 ms |

After the runs the script checks the books: 840 payments, 840 SUBMITTED, exactly one payment per invoice, no duplicate bank reference, no broken audit chain. All passed.

**Reading it honestly:** this machine has 2 cores, so more clients do not raise throughput (it is CPU-bound). The one-company run is not slower than the spread run at this size, so the per-company serialisation is not the limit here. It measures the **database functions only**: no network, no web tier, no hosted-database limits, and no bank. It says nothing about how many customers production can carry; a test against a production-like hosted database and the web tier is still needed, and the legacy store lease (not this path) is the known limit (`docs/security/legacy-store-migration-plan.md`).

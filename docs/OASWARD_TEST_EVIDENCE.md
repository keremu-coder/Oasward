# Test evidence

## A-047-RACE (2026-12-03)

Command intended: `bash db/test.sh` with `PGHOST`, `PGUSER` and `PGPASSWORD` pointing at a throwaway Postgres 16.

This session could not install or start Postgres (the sandbox rejected `setgroups` while installing the package). The new script was therefore not executed here. That is not a pass.

The script is `db/tests/47_staff_status_race.sh`. `db/test.sh` runs every `db/tests/*.sh` after the migrations. The GitHub Actions `database` job is the run that counts.

Expected:

- The suspension statement exits non-zero.
- The error text contains `lock timeout`.
- Both `race-a@example.invalid` and `race-b@example.invalid` stay `active`.

`db/tests/47_support_staff_admin.sql` was not modified. It should still pass: a single administrator suspending another does not wait on any other lock.


## A-FRAUD-MEASURE / A-RESTORE-LOAD (2026-12-04)

Commands run locally against Postgres 16 (PGHOST=localhost PGUSER=postgres):
- `bash db/test.sh`: all database tests pass, including the new `51_detection_evasion.sql` (53 ok lines, no FAIL).
- `bash db/measure/run.sh`: `fraud_scenarios=15 detected=8 evasion_scenarios=8 evasion_detected=1 legit_lookalikes=9 legit_flagged=6 background_mid=60 background_mid_flagged=7 background_small=60 background_small_flagged=1`. Raw: `docs/evidence/fraud-eval-2026-12-04.txt`.
- `bash db/restore_drill.sh`: ok, 505 rows in 80 tables, counts and content hashes match, truncated dump refused. `DRILL_TAMPER=1` makes it fail (shown). Raw: `docs/evidence/restore-drill-2026-12-04.txt`.
- `TENANTS=6 PER=120 CLIENTS=8 bash db/measure/load.sh`: 840 payments, books consistent. Raw: `docs/evidence/db-load-2026-12-04.txt`.

Not done: production backup restore, hosted-database load test, insider-flag measurement, a real-world accuracy figure.

## A-DETECT-WIDER (2026-12-05)

Local, Postgres 16: `bash db/test.sh` gave 54 ok lines and no FAIL (new `52_detection_wider.sql`). `bash db/measure/run.sh`: `fraud_scenarios=18 detected=15 evasion_scenarios=11 evasion_detected=8 legit_lookalikes=9 legit_flagged=5 background_mid=60 background_mid_flagged=10 background_small=60 background_small_flagged=6`. Raw: `docs/evidence/fraud-eval-2026-12-05.txt`. Not done: any real-company measurement; production application.

## A-CUMULATIVE (2026-12-05)

Local, Postgres 16: `bash db/test.sh` gave 55 ok lines and no FAIL (new `53_cumulative_control.sql`; the 54 earlier tests are unchanged and pass with 052 in place). Not done: production application; a measurement of how often real companies would be asked for the owner or a director.

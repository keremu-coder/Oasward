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

# Test evidence

## A-047-RACE (2026-12-03)

The race is covered by `db/tests/47_staff_status_race.sh`. `db/test.sh` runs it after the migrations, on a throwaway database.

GitHub Actions Check run [47191821151](https://github.com/keremu-coder/Oasward/actions/runs/47191821151) on commit `e818cc0`:

- check: success
- browser: success
- screens: success
- database: success, including `ok 47_support_staff_admin.sql` and `ok 47_staff_status_race.sh`

The earlier run [47180779039](https://github.com/keremu-coder/Oasward/actions/runs/47180779039) on `a3c1c36` failed only the race script, with `column reference "id" is ambiguous`. That was the test query, not the lock. The fix names `s.id`.

This session could not install Postgres locally. The green database job is the run that counts.

Migration 047 has not been applied to production. This assignment did not deploy.

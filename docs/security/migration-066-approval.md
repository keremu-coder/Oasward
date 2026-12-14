# Migration 066 – stock and trip reconciliation questions (approval request, NOT applied)

- **Files:** `db/core/066_stock_trip_flags.sql`, `db/tests/68_stock_trip_flags.sql`.
- **Depends on 064** (`insider_flags_base` and `insider_flags_extra`), which is itself not approved for production. 066 cannot be applied before 064.
- **Purpose:** four read-only questions added to the existing flags list: `trip_surplus`, `stock_trip_unstarted` (loaded over 24 h, not started), `stock_trip_overdue` (left over 48 h, not received), `driver_repeated_short` (two or more short stock trips in 120 days). They are questions to a person, not verdicts. Existing short-delivery and seal findings are unchanged.
- **Data impact:** none. One new read-only function, and `core.insider_flags` replaced with the same columns.
- **Backup / rollback:** take a backup first (status unknown, founder to confirm). Rollback: re-create the 064 wrapper (base + extra) and drop `core.stock_trip_flags`.
- **Tests:** full SQL suite passes on throwaway Postgres 16 (68 included); test 68 fails without 066. Synthetic data only. False-positive rate is NOT measured; thresholds (24 h, 48 h, 2 trips) are first guesses and need tuning with real pilot data.
- **Not covered yet:** stock issued without any trip, store-to-site reconciliation by project, fuel and inventory baselines.
- **Downtime:** none expected. **Status:** awaiting approval.

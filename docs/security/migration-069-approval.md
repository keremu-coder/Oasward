# Migration 069 – investigation case queue (approval request, NOT applied)

- **Files:** `db/core/069_case_queue.sql`, `db/tests/71_case_queue.sql`.
- **Purpose:** record where a case came from (finding, tip, spot check, hold, manual), assign it with a due date (owner/director decision, assignee must be allowed to investigate), and show a queue with overdue cases and cases nobody has had for three days. Also lets findings about trips, hires, drivers, tips, spot checks and holds be opened as cases (the 066 driver finding could not before).
- **Data impact:** `cases` gets six new columns with safe defaults (`source` = finding, `priority` = normal, others null) and a wider subject-type check. Existing cases are unchanged. Three new functions. Existing `open_case`, `add_case_note` and `close_case` are untouched, so the rules (notes cannot be edited, opener cannot close, two notes by others) still hold.
- **Backup / rollback:** back up first (status unknown, founder to confirm). Rollback: drop the three functions, drop the six columns, restore the old subject-type check.
- **Tests:** full SQL suite passes on throwaway Postgres 16; test 71 fails without 069. Synthetic data only.
- **Not built:** screens for the queue (the investigations route and UI do not call these functions yet), reminders or notifications, a hard block on closing before the due date, linking tips to cases automatically.
- **Downtime:** none expected. **Status:** awaiting approval.

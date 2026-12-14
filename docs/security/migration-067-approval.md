# Migration 067 – hold payments to an account tied to someone else (approval request, NOT applied)

- **Files:** `db/core/067_supplier_account_hold.sql`, `db/tests/69_supplier_account_hold.sql`. Builds on 065 (it replaces `core.request_payment` again, keeping the 065 hire rule). Apply 065 first.
- **Purpose:** the supplier watch already flagged these ties but did not stop money. Now `core.request_payment` raises a critical hold for the owner when the account is shared with another supplier (`account_shared_with_supplier`), was earlier another supplier's (`account_was_other_supplier`), or is a staff member's pay account (`account_shared_with_worker`). The owner can release with a recorded reason (for example, a real group company).
- **Data impact:** none on existing rows; one read-only function plus a replaced function with the same signature. Payments already requested are unchanged.
- **Behaviour to expect:** more payments will go to the owner for a decision. Staff who left still count as a tie; that is deliberate and may need tuning.
- **Backup / rollback:** take a backup first (status unknown, founder to confirm). Rollback: re-apply `request_payment` from `065_hire_payment_hold.sql` and drop `core.account_risk`.
- **Tests:** full SQL suite passes on throwaway Postgres 16; test 69 fails without 067. Synthetic data only. False-hold rate not measured.
- **Not covered:** a supplier with no ties but a stolen or look-alike name (handled by existing name-match gate), supplier risk scoring over time.
- **Downtime:** none expected. **Status:** awaiting approval.

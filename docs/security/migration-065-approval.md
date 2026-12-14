# Migration 065 – hold hire payments above certified value (approval request, NOT applied)

- **File:** `db/core/065_hire_payment_hold.sql`; test `db/tests/67_hire_payment_hold.sql`.
- **Purpose:** until now a payment on a hire agreement's order could be requested up to the order amount (the ceiling), and the system only flagged afterwards (`hire_paid_over_certified`). Now `core.request_payment` raises a critical hold `hire_above_certified` when the invoice would take total payments past what was certified on site. The owner must release it with a recorded reason; a deposit stays possible, but never silently.
- **Data impact:** none on existing rows. Adds one read-only function `core.hire_payable_room` and replaces `core.request_payment` (same signature, same behaviour for orders that are not hire agreements). Payments already requested are not changed. The rule applies to new requests only.
- **Behaviour change to expect:** a hire order's first invoice will be held unless certified days already cover it. That is intended.
- **Backup:** take a Supabase backup or point-in-time marker before applying; status unknown, founder to confirm.
- **Rollback:** re-apply the `request_payment` definition from `db/core/025_fx_rates.sql` and `drop function core.hire_payable_room(uuid, uuid)`.
- **Tests:** the full SQL suite (67 SQL + 3 shell) passed on a throwaway Postgres 16 with 065 included; test 67 fails without 065 (checked). Not run against production or a copy of production data.
- **Downtime:** none expected (function replacement, milliseconds).
- **Status:** waiting for founder approval. Do not apply without it.

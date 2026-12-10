# Financial control test report (2026-12-09)

Scope: what the database refuses on money movement, and which test proves it. Every row names a test file under `db/tests/` that runs in CI (`bash db/test.sh`, local Postgres 16). Synthetic data only. This is the builder's own testing, not an independent audit.

| Control | Rule | Proven by |
|---|---|---|
| Separation of duties | Requester cannot approve; approver cannot instruct or send; sender cannot confirm; confirmer cannot reconcile | `10_payments.sql`, `54_send_and_links.sql` |
| Approval limits | Amounts above a seat's limit need a higher seat; limit changes are audited and cooled off | `40_approval_limit.sql`, `15_release_cooling_off.sql` |
| Cumulative control | Splitting below the limit is caught by running totals | `53_cumulative_control.sql`, `51_detection_evasion.sql`, `52_detection_wider.sql` |
| Three-way match | Order, delivery and invoice must agree before payment; partial deliveries handled | `09_delivery_invoice.sql`, `13_partial_delivery.sql` |
| Bank account change | New or changed supplier account needs verification evidence, a clean scan, name match and a callback | `14_supplier_watch.sql`, `41_bank_callbacks.sql`, `56_name_match_gate.sql`, `42_evidence_scanning.sql` |
| Account numbers sealed | Account numbers stored sealed; exports omit them | `36_sealed_accounts.sql`, `lib/export.server.ts` |
| Double payment / race | Two concurrent instructions or sends cannot both succeed | `49_payment_race.sh`, `55_bank_dispatch_claim.sql` |
| Payment mismatch | A bank line that does not match is held until resolved with a reason | `43_mismatch_resolution.sql` |
| Surprise checks | Random spot checks of paid items by someone uninvolved; surprise stock counts | `62_spot_checks.sql`, `60_surprise_counts.sql` |
| Owner overrides visible | Each owner step-around is shown to an outside witness | `63_outside_witness.sql` |
| Payroll | Prepared and approved by different people | `22_payroll.sql` |

## Not tested or not true
- No real bank was connected. The bank rail has callbacks and a dispatch claim but no live provider or sandbox run (`docs/BANK_RAIL.md`).
- Tests run as a database superuser for setup, so they prove the database functions, not each screen. The route sweep and isolation tests (`65_isolation_sweep.sql`, `lib/routes.*.test.ts`) cover who may call what.
- Rounding and multi-currency: `lib/currency.ts` knows minor units; the database does not yet validate currency codes (needs a migration and founder approval).
- No real money has moved through Oasward. A pilot is the first real test.

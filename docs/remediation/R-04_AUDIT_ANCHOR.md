# R-04 — External audit-chain integrity anchor (migration 082)

Status: FIXED LOCALLY, draft PR. Not applied to production. Not independently reviewed.
Cost: ₦0. No new service, server, project or subscription.

## The problem

`core.verify_audit_chain` walks the hash chain from the first event. It cannot see two things:

1. **Tail deletion** — the last N events are deleted. What is left is still a valid chain.
2. **Consistent suffix rewrite** — someone with database administrator rights changes an event and recomputes every hash after it. The result is again a valid chain.

The database cannot prove its own history against its own administrator. Only a copy kept outside the database can.

## What 082 adds

| Piece | What it does |
|---|---|
| `core.audit_anchors` | Append-only record of (event number, event hash, kind, who, when). Tenant isolated. The app role can only read it. Update, delete, truncate are refused. |
| `core.record_audit_anchor` | Verifies the **whole** chain, checks the newest anchor still matches, then records the head. Refuses to anchor a broken chain. Idempotent. `automatic` needs `audit.read`; `owner_receipt` and `external_copy` need owner authority. Takes the same advisory lock the chain uses, so the head cannot move during the check. |
| `core.audit_receipt_line` | One line the owner can keep outside the system: `OASWARD-AUDIT v1 <8 hex> seq=N hash=<64 hex> at=<UTC> check=<8 hex>`. |
| `core.audit_chain_status` | One call: chain broken, gap, tail deleted, event missing at an anchor, history rewritten at an anchor. Warnings: never anchored, anchor stale (> 200 events or > 7 days). |
| `core.verify_audit_receipts` | Takes receipt lines the owner kept (up to 200) and says for each: match, rewritten, missing_tail, missing_event, malformed, conflicting. Works **without** the anchors table, so it still works after an administrator wipes it. |

Rollback `082_audit_anchors.down.sql` renames the table to `audit_anchors_archived_082` (rows kept, app access revoked). A second rollback is a no-op; an existing archive is refused, never overwritten.

## What it detects (tested, tests 105–107)

- Edit in the middle without fixing hashes → `chain_broken` at the right event; anchoring is refused.
- Tail deleted (1 or many events) → old check passes, new status says `tail_deleted`, receipts say `missing_tail`.
- Consistent rewrite from event k, with an anchor or receipt at or after k → caught as `rewritten_history`.
- Administrator wipes anchors **and** deletes the tail or rewrites history → database checks are blind; the owner's receipt still catches it.
- Reordered events, replayed old event → chain broken at the right place.
- Cross-company receipts do not match; app role cannot write or change anchors.
- Interrupted or killed anchoring leaves no half row; retry works.
- Concurrent anchors while events are written: exactly one anchor per event and kind (8 rounds, PG16 + PG17). With the lock and unique key removed the same test sees duplicates in every round.
- Negative control: removing the tail check makes test 105 fail.

## Limits (read these)

1. **Detection only reaches back to the newest copy outside the database.** A rewrite or deletion of events newer than the newest anchor or receipt is not detected by anyone. This is tested and asserted as a limit. The fix is to take receipts often.
2. **Anchors inside the database protect against the application and ordinary staff, not against a database administrator.** The administrator can wipe them. Only receipts kept outside protect against that.
3. **The ₦0 flow is manual:** the owner copies the receipt line to their phone notes, email or paper. Automatic publication to an outside place (a second provider, a timestamping service, a public ledger) is a decision, and may cost money. Not done.
4. A receipt proves the chain had that event at that point. It does not prove the event was true.
5. No independent human review. Not applied to production.

## Production effect if applied (needs explicit approval, not requested)

New table and four functions; no existing table is changed. Nothing runs until someone calls it. The app does not call it yet (UI to show status and the receipt line is Phase 8).

## Reproduce

```
bash db/test.sh                 # tests 105, 106, 107
```

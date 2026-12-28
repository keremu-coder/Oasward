# R-03 Evidence integrity (migration 081)

Status: FIXED LOCALLY, PR open as draft. Not applied to production. No independent human review yet.
Rollback: `db/core/rollback/081_evidence_integrity.down.sql` (the new tables are kept as `*_archived_081`).

## What each attack met before, and what stops it now

| # | Attack | Before 081 | After 081 | Proving test |
|---|---|---|---|---|
| 1 | Same file for another subject | allowed, invisible | allowed (can be legitimate) but linked, audited, and cannot be ACCEPTED until a third person rules "legitimate" (with a reason) or "suspect" (never acceptable) | 102, 103 C2 |
| 1 | Same file, same subject | allowed | refused (unique index + intake trigger, so direct INSERT too) | 102, 103 C1 |
| 2 | Future-dated evidence | allowed | refused beyond 5 minutes of clock skew; `captured_at`, `created_at` and custody times are always the server clock | 102 |
| 3 | Edit after acceptance | content was already immutable, but `state` could be set directly (ACCEPTED to SUBMITTED, or skipping stages) | state moves only through `advance_evidence`, forward only, ACCEPTED and REJECTED final | 102 |
| 4 | Duplicate with different metadata | allowed | same file = same record, whatever type, source, device, note or path | 102 |
| 5 | Uploader or accepter uses the evidence to verify | partly checked inside some functions | trigger on every consuming table: delivery count, bank account, stock count, certificate: actor cannot be the submitter or the accepter | 102 |
| 6 | One person runs several review stages | the app did all three steps for one person in one click | checking (validated + verified) may be one person; accepting is always a second person who did not submit or check | 102, app test |
| 7 | Replay of evidence or inspection records | nothing | single-use ledger: one evidence record backs one record per purpose; an interrupted use leaves no trace | 102, 103 C3 |
| 8 | Evidence about the wrong thing | only some functions checked; quotations and invoices not at all | trigger binds type and subject for quotation, invoice, gate photo, delivery count, bank account, stock count, certificate, disposal | 102 |
| 9 | Evidence arriving after an investigation opened | not noticed | marked with the case, audit event, only the owner can accept it | 102 |
| 10 | Replace, delete, conceal | delete/update refused already; no TRUNCATE guard; direct state edits | TRUNCATE refused on all evidence tables; `supersede_evidence` is the only replacement (new record, reason, audit with old state and both fingerprints, owner authority if the old one was accepted); the old record and its custody stay | 102, 103 C4 |

Also: two stored files cannot share one `sealed:` path, and `evidence_hash_reuse(tenant)` lists reused files for review.

## Design choices worth a reviewer's attention

- A matching hash is not proof of fraud. Reuse across subjects is recorded and needs a ruling; only the same file for the same subject is refused outright.
- Reuse is compared inside one company only. Evidence in another company is never compared, on purpose (no cross-company leak).
- Triggers on the consuming tables do the enforcement, so a direct UPDATE or INSERT, or a future function, gets the same checks as the existing functions. 081 does not rewrite `verify_quantity` or `submit_invoice` (079 does), so the two migrations do not conflict.
- Single use is per purpose. A quotation document cannot back two quotations; the same file can still be a quotation and, separately, an invoice document (that is a cross-subject reuse and is flagged).
- Existing tests were changed only in their setup: an auditor who checked evidence no longer also accepts it (the owner or a second auditor does). Two fixtures that reused one document to provoke a duplicate-record refusal now supply a second accepted document; one fixture used a future date to look newer than a verification and now uses the current time. No assertion was weakened or removed.

## Operational effect when applied (needs your approval)

- Documents need two people: one checks, a second accepts. A company with only an owner and one auditor works (auditor checks, owner accepts). Directors can check but not accept.
- Read-only production check on 27 Dec 2026 (counts only, nothing exported): 10 evidence rows, 0 same-file-same-subject groups, 0 shared stored files, 0 same-file-other-subject groups, 0 future-dated rows. The migration's own pre-check would pass.
- Apply as one transaction; the pre-check refuses (changing nothing) if duplicates exist.

## Limits, stated plainly

- A database superuser can disable triggers or set the internal switches by hand. The state guard still refuses illegal steps, and every ordinary path leaves a record, but a superuser is not prevented.
- Three colluding insiders who hold the right roles (a submitter, a checker, and the owner ruling "legitimate") can pass reused evidence. That is by design: the control is independence and visibility, not suspicion of the owner.
- A file swapped inside the vault is caught when it is opened (fingerprint check in the app), not by this migration.
- Worker and casual-worker verification keep their existing recency and submitter checks; they store no evidence id, so the "accepter cannot use it" and single-use rules do not cover them yet.
- Evidence arriving during an investigation is marked and owner-accepted; it is not blocked, because stopping gate photos during a case would stop operations.
- The user interface still shows one Accept button; a second press by the same person is refused with a plain message. Clearer wording belongs to the Phase 8 review.
- Not tested: PostgreSQL under sustained load, more than two sessions per race, real-device flows.

## How to reproduce

```
bash db/test.sh            # includes 102 (adversarial), 103 (concurrency with negative control), 104 (rollback keeps data)
```
Negative controls: 102 was run with each of eight guards disabled in turn and failed every time; 103 removes the protections in a scratch database and must see a break in all four races (it saw C1=8, C2=8, C3=8, C4=4 of 8 rounds).

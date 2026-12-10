# Detection quality: what is measured, what is not

> Current numbers and the wider measurement are in `docs/security/fraud-detection-measurement.md`. The table below is the first, small test set and is kept for how it was built.

Status: first measurement layer. Verified by `db/tests/38_detection_quality.sql` (runs in CI with the other database tests).

## Principle
A finding is a question, not a verdict. Cases record the answer: `confirmed`, `explained` or `no_action`, with a written reason, by someone other than the person who opened it (migration 020).

## What exists now
- `core.detection_quality(tenant, actor)` (migration 037): per rule, cases opened, still open, open 14 days or more (ignored findings), outcomes, median days to close, and the share of closed cases that were confirmed. The share appears only when a rule has 5 or more closed cases. Nothing is averaged across rules. Needs `audit.read`; one company never sees another's.
- Labelled scenarios (test 38): fictional suppliers with known ground truth.

## Labelled results (this test set only; 12 fictional suppliers, not real data)
| Scenario | Truth | Oasward today |
|---|---|---|
| Two suppliers on one bank account | fraud pattern | seen |
| Three invoices just under the owner limit | fraud pattern | seen |
| Two invoices with the same amount to the kobo | fraud pattern | seen |
| Bank account replaced and verified 5 days ago | fraud pattern | seen |
| Split below the limit with varied amounts (sum far above limit) | fraud pattern | seen since migration 038 (was missed) |
| Near-duplicate invoice (one naira apart) | fraud pattern | seen since migration 038 (was missed) |
| Monthly rent, same amount three times | legitimate | **flagged** (false positive) |
| Sister companies sharing a paying account | legitimate | **flagged** (false positive) |
| One invoice near the limit | legitimate | not flagged |
| Ordinary varied invoices | legitimate | not flagged |

Reading: 6 of 6 labelled frauds seen; 2 of 4 look-alikes flagged. The two new rules were tuned against these same scenarios, so 6 of 6 is partly by construction. Six patterns are too few for any rate, and the patterns were chosen by us. This shows which rules behave as designed, not accuracy in the field.

## Not measured, and why
- Recall on live data: unknowable without fraud nobody found.
- Precision by customer, industry or data quality: needs real closed cases.
- Calibrated confidence: Oasward shows no confidence percentage and should not until it can be calibrated.

## Next, in order
1. Show this report to the owner (screen not built).
2. Done (038): split-under-limit (3+ invoices in 3 days, each 250k to under 1M, together 1M or more) and near-duplicate (within 0.1 percent, 14 days). Limits: the NGN 1,000,000 limit is fixed in the rule, not read from company policy; a run of genuine small invoices from one supplier in 3 days may be flagged.
3. Done (039): the owner can explain a repeated-amount or shared-account flag. Needs a reason of 10+ characters, lasts 1 to 365 days, is tied to the finding's wording (a different amount or account is a new finding), cannot be edited or deleted, is audited, and the flag stays on screen marked "Explained". Bank-account-change, link and limit flags can never be explained. The owner cannot explain a flag on a supplier they declared a link to. Directors cannot explain, because they cannot read flags. Untested in a browser.
4. Classification labels (information required, control deviation, anomaly, and so on) on every rule's output.

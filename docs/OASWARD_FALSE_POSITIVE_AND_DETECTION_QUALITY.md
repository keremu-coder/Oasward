# Detection quality: what is measured, what is not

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
| Split below the limit with varied amounts (sum far above limit) | fraud pattern | **missed** |
| Near-duplicate invoice (one naira apart) | fraud pattern | **missed** |
| Monthly rent, same amount three times | legitimate | **flagged** (false positive) |
| Sister companies sharing a paying account | legitimate | **flagged** (false positive) |
| One invoice near the limit | legitimate | not flagged |
| Ordinary varied invoices | legitimate | not flagged |

Reading: 4 of 6 labelled frauds seen; 2 of 4 look-alikes flagged. Six patterns are too few for any rate, and the patterns were chosen by us. This shows which rules behave as designed, not accuracy in the field.

## Not measured, and why
- Recall on live data: unknowable without fraud nobody found.
- Precision by customer, industry or data quality: needs real closed cases.
- Calibrated confidence: Oasward shows no confidence percentage and should not until it can be calibrated.

## Next, in order
1. Show this report to the owner (screen not built).
2. Close the two known misses: a window-sum rule for invoices to one supplier, and a near-duplicate invoice rule (same supplier, amount within 0.1 percent, within 30 days). Each ships with a look-alike test.
3. Make the two known false positives ask rather than accuse: a recurring-amount exemption the owner sets with a reason, audited, expiring, never silent.
4. Classification labels (information required, control deviation, anomaly, and so on) on every rule's output.

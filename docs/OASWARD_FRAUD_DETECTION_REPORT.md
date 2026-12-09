# Fraud detection report (2026-12-09)

Detection is a question, never a verdict. This report states what is measured and what is not. Full labelled table and method: `docs/OASWARD_FALSE_POSITIVE_AND_DETECTION_QUALITY.md`.

## Measured
- Labelled fictional scenarios (tests `38_detection_quality.sql`, `51_detection_evasion.sql`, `52_detection_wider.sql`): 6 of 6 fraud patterns seen, 2 of 4 look-alikes flagged. Several rules were tuned on these same scenarios, so the 6 of 6 is partly by construction.
- Per-rule case outcomes in a live company (`core.detection_quality`): opened, still open, open 14 days or more, confirmed or explained, median days to close. The confirmed share appears only after 5 closed cases for a rule.

## Not measured
- Recall and precision on real data: no pilot yet, no real closed cases.
- Collusion between several people (design only; no graph analysis built).
- Anything about accuracy rates. No claim of zero false positives or complete detection is made or supportable.

## Known false positives
Recurring rent at the same amount; sister companies sharing a paying account. Both are flagged and must be explained by a person in a case.

## Next
Run a pilot, collect closed cases, report per-rule precision with counts and intervals, then tune with a held-out set.

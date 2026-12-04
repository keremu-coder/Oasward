# Fraud detection: what is measured, what is not

Run: `bash db/measure/run.sh` (needs a throwaway Postgres). It builds a database from the migrations, creates labelled suppliers, runs `core.supplier_flags` exactly as the product does, and scores each supplier against its label. Raw output of the run described here: `docs/evidence/fraud-eval-2026-12-04.txt`. The script also compares with `db/measure/fraud_baseline.txt` and fails if detection falls or false alarms rise, so it works as a regression check in CI.

## Read this first

- The scenarios are **synthetic and written by the engineer who wrote the rules**. A high score means "the rules do what they were written to do". It does **not** mean Oasward finds fraud in the world, and no accuracy figure for real companies may be quoted from it.
- "Evasion" scenarios are variants written on purpose to slip past a rule. They are the useful part: they show where the rules are thin.
- The false-alarm figures depend on assumed invoice sizes. Two profiles are shown. Neither is measured from a real company.
- Only `core.supplier_flags` is covered. The insider flags (workers, payroll, stock counts, assets: `core.insider_flags`) are **not** measured here.

## Results (after migration 050)

| Measure | Result |
|---|---|
| Fraud scenarios in the set | 15 (7 ordinary, 8 evasion) |
| Ordinary variants detected | **7 of 7** |
| Evasion variants detected | **1 of 8** |
| Legitimate look-alikes (9) that were still flagged | 6 of 9 |
| Ordinary suppliers flagged, mid-size invoices (NGN 50k to 800k) | 7 of 60 (11.7%) |
| Ordinary suppliers flagged, small invoices (NGN 5k to 200k) | 1 of 60 (1.7%) |

By pattern (detected of scenarios): account swap 2/2, shared account 2/2, repeated amount 1/1, just under limit 1/3, near duplicate 1/3, split purchase 1/4.

Before migration 050 the same set gave 7 of 15 detected (0 of 8 evasion).

## What the evasions show (still missed)

- **Just under the limit:** invoices at 890k (below the 90% band) and invoices in another currency (the rule counts only the company's base currency).
- **Near duplicate:** amounts 0.5% apart (threshold is 0.1%), or 30 days apart (window is 14 days).
- **Split purchase:** pieces spread over 5 days (window is 3 days), six small pieces (each under a quarter of the limit), or two pieces (three are required).

## What changed

Migration `db/core/050_detection_evasion.sql` (not applied to production; needs the founder's approval): a supplier whose current bank account was earlier another supplier's account is now flagged under the existing `shared_bank_account` name. Measured effect: +1 evasion detected, **no** new false alarm in any group. Tested in `db/tests/51_detection_evasion.sql`.

**Tried and not shipped:** flagging two large invoices inside one day catches the two-piece split but raised false alarms on mid-size ordinary suppliers from 5 to 11 of 60. That cost is too high to accept without real invoice-size data, so it waits.

## Known false alarms (by design today)

Monthly rent and fixed subscriptions (repeated amount), sister companies sharing a paying account, a genuinely new supplier or a supplier that really moved bank (account recently verified or changed), a regular large supplier with two invoices near the limit months apart. Flags are questions to a person, not accusations.

## What would make this a real measurement

1. Real closed cases: `core.detection_quality` already records how each rule's cases ended (confirmed, explained, no action). A real per-rule precision needs those outcomes over time, from real companies, with the owner's consent.
2. Real invoice-size and timing distributions per customer type, to replace the two assumed profiles.
3. Insider flags added to this harness.
4. Exchange-rate-aware just-under and split rules (needs `fx_rates`), and a way to mark genuinely recurring invoices so rent does not raise a flag every month.

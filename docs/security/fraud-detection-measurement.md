# Fraud detection: what is measured, what is not

Run: `bash db/measure/run.sh` (needs a throwaway Postgres). It builds a database from the migrations, creates labelled suppliers, runs `core.supplier_flags` exactly as the product does, and scores each supplier against its label. Raw output of the run described here: `docs/evidence/fraud-eval-2026-12-04.txt`. The script also compares with `db/measure/fraud_baseline.txt` and fails if detection falls or false alarms rise, so it works as a regression check in CI.

## Read this first

- The scenarios are **synthetic and written by the engineer who wrote the rules**. A high score means "the rules do what they were written to do". It does **not** mean Oasward finds fraud in the world, and no accuracy figure for real companies may be quoted from it.
- "Evasion" scenarios are variants written on purpose to slip past a rule. They are the useful part: they show where the rules are thin.
- The false-alarm figures depend on assumed invoice sizes. Two profiles are shown. Neither is measured from a real company.
- Only `core.supplier_flags` is covered. The insider flags (workers, payroll, stock counts, assets: `core.insider_flags`) are **not** measured here.

## Current results (2026-12-10)

Run `bash db/measure/run.sh`. It runs two labelled sets and fails the build if detection falls or false alarms rise. Migration 064 (wider rules) is tested locally and **not yet applied to production**; the first set below is what production runs today plus the one rule 064 adds.

| Set | What it is | Result |
|---|---|---|
| A. Supplier invoice patterns (`fraud_eval.sql`) | 18 variants, 11 of them evasions, 9 look-alikes, 120 ordinary suppliers | After 070: 18 of 18 flagged, including the three harder evasions. Look-alikes flagged 5 of 9. Ordinary suppliers flagged 0 of 60 (mid-size) and 0 of 60 (small). Before 070 this was 16 of 18, and 10 of 60 and 6 of 60. The quieter ordinary set is because a long invoice history is no longer asked about a split or a near-copy. It is not a real-world rate |
| B. Insider and procurement types (`fraud_eval_wide.sql`, tuned) | 26 fraud variants across 13 types (12 evasions), 3 more the database refuses outright, 8 look-alikes, 190 ordinary records | 26 of 26 flagged and 3 of 3 refused. Look-alikes flagged 1 of 8 (two real people with one common name). Ordinary records flagged 0 of 190 |
| C. Holdout (in the same file, `holdout:` types) | 14 variants written after the rules were fixed, never used to tune | First look: 4 of 14. After fixing the five defensible gaps (middle-name and one-letter name duplicates, leading-zero heat numbers, a worker paid into a replaced supplier account, close-together large invoices) and keeping false alarms at zero: 8 of 14. Those five are now tuned; the holdout needs rewriting before it can be used as a holdout again |

How to read this:
- **Set B at 100 percent is not a detection rate.** It was written by the person who wrote the rules, then the rules were widened until it passed. It shows the rules do what they were written to do.
- **Set C is the honest unseen number, and it is 4 of 14 on first look.** About a third caught, with a small sample. No percentage on real fraud may be quoted from any of this.
- Types where the database prevents the fraud (two workers or casual workers on one account) are counted as "refused", not "detected".

### Known misses (set C), and why they stay open
- A stock item 3.5 percent short at four counts: the rule needs 4 percent. At 3 percent the normal wastage in the look-alike and background sets would be flagged.
- A crew sheet 1.4 times the usual: the rule starts at 1.5 times.
- A large payment 21 days after an account was verified: the payment rule uses 14 days; the account is flagged as newly verified for 30 days.
- A payment to a declared relative 100 days ago: the rule counts 90 days (the declaration itself is flagged as a risk).
- Three large invoices 6 percent apart: the rule needs 3 percent; at 8 percent it flagged 6 more of 60 ordinary suppliers.
- Invoices that are all round hundred-thousands: no rule; real contractors often quote round numbers, so it would flood owners.
Each is a choice between catching more and asking owners more questions. None can be settled without real data.

### What 064 adds
Duplicate staff by name (words in any order, a middle name, one letter off), casual workers on a leaver's account, crew sheets 1.5 to 2 times the usual, several payments to a new account that together pass the bar, a declared relative paid in a foreign currency, an item repeatedly 4 percent short, a broken delivery seal, several assets with no invoice, heat numbers written differently, two suppliers with one registration or tax number, an invoice number re-typed, three large invoices within 3 percent of each other, and a worker paid into a supplier's replaced account. Every new rule is a question to a person, never a verdict. Test: `db/tests/66_detection_coverage.sql`.

### Limits
- Not measured on real data. Not independently reviewed. Names are compared in plain SQL, so a staff list of several thousand will be slow (only names sharing a word are compared).
- No collusion analysis between several people. Splitting a purchase across suppliers with different accounts and no declared link is not seen.

## Results (migrations 050, 051 and 052 are applied to production)

The set grew from 15 to 18 fraud variants: three "harder" evasions were added so the score does not flatter the rules. Raw output: `docs/evidence/fraud-eval-2026-12-05.txt` (earlier run, rules as in production today: `docs/evidence/fraud-eval-2026-12-04.txt`).

| Measure | Rules before 050 and 051 | Rules now (050 and 051 applied) |
|---|---|---|
| The 15 original fraud variants detected | 7 of 15 | **15 of 15** (7 of 7 ordinary, 8 of 8 evasion) |
| The 3 harder evasions detected | 0 of 3 | 0 of 3 (stated below) |
| Legitimate look-alikes (9) flagged anyway | 6 of 9 | 5 of 9 |
| Ordinary suppliers flagged, mid-size invoices (NGN 50k to 800k) | 7 of 60 (11.7%) | **10 of 60 (16.7%)** |
| Ordinary suppliers flagged, small invoices (NGN 5k to 200k) | 1 of 60 (1.7%) | **6 of 60 (10.0%)** |

By pattern after 051 (detected of scenarios): account swap 2/2, shared account 2/2, repeated amount 1/1, just under limit 3/4, near duplicate 3/4, split purchase 4/5.

**This is a trade.** Catching more costs more false alarms: each widened rule speaks up about ordinary suppliers more often. The false-alarm figures depend on the assumed invoice sizes and are not measured from a real company. The founder must decide whether 10% of ordinary suppliers raising a question is acceptable; the alternative is to keep today's rules, or to take only part of 051.

## What 050 and 051 change

- `shared_bank_account`: also fires when a supplier's current account was earlier another supplier's account (050).
- Sizes are judged by **value in the company's currency** using the latest confirmed exchange rate of any age (new `core.detect_value`). Foreign-currency invoices with **no** confirmed rate are not guessed at.
- `invoices_just_under_limit`: band is 80 percent up to the limit (was 90), and the invoices must lie within 90 days of each other. A big regular supplier with two invoices months apart is now quiet.
- `invoices_split_under_limit`: four shapes: (A) 3 or more within 3 days, each at least a quarter of the limit [as before]; (B) 2 within a day, each at least half the limit, sizes within 5 percent; (C) 3 or more within 7 days, each at least a quarter of the limit, sizes within 10 percent; (D) 5 or more within 3 days, each at least a tenth of the limit, sizes within 10 percent.
- `near_duplicate_invoice`: under 0.1 percent apart within 45 days (was 14) for invoices of at least a twentieth of the limit; or under 1 percent apart within 7 days for invoices of at least a tenth of the limit. Tiny invoices are left alone on purpose.
- Flag names are unchanged, so screens and explanations keep working. Detail wording for the two explainable flags (`repeated_invoice_amount`, `shared_bank_account`) is unchanged, so existing explanations still match.

## Closing the gaps with a control instead of a flag (migration 052)

Detection can never close every way of cutting a purchase into pieces. So migration `db/core/052_cumulative_approval.sql` changes the approval limit itself: when an order or a payment is approved, the same supplier's other orders (or payments) from the last 7 days are added to it (`cumulative_window_days`, 0 turns it off, at most 31). If the total reaches the senior approval limit, only the owner or a director may approve, exactly as for one large order. Pieces still waiting count, so approving the first piece already sees the others. Rejected or cancelled pieces do not count.

Proved in `db/tests/53_cumulative_control.sql`, through the real functions:
- orders of 450k and 800k to one supplier: finance is refused on both, even after one is approved; a director may approve; a single small order to another supplier is still approved by finance; with the window set to 0 the old behaviour returns exactly; pieces older than the window and rejected pieces do not count;
- payments of 450k and 800k to one supplier: finance is refused on both, the owner can approve;
- a second invoice for an order already invoiced in full, 2 percent higher: it never became a payment request.

This closes, as a control, the three evasions that detection cannot (two uneven pieces, pieces spread over days, six small pieces) for every amount pattern whose total reaches the limit inside the window. The cost is **friction, not false alarms**: a regular big supplier will need the owner or a director more often. It changes what existing companies must do the day it is applied, so it needs the founder's approval before production.

## Short invoice histories (migration 070, measured on the same synthetic set)

Migration `db/core/070_short_history_splits.sql` changes `core.supplier_flags` only. On the seeded set in `db/measure/fraud_eval.sql` the summary is now:

`fraud_scenarios=18 detected=18 evasion_scenarios=11 evasion_detected=11 legit_lookalikes=9 legit_flagged=5 background_mid=60 background_mid_flagged=0 background_small=60 background_small_flagged=0`

That is 18 of 18 labelled fraud variants, including the three harder ones (three invoices at 780k, two uneven pieces of 450k and 800k, two invoices 2 percent apart). Both ordinary groups are quiet: 0 of 60 mid-size and 0 of 60 small. The nine look-alikes are unchanged (5 still flagged). The wider insider harness is unchanged (26 of 26, holdout still 8 of 14, background still 0 of 190).

How: a split or a near-copy is asked about only when the supplier has 8 or fewer invoices in 180 days. Two extra questions cover what the older rules skipped on that short history: two uneven pieces in one day that together reach the approval limit, and two large invoices (at least half the limit) within 7 days that differ by 1 to 2 percent.

What this does **not** mean: it is not a real-world catch rate. The ordinary suppliers in the harness are random. A split or a near-copy hidden inside an account that already has more than 8 invoices in six months is still not asked about. A busy real supplier can still be the place a purchase is cut up. Do not quote 60 of 60 or 3 of 3 as accuracy in the world.

## Still not closed (stated plainly)

- **Splitting across several suppliers** that have different bank accounts and no declared link: neither detection nor the cumulative control sees it. A shell supplier is caught only if it shares an account, changed account, or has a declared link.
- **A split or a near-copy inside a long invoice history** (more than 8 invoices in 180 days): left alone on purpose, so a busy account is not asked about an ordinary week. That is also how a careful split hides.
- **Pieces spread over more than the window** (31 days at most): by then they are separate purchases.
- **Totals that stay under the limit:** by definition within what the policy lets finance approve alone; lowering that is a business choice.
- **Invoices at 780k** on a short history are now a clustered-size question (migration 064) and stayed detected. Lowering that band for every supplier would still flood a busy account. These do not avoid any approval, so they are not a control gap.
- **Amounts 2 percent apart** on a short history (8 or fewer invoices in 180 days), both at least half the approval limit, within 7 days: asked about since 070. The same pair inside a longer history is left alone, because ordinary invoices differ by that much. The order cap and the match still stop the duplicate being paid.
- **Foreign-currency invoices with no confirmed rate:** cannot be valued; a payment in that currency is refused until a rate is confirmed.
- **Insider flags** are measured separately in `fraud_eval_wide.sql` (see Current results).

No rule set will "detect all". Each missed shape above is a decision about how many ordinary suppliers a person will be asked about.

## Known false alarms (by design today)

Monthly rent and fixed subscriptions (repeated amount), sister companies sharing a paying account, a genuinely new supplier or a supplier that really moved bank (account recently verified or changed), a regular large supplier with two invoices near the limit months apart. Flags are questions to a person, not accusations.

## What would make this a real measurement

1. Real closed cases: `core.detection_quality` already records how each rule's cases ended (confirmed, explained, no action). A real per-rule precision needs those outcomes over time, from real companies, with the owner's consent.
2. Real invoice-size and timing distributions per customer type, to replace the two assumed profiles.
3. (done) Insider flags added in `fraud_eval_wide.sql`.
4. Exchange-rate-aware just-under and split rules (needs `fx_rates`), and a way to mark genuinely recurring invoices so rent does not raise a flag every month.

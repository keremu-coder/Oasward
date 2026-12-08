# Migration compatibility matrix: production (053) to repository (063)

**Status 2026-12-08: all of 054 to 063 are now applied to production** with the founder's approval, one at a time (order below, with 054 last). Function definitions were compared by md5 with a local build and matched. Originally checked against the live list ending at `053_send_separation_and_links`. Each file runs as `oasward_core` and ends with `reset role`. "Old app" means main before PR #172; "current app" means main at or after `517115d` (current production code).

| # | What it does | Destructive? | Current app works before it? | Works after it? | Reviewed by | Notes / risk |
|---|--------------|--------------|------------------------------|-----------------|-------------|--------------|
| 054 | New table `bank_dispatches` (append-only, forced RLS) and `core.claim_bank_dispatch` | No | Yes. No app code calls it | Yes | Founder-written; **reviewed by me 2026-12-08** (test 55 passes) | Sound: one claim per payment, sender may not be requester or approver, append-only table. No app code calls it, so it does nothing yet; the live bank rail is not built. Apply last. Minor: its revokes run after `reset role` (other files run them before). |
| 055 | Adds `name_match` and the 7-argument `verify_bank_account`; revokes the old 5-argument from the app | No (old function stays, no longer callable by the app) | Yes: app checks the name itself, then tries the 7-argument and falls back only on "function missing" | Yes | Me, tested (`56_name_match_gate.sql`) | After it, the database enforces the name rule too. |
| 056 | Tip tables and functions | No | Tip pages fail with a plain error until applied | Yes | Me (`57_anonymous_tips.sql`) | Edited in place after review; apply the repo version. |
| 057 | Adds `deliveries.gate_photo_evidence`, **drops** the 5-argument `record_gate_entry`, adds the 6-argument | Drops a function only (no data) | Yes: current app requires a photo and falls back to the 5-argument | Yes: current app uses the 6-argument. **Old app would break** (it calls the 5-argument with no photo) | Founder-written; tests repaired by me | Safe to apply now that #172 is deployed. Confirm production runs `517115d` or later first. Existing deliveries keep a null photo. |
| 058 | Replaces `core.morning_view` | Replaces a function | Yes | Yes | Founder-written; **reviewed by me 2026-12-08** (test 59 passes) | Read only. Stock rows use state COUNTED, which is a real mismatch only. One match row per invoice (unique constraint), so no duplicate invoice lines. Same output shape as before plus the red list. |
| 059 | Surprise stock counts: new tables; counter must hold `stock.count` | No (deletes only inside functions, per call) | Not used by the app screens | n/a | Founder-written; I changed the counter rule | Design decision on the counter rule is the founder's. |
| 060 | `fuel_baselines` table, `set_fuel_baseline`, replaces `fuel_flags` | Replaces a function | Yes | Yes | Founder-written; **reviewed by me 2026-12-08** (test 61 passes) | Replaces `fuel_flags` with the same columns. Limits: no screen sets a baseline yet; a baseline applies to all past fuel logs, so old fills can flag; a fill can show as both heavy use and above baseline; anyone with `fuel.watch` can raise a baseline, which is audited and now shown to the outside witness (062). |
| 061 | Payment spot-checks tables and functions | No | Page fails with a plain error until applied | Yes | Me (`62_spot_checks.sql`) | |
| 062 | Outside witness tables and functions | No | Page fails with a plain error until applied | Yes | Me (`63_outside_witness.sql`) | |
| 063 | Turns RLS on for four tables (not forced) | No | Yes | Yes: definer functions run as owner | Me (`64_rls_four_tables.sql`) | Live grants show only `oasward_core` can touch these tables. |

## Proposed order
063, 055, 056, 061, 062, 057, then 058, 059, 060 and 054 after I (or you) review them.

## Before each apply
1. Compare the SQL in the repository with what will be run.
2. Apply one migration at a time with the Supabase migration tool, after your explicit approval.
3. After each, compare `md5(pg_get_functiondef(...))` of the new functions with a local build.
4. Smoke-test the matching screen on a synthetic company, never on customer data.

## Rollback
Forward recovery only. 055, 056, 061, 062, 063 add objects the app does not need: a failed screen can be disabled by not linking to it. 057 cannot be undone without re-creating the 5-argument function, which would reopen the photo gap. Take a Supabase backup first.

## Not covered
Lock time was not measured. The tables involved are small today, but I have not tested against production-sized data.

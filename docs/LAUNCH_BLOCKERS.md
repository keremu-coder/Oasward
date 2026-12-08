# Launch blockers: verified register

Checked against the code, the migrations and the production environment on 2026-11-25. "Verified" means read in source or in the Vercel environment, or run in the test database. Nothing here was verified by an outside tester.

| # | Claim | Finding | State | Needs |
|---|-------|---------|-------|-------|
| 1 | Relaxed device check still available | **True in production.** `MAVREN_DEVICE_CHECK=relaxed` is set for production and preview ("temporary, smoke testing", roadmap C22). Code default is strict. | Open | Owner: set it to `strict` (or delete it) and redeploy, after the owner phone has a working Face ID or fingerprint. Not changed here: it could lock the owner out. |
| 2 | A user can record a payment as though they were the bank | **True.** `core.submit_payment_to_bank` takes a typed reference (6+ characters) from the company `system` identity; a person with instruct rights types it. Nothing proves a bank received anything. | Open (bank) | A bank or payment-provider agreement and signed callbacks. Until then every "bank" step is a person's statement and must be labelled so. |
| 3 | Bank confirmation can be entered manually | **True.** Confirmation and reconciliation are typed from a statement. Separation of duties holds (confirmer cannot reconcile, migration 032), but the data is not bank-authenticated. | Open (bank) | Same as 2. |
| 4 | Demo uses manually configured people and codes | **True.** `docs/DEMO_SCRIPT.md` adds people and sets codes by hand. The practice company is a labelled book ("Bonny Reach Energy"), and a real company may not take that name. | Open | A scripted, labelled demo tenant that cannot be mistaken for a company (see 9). |
| 5 | Full purchase flow not tested end to end through the screens | **True.** Every step is tested as a database function (db/tests 08 to 13, 35). No test drives the screens. | Open | A browser end-to-end test on a preview deployment with a throwaway company; I cannot run the full app in this workspace. |
| 6 | Owner recovery has no finished user-facing process | **Built in the live sign-in (this change).** The owner makes a recovery key while signed in (owner code typed again); it is shown once and only its hash is kept. Using it on the sign-in page starts a wait of 72 hours (never less than 24), the owner gets a push, mail or text note, and any owner sign-in that still works can cancel. After the wait, the key plus a new code removes the old six-numbers factor, every registered device and every open sign-in, and uses the key up. 6 tests in `lib/recovery.key.test.ts`. The database functions in migration 012 are still unused by sign-in (the database side is off). | Built, not yet run on a phone | Owner: make the key, test start and cancel on a preview, and set an alert address so the note reaches you. Not covered: a recovery when no alert address is set (the wait still applies, nobody is told). |
| 7 | Backup restoration not tested | **Partly fixed.** `db/restore_drill.sh` now dumps a filled database, restores it into an empty one and checks 499 rows in 66 tables match, every audit chain verifies and the log is still append-only. It runs in CI. This proves the method, not production. | Partly done | Owner: do the same with a real Supabase backup in a separate project (needs a paid plan with backups), and keep the encryption keys apart from the backup. |
| 8 | Worker and supplier bank account numbers unencrypted in the database | **True.** `workers.account_number`, `payroll_lines.account_number`, `supplier_bank_accounts.account_no`, `payments.account_no` are plain text. Other records already use the company data key. | Open | Needs a design that keeps duplicate and shared-account detection working (encrypted value plus keyed hash plus last four digits) and a migration of live rows. That changes customer data, so it needs your approval and a backup first. |
| 9 | Demo and real company data need strict separation | **Built (migration 035, test 37).** `organizations.is_demo` is false for every company and becomes true only through `core.mark_demo`, which refuses a company that already has a payment record or a released hold and is not granted to the app role. It can never be turned off. On a demo company the database refuses to release a hold or to instruct, send, confirm or reconcile a payment. The demo seed marks its company. Every screen shows a banner when the company is a demo. | Built; migration not yet applied to production | Owner says yes to applying migration 035 to production. Then run `select core.mark_demo('<demo tenant id>')` on the existing demo company, if one is in use. |

## Order I recommend
1. Item 1 today (one setting). 2. Items 2 and 3: relabel as "recorded from statement, not bank-verified" until the bank agreement exists; you told me to leave the wording for later, so it is not changed. 3. Item 8 with a backup first. 4. Item 6. 5. Item 9. 6. Items 5 and 7 on a preview project.

## What blocks a first pilot
Items 1, 6, 8 and a real restore (7). Items 2 and 3 can stay if the pilot customer is told plainly that Oasward records and checks, and the bank pays.

## Item 8: account number encryption (built and ON in production since 2026-12-04; steps below are the history)
What exists: migration 034, `lib/accounts.server.ts`, `db/seal_accounts.ts`, SQL test 36 and unit tests.
- New numbers are sealed with AES-256-GCM under a key held in `OASWARD_ACCOUNT_KEY` (Vercel), separately for each company. The same number in one company always gives the same sealed value, so duplicate and shared-account checks still work. The database and its backups hold only the sealed value plus the last four digits.
- Screens already showed only the last four digits; no screen needs the full number, so nothing decrypts it in normal use.
- Until the key is set, numbers are stored as before. The support report shows `accountSealing: on/off`.
- Verified here: SQL tests (37 files pass), the sealing unit tests, and a backfill run on a local database filled with the demo yard (12 values sealed, run twice, flags such as "worker paid into a supplier account" still found, showing "ending 9014" and never the number).
- Not verified: production. The backfill must run with the database owner login and triggers off, because payment records are write-protected.

Rollout (needs your yes at each step):
1. Merge, then apply migration 034 to production (safe, changes no rows).
2. Take a Supabase backup.
3. Create a 32-byte key (`openssl rand -hex 32`), store it in two places outside Vercel as well (password manager and a sealed paper copy). If the key is lost, sealed numbers cannot be read and must be re-entered.
4. Set `OASWARD_ACCOUNT_KEY` in Vercel production and redeploy.
5. Immediately run `db/seal_accounts.ts` dry run, then `--apply`, then run it again to see zero left.
Between steps 4 and 5 a number typed fresh will not match an older plain one, so a duplicate could slip past for a few minutes. Do steps 4 and 5 together.
Key change later: run the script with `OASWARD_ACCOUNT_KEY_OLD` set.

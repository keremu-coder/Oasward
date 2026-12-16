# Payment freeze and security attempt records (migrations 070 and 071)

Status: development only. **Neither migration is approved or applied to production.** The application code degrades safely when they are missing: the freeze falls back to the bill-book flag, and refused-attempt records are skipped (no error shown to the person).

## Migration 070: one payment freeze, enforced by the database

**Effect.** Adds `core.payment_freezes` (one row per company), `core.set_payment_freeze` (active owner authority only; audited; announced through the outbox) and `core.payment_freeze_state`. Adds triggers that raise `payment_frozen` while the freeze is on:

| Path | Where it is stopped |
|---|---|
| Payment approved (`approve_payment`, or any direct write to `APPROVED`) | trigger on `payments` |
| Payment instructed (`instruct_payment`, direct write to `INSTRUCTED`) | trigger on `payments` |
| Payment sent to the bank (`submit_payment_to_bank`, direct write to `SUBMITTED`) | trigger on `payments` |
| Bank dispatch claimed (`claim_bank_dispatch`, direct insert) | trigger on `bank_dispatches` |
| Held payment released or put into the waiting-to-release state (`release_hold`, `finish_release`, direct write) | trigger on `critical_holds` |
| Payroll run approved | trigger on `payroll_runs` |
| Casual-labour sheet approved | trigger on `crew_sheets` |
| Bill-book release (old workflow) | server route `/api/ledger` reads the database freeze first and refuses; the old flag follows the database state |

**Still allowed during a freeze:** rejecting a payment or a hold, submitting and verifying evidence, investigations, and recording the bank's confirmation of money already sent.

**Not done, and not claimed:** it does not recall a payment already sent to the bank, and it does not stop anything at the bank (bank app, branch, standing order).

**Concurrency.** A release takes a shared advisory lock for the company and the freeze takes the exclusive one. A release already in flight finishes first (it has passed the point where Oasward can stop it); one that starts after the freeze commits is refused. Tested with real concurrent sessions (test 74).

**Fail-closed rule in the bill-book route.** If the core database cannot be asked, a bill release is refused (503) rather than allowed. A lift is refused if it cannot be saved in the database.

**Rollback.** `drop trigger` the seven triggers and drop the three functions and the table. No existing data is changed by the migration.

**Data impact.** One new empty table. No backfill. No downtime.

**Open design choice for the owner.** Freezing and lifting use the owner's current signed-in session (as the old control did). Lifting could instead require the fresh six numbers. Not changed without your decision.

## Migration 071: durable records of refused attempts

**Problem.** A refused operation raises an exception, which rolls back the transaction, including any audit row written inside it.

**Design.** The application records the refusal after the refused transaction has ended, in a new transaction, through `core.record_security_attempt`. The function:
- writes an append-only row to `core.security_attempts` and a hash-linked row to the audit trail (`security.attempt`);
- accepts the actor only as an identity id the server took from the signed-in session, and drops it if that id is not a member of the company; a client-supplied name or role is never an input;
- accepts only a fixed list of actions and outcomes and a short reason code (letters and underscores): no field can hold a password, key, token or free text;
- dedupes the same actor, action, subject and reason within one minute;
- cannot be updated or deleted by anyone, and the app login has no direct write.

**Recorded now:** non-owner attempts on the held-payments screen (route level), owner-decision refusals from the database (including `payment_frozen`), and owner-only changes refused on the bill book (freeze and other owner controls).

**Limits.** A crash between the refusal and the record loses that event. Records exist only where the application calls the function. Legacy recovery attempts are written to the sealed audit trail instead (below).

**Rollback.** Drop the two functions and the table. **Data impact:** one new table, empty. **Downtime:** none.

## Recovery (no migration)

- Wait floor raised from 24 to 72 hours: the setting can lengthen it, never shorten it.
- Key: 25 symbols from 32, from the system's secure random source, no modulo bias (125 bits); 5 wrong tries lock an address; a lock also blocks the right key.
- Staff seats cannot read, make or cancel recovery; refused attempts are written to the sealed audit trail once each, with no key, code or address in the words.
- Owner messages are now sent before the response returns (not left running after it), and the result is reported. If no channel accepted a message, an alert line is written to the owner's audit trail.
- **Delivery evidence is separate from message generation.** Tested: the message is handed to the mail and text providers with the right address and words, and a refused provider is reported as not delivered (mocked providers). **Not tested:** a real email, text or push reaching a real phone. In production, the variable names show a mail key and from-address are set, and no text-message keys are set, so email (and registered phones) are the only server channels. Whether the owner has set an email in the alert door is data, not checked.
- Real-device recovery has not been tested and is not claimed.

## Final correction round (2026-12-17)

**Freeze needs the owner's fresh six numbers.** `POST /api/freeze` (new) is the only way to turn the freeze on or off. It needs the owner's own seat and a fresh code from the same check that guards a held-payment release (`confirmCompanyOwnerPhone`). A bare sign-in, an expired code, a wrong code, a locked control, or any staff seat is refused. The bill-book save route (`/api/ledger`) now refuses any change to the freeze flag, even from the owner, so it cannot be used to skip the code. Known limit of the existing check, shared by every owner action: a six-number code can be reused inside its own roughly 90-second window (no single-use memory).

**Failed writes cannot report success.** The database is told first. If that write fails (database down, write error), the route returns an error, the bill book is not changed and nothing is reported as done. This applies to turning it on and to lifting it. If migration 070 is missing, the freeze is saved for the bill book only and the answer says `bill_book_only`. The screens say the same. The control never claims company-record coverage unless the database answered (`GET /api/freeze` coverage).

**Inserts.** Before this round the payment, hold, payroll and crew-sheet guards covered UPDATE only, so a row inserted already `APPROVED`, `INSTRUCTED` or `SUBMITTED` (payments), `RELEASED_BY_OWNER`/`RELEASE_PENDING` (holds) or `APPROVED` (payroll, crew sheets) would have bypassed the freeze. Migration 070 (still development only, edited in place) now guards INSERT as well. Test 73 covers direct inserts. Rows created as a request (`PENDING_APPROVAL`, `HELD`) are not blocked.

**More refusals recorded** (migration 071 table, own transaction, session-derived seat only): sample restore, bank link, alert settings, company settings, freeze attempts (including wrong or locked codes).

**Still not recorded, by design or limit:** legacy recovery refusals go to the sealed hash-chained audit trail, not the core table; refusals from public/pre-sign-in routes (no reliable actor or company); refusals of owner-only actions in routes not listed above (certificate, registry, company add/open, people/away/seat management, seat sign-in); anything when the core database is not in use or migration 071 is not applied (those are silently skipped and the person still gets the refusal).

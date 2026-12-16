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

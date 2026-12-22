# Payment freeze and security attempt records (migrations 071 and 072)

Status: development only. **Neither migration is approved or applied to production.** The application code degrades safely when they are missing: the freeze falls back to the bill-book flag, and refused-attempt records are skipped (no error shown to the person).

## Migration 071: one payment freeze, enforced by the database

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

**Rollback.** Corrected 2026-12-18 (the earlier text said seven triggers and three functions; that was wrong). See "Migration 071: object inventory and tested reversal" below. Short form: `db/core/rollback/071_payment_freeze.down.sql` drops 5 triggers, 9 functions and 1 table. No existing data is changed by the migration.

**Data impact.** One new empty table. No backfill. No downtime.

**Open design choice for the owner.** Freezing and lifting use the owner's current signed-in session (as the old control did). Lifting could instead require the fresh six numbers. Not changed without your decision.

## Migration 072: durable records of refused attempts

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

**Failed writes cannot report success.** The database is told first. If that write fails (database down, write error), the route returns an error, the bill book is not changed and nothing is reported as done. This applies to turning it on and to lifting it. If migration 071 is missing, the freeze is saved for the bill book only and the answer says `bill_book_only`. The screens say the same. The control never claims company-record coverage unless the database answered (`GET /api/freeze` coverage).

**Inserts.** Before this round the payment, hold, payroll and crew-sheet guards covered UPDATE only, so a row inserted already `APPROVED`, `INSTRUCTED` or `SUBMITTED` (payments), `RELEASED_BY_OWNER`/`RELEASE_PENDING` (holds) or `APPROVED` (payroll, crew sheets) would have bypassed the freeze. Migration 071 (still development only, edited in place) now guards INSERT as well. Test 73 covers direct inserts. Rows created as a request (`PENDING_APPROVAL`, `HELD`) are not blocked.

**More refusals recorded** (migration 072 table, own transaction, session-derived seat only): sample restore, bank link, alert settings, company settings, freeze attempts (including wrong or locked codes).

**Still not recorded, by design or limit:** legacy recovery refusals go to the sealed hash-chained audit trail, not the core table; refusals from public/pre-sign-in routes (no reliable actor or company); refusals of owner-only actions in routes not listed above (certificate, registry, company add/open, people/away/seat management, seat sign-in); anything when the core database is not in use or migration 072 is not applied (those are silently skipped and the person still gets the refusal).

## Security correction round (2026-12-18)

This round answers an independent review of #232 and #233. Where it conflicts with an earlier section of this file, this section is correct.

**Migration numbers.** Current main already has `070_short_history_splits.sql` (and 064 to 069). The freeze work was renumbered, with no change to main's files:
- `071_payment_freeze.sql` (was 070 in this branch): needs 001 to 070. Freeze table, guards, setter.
- `072_security_attempts.sql` (was 071 in this branch): needs 071 (it is independent, numbered after it). Refused-attempt table.
- `073_freeze_step_up.sql` (new, forward-only): needs 071. Makes the setter require a database step-up, adds the action-bound step-up and the time-step claim. It drops the five-argument setter that 071 created and adds a six-argument one.
Applied state, established read-only on the production Supabase project `gizgynlwfbtmjtxppzwl` (migration list and `core` table list): migrations stop at 063, and there is no `payment_freezes`, `security_attempts` or `totp_steps_used` table. So none of the freeze or audit migrations were applied there. Other databases (any branch, preview or staging project) were not inspected and remain unverified. 073 is written to work whether 071 and 072 were applied or not, and 071/072 are unchanged apart from renumbering, so a database that somehow holds the old text under another version would need a manual check, not an assumption.

**1. No implicit synchronisation.** `/api/ledger` no longer writes the database freeze from the bill-book flag, and no longer copies the database freeze into the bill-book flag on save. If the two disagree the status is `mismatch`: shown to the owner, treated as frozen for Oasward-managed releases (fail closed), and resolved only by the owner with fresh six numbers ("Freeze everywhere" or "Lift everywhere"). A database that cannot be read is `unknown`: releases are refused and the screens say "Could not check", never "Freeze off". Every database write result is checked; failure changes nothing and reports nothing as done.

**2. Step-up at the database.** `core.set_payment_freeze(tenant, actor, on, reason, correlation, step_up)` refuses unless the step-up belongs to the actor, was made for exactly this action (`payment.freeze` or `payment.unfreeze`), is unspent, and is at most 2 minutes old. It spends it in the same transaction under a row lock. Step-ups made before 073 have no action and cannot change the freeze. A trigger stops an action-bound step-up being spent by any other function (`release_hold`, `set_recovery_key` and so on) and makes step-ups immutable. Only the auth login can call `record_step_up_for`; the app login alone cannot change the freeze. Callers: `lib/freeze.server.ts` only (mints through the auth login, then calls the setter through the app login). Limit: the database cannot read a phone, so an attacker able to use both logins can still mint a step-up.

**3. TOTP replay.** Every place that accepts six numbers (sign-in, owner phone confirmation, company-owner confirmation, first setup) now claims the 30-second time-step it matched. `core.claim_totp_step(factor_fingerprint, step)` inserts one row per (fingerprint of the phone key, step); a second claim returns false from any application instance. The database never sees the secret. One code therefore cannot approve two actions, on the same or a different route. A spare (backup) code was already single-use. Weaker mode, stated plainly: without the core database, or before 073 is applied, the claim is held in memory in one running instance, which stops reuse inside that instance only. If the core database is in use and cannot be asked, the code is refused ("could not be checked"), so a database outage also blocks owner sign-in with six numbers (spare codes still work). Visible effect: a code used to sign in cannot also approve a freeze; the owner waits for the next code (up to 30 seconds).

**4. Freeze status** has three honest states plus mismatch: ON, OFF, UNKNOWN and MISMATCH, in every screen that shows the control, the book summary and the command-centre checks. The explanation that sent payments cannot be recalled and outside payments are not stopped is kept in every state.

**5. Refusal recording: what is recorded, what is best-effort, what can be lost.**
- Core security record (072; own transaction; survives rollback): refused hold release by a non-owner, refused freeze/lift (non-owner, wrong, expired, replayed, locked or unavailable code), refused sample restore, bank link, alert settings and company settings by non-owners, and now owner-recovery refusals (staff attempts, wrong keys, locked address, completion before start, completion before the wait ends, weak new code).
- Best-effort: every one of those writes. A failed write never changes the refusal. It is counted (`recordHealth` in `lib/securityaudit.server.ts`: written, duplicate, notInstalled, lost) and logged as one line `security_audit_failed` (no personal data). The counter is per running server process and is lost on restart; it is evidence of loss, not a guarantee of completeness.
- Can be lost: any event while the core database is down, when 072 is not applied, or when the server stops mid-request. Same-minute repeats are merged by design.
- Not recorded in the core table: refusals before sign-in, other owner-only refusals in routes not listed above (certificate, registry, company add/open, people/away/seat management, seat sign-in). Recovery refusals are also written to the sealed audit trail.
- Do not read this as complete security recording. It is a defined set of refusals, recorded on a best-effort basis.

**6. Critical-hold INSERT.** Test 74 attempts to insert holds already `RELEASED_BY_OWNER` and `RELEASE_PENDING` while frozen; the insert is refused and no row is created. Mutation: removing the insert coverage from the hold guard makes the test fail.


## Final correction round (2026-12-18)

### Held-payments freeze status (defect fixed)
`GET /api/core/holds` used to return `frozen: freeze.state === "on"`, so UNKNOWN, NOT_INSTALLED and NOT_USED all became `frozen: false` and the screen showed no warning. That Boolean is gone. The response now carries `freeze: { state, releaseAllowed }` with state one of ON, OFF, MISMATCH, UNKNOWN, NOT_INSTALLED, NOT_USED (`heldFreeze` in `lib/freeze.server.ts`, which reads the database answer and the bill-book flag).

| State | Meaning | Release or finish |
|---|---|---|
| ON | database and bill book both frozen | refused |
| OFF | both not frozen | allowed to start (database guard still applies) |
| MISMATCH | they disagree, either direction | refused |
| UNKNOWN | database could not be asked | refused |
| NOT_INSTALLED | database in use, migration 071 not applied | refused |
| NOT_USED | database not used for this company; only the bill-book flag exists | follows the bill-book flag (refused if it is on) |

The POST route now checks this itself before the six numbers are used: release and finish return 423 with the state and a plain sentence, call nothing in the database, spend no code, and write a security record (`freeze_<state>`). Reject and cancel stay possible. The screen (`app/held-payments/freezenotice.ts`) shows its own wording per state, says "Checking the payment freeze" until the first answer, shows no "unfrozen" wording unless the state is OFF, and disables the release buttons unless the server says release is allowed. NOT_USED is the one state where the database does not hold a freeze: it is shown as such, and the bill-book flag decides.

### Migration 071: object inventory and tested reversal
Everything `db/core/071_payment_freeze.sql` creates (read from the SQL and confirmed against the catalogs of a throwaway database):
- 1 table: `core.payment_freezes` (primary key on tenant_id, foreign keys to organizations and identities, row-level security enabled, policy `tenant_isolation`). All rights revoked from public, `oasward_app` and `oasward_auth`.
- 9 functions: `core.freeze_lock_key(uuid)`, `core.assert_not_frozen(uuid,text)`, `core.payment_freeze_guard()`, `core.hold_freeze_guard()`, `core.dispatch_freeze_guard()`, `core.payroll_freeze_guard()`, `core.crew_freeze_guard()`, `core.set_payment_freeze(uuid,uuid,boolean,text,text)`, `core.payment_freeze_state(uuid)`. Execute revoked from public; `set_payment_freeze` and `payment_freeze_state` granted to `oasward_app`.
- 5 triggers: `payment_freeze_guard` on payments (insert or update), `hold_freeze_guard` on critical_holds (insert or update), `dispatch_freeze_guard` on bank_dispatches (insert), `payroll_freeze_guard` on payroll_runs (insert or update), `crew_freeze_guard` on crew_sheets (insert or update).
It changes no existing function, table or column. (Test run: 26 catalog entries added in all.)

**Reversal** (`db/core/rollback/071_payment_freeze.down.sql`, one transaction; outside `db/core/*.sql`, so no tool applies it by accident): drop the 5 triggers, then the 9 functions, then the table. It is repeatable. Rows already written to the audit trail and outbox by earlier freeze calls are not removed (append-only history); on a database that never used the freeze there are none.

**Tested** (`db/tests/79_migration_reversal_and_recovery.sh`, throwaway databases only): a database migrated to 071 and then reversed has a catalog inventory (relations, columns, constraints, triggers, functions with bodies and grants, policies) identical to one migrated only to 070; no function or trigger with "freeze" in its name and no `payment_freezes` table remains; running it twice works; creating a company works afterwards; with 072 applied, reversing 071 leaves 072 unchanged. Mutation check: removing one drop line from the reversal fails the test. Never run against a persistent database. Since 2026-12-18 the script also refuses by itself after 073 (see "071 reversal guard" below); `db/tests/80` covers that.

### Migration 073: forward-recovery plan (there is no rollback)
**What 073 changes.** (1) adds `step_up_events.action` (check: null, `payment.freeze` or `payment.unfreeze`); (2) trigger `step_up_action_guard` and its function: step-ups are immutable and an action-bound one can be spent only by the matching function; (3) `core.record_step_up_for`; (4) drops the 5-argument `core.set_payment_freeze` and creates the 6-argument one that requires a fresh, unspent, action-bound step-up; (5) table `core.totp_steps_used` (row-level security on, no grants) and `core.claim_totp_step`; (6) revokes and grants. Nothing from 071 or 072 is edited.

**If it fails halfway.** The migration file has no transaction of its own, so how it is applied decides the damage.
- Applied in ONE transaction (`psql --single-transaction -v ON_ERROR_STOP=1`): a failure leaves the database exactly as before. Tested. This is the required way to apply it.
- Applied statement by statement and stopped halfway: the worst point is after the old setter is dropped and before the new one exists. Tested: the freeze row still blocks releases, all five 071 guards remain, and nobody can change the freeze (there is no setter), so it fails closed; the application reports "not installed" and refuses releases. An earlier stop leaves the old 5-argument setter, which does not require a step-up (the weaker 071 behaviour) until recovery.

**Did it complete?** Run `db/core/recovery/073_check.sql` (read-only; safe anywhere). It lists nine checks and a `complete` flag; the last two lines of the migration history (`schema_migrations` or the Supabase migration list) are not proof by themselves.

**Recovering.** Do not drop anything and do not hand-edit the freeze. Take a verified backup first, then run `db/core/recovery/073_resume.sql` in one transaction: it is 073 made repeatable (create or replace, if not exists, drop the old setter only if present) and never touches 071's triggers or table. Then run the check again. Tested on throwaway databases: after a stop at the worst point and after an early stop, the resumed database is identical to a normally migrated one; running the resume twice, or on a completed database, changes nothing; mutation check: removing a statement from the resume script fails the test. The resume script is generated from 073, so a change to 073 means regenerating it; the test fails if they drift.

**Preserving enforcement.** While recovering, the 071 triggers stay in place. If a freeze was on before the failure it stays on. Do not lift a freeze to "make room" for recovery.

**Evidence needed before applying 071 to 073 on any persistent database:** a dated backup or point-in-time restore point, with proof it restores (the repository's `db/restore_drill.sh` is the drill) to a scratch database and passes `db/test.sh`; the `list_migrations` output before and after; the 073 check output; the owner's written approval. Production (`gizgynlwfbtmjtxppzwl`) is at migration 063 as last read; none of this has been approved or applied.

### Refusal recording: exact coverage (no claim of completeness)
Recorded in `core.security_attempts` (own transaction, best-effort, counted when lost):
- `app/api/core/holds`: a non-owner listing or deciding; a database-refused release or finish (owner authority, fresh step-up, frozen, separation of duties); NEW: a release or finish refused by the freeze status (ON, MISMATCH, UNKNOWN, NOT_INSTALLED, NOT_USED with the bill-book flag on).
- `app/api/freeze`: non-owner, wrong, expired, replayed, locked or unavailable six numbers.
- `app/api/ledger` POST: an owner-only change attempted by a non-owner seat (freeze flag or owner controls); sample restore by a non-owner.
- `app/api/bank`, `app/api/alert`, `app/api/company`: owner-only changes attempted by a non-owner.
- Owner recovery refusals (legacy path): also in the sealed audit trail.

NOT recorded in the core security record:
- `app/api/core/payables` (approve, instruct, send, confirm, reconcile, resolve): a refusal by the database (frozen, separation of duties, no permission) returns an error to the caller and rolls back; nothing durable is written.
- `app/api/ledger` POST: a bill-book release refused because the freeze is ON, MISMATCH or UNKNOWN (403/503), or because the trial ended, or any refusal that is not the owner-only message.
- Owner-gated routes with no recording: `app/api/certificate`, `app/api/core/policy`, `app/api/core/anchor`, `app/api/core/reconcile`, `app/api/support/access` (grant and revoke), the read-only owner routes (`core/export`, `core/audit-pack`, `core/health`, `core/quality`, `support/report`), and the owner-only people, away and seat management in the legacy store.
- Anything before sign-in, anything while the core database is down, any time migration 072 is missing, and any record lost to a server crash.

**Could the gaps hide an attempted release or an owner-control bypass?** The gaps hide the ATTEMPT, not the outcome. A refused payment approval, instruction, send or bill release is still refused by the database or the route, so nothing goes out; but an owner or investigator reading the security record would not see someone repeatedly trying (for example, trying to approve or send a payment during a freeze through the payables route, or a non-owner trying to change policy or grant support access). That is a real visibility gap for the investigator, not a bypass. Because recording is best-effort, even the recorded categories can lose events during an outage.

**Recommendation.** Closing this needs a shared wrapper around every state-changing route (one place that catches a database refusal and records it), plus a decision about what to do with unauthenticated attempts. That is a larger change than this correction round and is recommended as a separate task. Not done here.


### 071 reversal guard (HIGH finding, 2026-12-18)
**Defect.** `db/core/rollback/071_payment_freeze.down.sql` carried "valid only while 073 has not been applied" as a comment. Nothing enforced it. On a database with 073 (or with an active freeze) it dropped the five guard triggers, the nine functions and `core.payment_freezes`, silently switching payment-freeze enforcement off while 073's step-up and replay objects still existed. Reproduced on a throwaway database before the fix: with 001 to 073 applied and a freeze ON, running the old script left no table, zero guard triggers, and `core.assert_not_frozen` no longer existed.

**Fix.** The script is now one `DO` block (atomic whatever the client does about transactions or `ON_ERROR_STOP`). Before any drop it refuses when:
1. the transaction is not READ COMMITTED (`rollback_refused_isolation`): under REPEATABLE READ or SERIALIZABLE a stale snapshot could miss a freeze committed during the lock wait (found by the independent review; reproduced);
2. any part of 073 is present (`rollback_refused_073_present`): the `action` column, the `step_up_action_guard` trigger or function, `record_step_up_for`, the 6-argument `set_payment_freeze`, `totp_steps_used`, `claim_totp_step`. It reads the catalogs, never a migration-history table;
3. any company's freeze is ON (`rollback_refused_freeze_active`): dropping the table would unfreeze it.
It takes an advisory lock (one reversal at a time), an access-exclusive lock on `payment_freezes` (nobody can switch a freeze on between the check and the drop) and a share lock on `step_up_events` (a 073 cannot start in the window). A refusal changes nothing. Reversal before 073, with no freeze ON, still works and can be repeated.

**Tests** (`db/tests/80_rollback_071_guard.sh`, throwaway databases): A (after 073 with an active freeze: refused, catalog unchanged, freeze still blocks, 5 guards remain), B (after 073, no freeze), C (each single 073 object alone, plus the trigger), D (a history table without a 073 row), E (half-applied 073 at the worst point), F/F2 (freeze ON before 073 refused, allowed after lifting), G (legitimate reversal equals a database without 071, repeatable), H (two simultaneous reversals), I (a freeze committing while the reversal waits, under read committed, repeatable read and serializable). Run with no `ON_ERROR_STOP` and no explicit transaction, the weakest client. Mutants killed: no 073 check, no freeze check, no column check, no locks (deadlock/duplicate error in H), no isolation check (the review's scenario drops a committed freeze).

**Limits.** The reversal is run by a person; nothing stops a person from editing the script. It does not protect a database restored or altered by other means. Locks mean step-up minting and freezes wait briefly while it runs. A migration 073 applied later on a database without 071 is not prevented by this file (073 does not check that 071 exists). Row data is not compared by the tests, only catalog objects and the freeze row. Never run against a persistent database without a verified backup and written approval.


### Final adversarial verification of the 071 reversal (2026-12-19)
Test `db/tests/81_rollback_071_concurrency.sh` (throwaway databases only) and a second independent review established the following.

**073 racing the reversal (R1, R2).** Both lock orders end safe. If the reversal holds its locks first, 073 (single transaction) waits, then is refused by its own new precondition (`migration_073_requires_071`) and applies nothing; the end state equals a database with 070+072 only. If 073 holds its lock first, the reversal waits, then refuses (`rollback_refused_073_present`); 071 stays intact and 073 is complete. The reversal checks twice: once with no locks (so a refusal never blocks anyone), then after taking `step_up_events` (share) and `payment_freezes` (access exclusive) in the same order the freeze function uses, so a 073 or a freeze that committed in between is seen. Removing the second check, either lock, or the 073 precondition makes the test fail.

**Defects found by this round and fixed (all in files not applied to any persistent database):**
1. A refused reversal took its locks before checking, so a legitimate unfreeze or freeze could lose a deadlock against it (the unfreeze was aborted in 2 of 4 trials). Fixed by checking before locking and by taking locks in the freeze function's order (test D4: 8 of 8 legitimate operations succeed).
2. Migration 071's own guard (`core.assert_not_frozen`) could be bypassed by a REPEATABLE READ or SERIALIZABLE transaction whose snapshot predated a committed freeze (a payroll run was created after the freeze committed). It now refuses any guarded write outside READ COMMITTED (`payment_freeze_requires_read_committed`). Operational consequence: application code must not run guarded writes at a higher isolation level. (Test Q.)
3. 073 had no precondition, and `073_check.sql` said "complete" even when 071 was gone. 073 and the resume script now refuse without 071 and the check includes 071's table and five triggers. (Test R3.)
4. The reversal now fixes its own `search_path` (a hostile operator path could hide 073's functions; test J of test 80) and uses a 5 second lock timeout so it cannot leave a queue behind a long transaction (test K).
5. Tests 79 to 81 leaked databases because they were registered inside a subshell; fixed. The test 81 fingerprint's first version ordered aggregates by the constant 1, which made it nondeterministic (one full-suite run failed because of it); fixed.

**Lock ordering and deadlocks (D1 to D4).** Verified outcomes: a freeze requested while a legitimate reversal runs waits and then FAILS with an error (never reports success; the table is gone). A freeze in flight when a reversal starts makes the reversal refuse. An unfreeze in flight: the reversal refuses at once, and succeeds after it commits. After 073, 12 refused reversals against 15 legitimate freeze/unfreeze pairs: every legitimate operation succeeded. Remaining unavoidable risk: a writer that touches a guarded table before it reads the freeze can deadlock with a PERMITTED reversal (pre-073, no freeze on). Postgres aborts exactly one side; in the observed runs it was the writer (rc 3, "deadlock detected"); the reversal is all or nothing in either case. Do the reversal only in a maintenance window with writers stopped.

**Preservation (P0 to P5).** The fingerprint covers every row of every `core` table (including `audit_events` and `outbox_events`), indexes, constraints, policies and RLS flags, table, column, schema and default grants, trigger definitions and enabled state, function definitions and grants, sequences, column defaults, comments, `public` objects, role settings, memberships, extensions and replica identity. It is shown to notice each kind of change before it is trusted. After refused reversals (073 present with an active freeze and 15 audit events, freeze ON before 073, wrong isolation, half-applied 073, lock timeout) the fingerprint is identical.

**Still not covered / limitations.** Applying 073 without `--single-transaction` and with errors ignored can still leave a partial 073, but `073_check.sql` now reports it incomplete. The reversal is run by a person and can be edited. Not tested: hostile roles other than the migration owner, other Postgres versions than 16, a real Supabase environment, and real application traffic.

## Final pre-merge verification addendum (PR #233)

**Step-up action binding (real bypass found and fixed).** Earlier 073 compared a database setting (`core.step_up_action`) that any caller, including `oasward_app`, could set; a freeze-bound step-up could then be spent by `release_hold`. 073 now records the action in `core.step_up_spend_ctx` (keyed by transaction id, no grants to the app or auth logins; written and deleted only inside the security-definer setter). `step_up_events`, `step_up_spend_ctx` and `totp_steps_used` carry no table or column privileges for `oasward_app`. Test `82_step_up_tamper.sh` checks the catalog grants, 13 direct tamper attempts, four ways of forging the setting, and the legitimate freeze/unfreeze. Recovery: `rollback/071` detects `step_up_spend_ctx`; `recovery/073_check.sql` reports it; `recovery/073_resume.sql` is generated from 073 by `recovery/make_073_resume.py`.

**Step-up freshness.** The two-minute window now uses `clock_timestamp()` instead of `now()` (transaction start), so a long-open transaction cannot spend an older step-up (found by the final review).

**Transaction isolation.** All guarded writes go through `withTenant` (`lib/core.server.ts`; also `withoutTenant`). They now start `begin isolation level read committed`, so a server, role or URL default of REPEATABLE READ/SERIALIZABLE cannot apply. Test `84_app_isolation.sh` runs the real functions against a database defaulting to SERIALIZABLE; removing the pin makes it fail closed (`payment_freeze_requires_read_committed`). The production default was not checked. A connection whose rollback fails is now destroyed instead of returned to the pool.

**worker_pay_changes.APPROVED.** Approving a pay change only updates `workers.monthly_pay_minor`; it moves no money, so it is not guarded and is not a bypass. Preparing a payroll run (a draft) is also not guarded; approving a run is. Test `83_pay_change_freeze.sql` covers unauthorised and invalid transitions, approval while frozen, and that both the earlier and a new run stay unapprovable until the freeze is lifted.

**Open limitations from the final review (not fixed here).** (1) Any `oasward_app` session can hold the predictable per-company advisory lock and delay freezing (availability only, no bypass). (2) 073's precondition lock lasts only for its own statement unless applied with `--single-transaction`; a partly applied 073 is recoverable by re-applying 071 then `073_resume.sql`. (3) `lock_timeout` is set by the runbook command, not inside 073 or the resume script. (4) Closed by 076 (see below). (5) The app can still call the setter with a valid step-up, and a compromised app holding both logins could mint step-ups. (6) Test 81 changes cluster-wide role settings on the throwaway cluster.

## Remediation after the external assessment (December 2026, main d8409c8)

Nothing below is applied to production. Migrations 074, 075 and 076 are development files; production still runs 064 to 073 as merged. Migration 073 is NOT changed by this work: it is byte-identical to the text applied in production.

**Money-out trace (OAS-003).** Production has 071 to 073. Every step that releases money reaches a DB guard: payments APPROVED/INSTRUCTED/SUBMITTED, hold RELEASED_BY_OWNER/RELEASE_PENDING (including `finish_release`), a bank dispatch claim, payroll APPROVED, crew sheet APPROVED. The app routes for approve/instruct/bank/send do not read the freeze themselves; the DB triggers are the hard stop and the route now reports the refusal in words. Tests 74 and 86. Allowed while frozen, on purpose: requesting a payment (held), rejecting, cancelling a pending release, recording the bank's own confirmation of money already sent (`apply_bank_callback`), pay-change approval, payroll drafts, requisitions, purchase orders, supplier account checks and hire agreements. None of these releases money; the payment they lead to is still refused.
- **Fixed (074):** approving a hire claim was not guarded, and `hire_payable_room()` counts approved claims, so a claim approved during a freeze could later let a hire payment skip the `hire_above_certified` hold. 074 guards the approval. Test 85 (fails without 074, passes with it).
- **Home wording:** Home said "Oasward will not release a payment" from the bill-book flag alone, and ignored the database freeze. It now says what is covered (database and bill book, bill book only, or not confirmed) and shows a mismatch. `/api/freeze` returns a `note` when only the bill book changed. Tests: `lib/ownerhome.freeze.test.ts`.

**Refusals were never recorded (OAS-005, root cause).** The pg driver reports every `RAISE EXCEPTION` as SQLSTATE `P0001`. `plainCause()` returned that code, so `isSecurityRefusal()` was always false for real database refusals: nothing reached `core.security_attempts`, and every plain-language message map fell through to "That did not work". `plainCause()` now returns the coded word for P0001 only. The payables, payroll, casual-labour and hire approval steps and the bank-send steps now record their refusals through `recordIfRefused()`. Test 87 uses the real driver; unit tests could not see this because they built errors without a SQLSTATE. Limit unchanged: the record is written in a second transaction, so a crash between the refusal and the write loses that one event; `recordHealth` counts what this process lost.

**Freeze lock held by the app login (075).** The advisory lock key was a public formula, so any `oasward_app` session could hold it and stall the owner's freeze and every release behind it. 075 mixes a per-database secret, readable only by the definer functions, into the key. Test 89 (fails on a database without 075).

**073 lock timeout (OAS-008).** 073's access-exclusive lock on `step_up_events` has no timeout in its text. An earlier draft added one inside 073; that was withdrawn because 073 is already applied in production and an applied migration must not change (checksum and history). 073 and `recovery/073_resume.sql` are byte-identical to `main` (`cmp` verified). The timeout is set by the person applying it, in the same session and transaction: `psql --single-transaction -v ON_ERROR_STOP=1 -c "set lock_timeout = '5s'" -f db/core/073_freeze_step_up.sql` (the same for `073_resume.sql`). Fresh installs apply 073 on an empty `step_up_events` with no readers, so there is nothing to wait for. Production never runs 073 again. Test 88 proves the command gives up in about 5 seconds with nothing changed, and that without it 073 keeps waiting.

**Lockout delaying a freeze (OAS-004).** The freeze proof shared the `alert` strike bucket with the bank, support-access, held-release and unfreeze proofs. Freezing now has its own bucket and its lock never exceeds one minute; unfreezing stays on the strict shared bucket. Tests: `lib/freeze.lockout.test.ts`.

**Step-up transaction separation (OAS-007): confirmed, accepted.** `writeFreeze` mints the step-up and calls the setter in two transactions, so a failed second step leaves an unspent step-up. It is bound to the tenant, the owner and one direction, single use, at most two minutes old, its id is a random UUID that never leaves the server process, and the app login cannot read `step_up_events`. Anyone able to use it could instead mint one with the auth login, which is the limit 073 already states. No change.

**Freeze version after a 071 reversal (fixed by 076).** Recreating `payment_freezes` restarts `version` at 1, and `core.emit` skips a repeated `payment-freeze-<tenant>-<version>` key, so the first freeze notification of the new life was dropped (enforcement and audit were never affected). Migration 076 adds `core.freeze_life` (one row, random token, unreadable by the app login) and puts the token in the key; the function is the 073 function with that one expression changed. Test 91 runs the same history on two databases (071, two changes, reverse 071, apply 071 and 073 again, two changes): without 076 only 2 of 4 notifications are queued, with 076 all 4, no key repeats; 076 reverses to the exact 073 function (md5 of the definition) and can be applied again. Order after any reversal: 071, 073, 075 if used, 076. 076 is optional for enforcement and needed only for the notification guarantee.


**Hire claims at database level, under concurrency (074, tests 92 and 93).** Test 92 runs real concurrent sessions on committed data: ten rounds each through `decide_hire_claim` and through a direct `UPDATE`, alternating which of the approval and the freeze starts first. The approval keeps its transaction open after approving and then reads the freeze flag with a fresh statement; with 074 and the shared/exclusive lock the flag is never on at that point (5 approved before the freeze, 5 refused, 0 breaks, both modes). Without 074 the same rounds approve claims during a freeze (5 of 10). With 074 but the lock removed from `assert_not_frozen`, the direct-write rounds catch the gap (5 of 10 break), so the test can see a failure. Through `decide_hire_claim` the audit chain also orders the two sessions, which is why the control uses the direct write. Test 93 pins the six guard triggers, the only functions allowed to call the freeze check, and the reviewed list of money tables that carry no guard (`crew_lines`, `invoices`, `purchase_orders`, `requisitions`: paperwork; the release step behind each is guarded).

**First passkey of the owner (PR 236).** The code and the six numbers no longer suffice to register the owner's first passkey: a second proof is needed, one unused paper spare code (used up) or the server setup key (`MAVREN_SETUP_TOKEN`, never used up). Wrong proofs are counted and pause the step for a while; once an owner device exists the step is refused.

How "exactly one device" is guaranteed across servers. `lib/exclusive.ts` only orders requests inside one process and the guarantee does not rest on it. The face route runs inside `serial()`, which with `MAVREN_STORE=supabase` takes one database-wide lease (`mavren_acquire`), and every save names the version it read (`mavren_put`, compare-and-set; a new record is created only if none exists). The first device is saved with that compare-and-set BEFORE the spare code is used up, so of any number of instances the database lets exactly one write through; the others get a conflict, answered as "already registered" or "try again", and have used nothing up. If the spare code cannot be marked used after the device is stored (conflict or crash at that instant), the device stays registered, the failure is logged without the code and written to the audit trail, and the owner should treat that spare code as used. Test `db/tests/94_owner_first_device_cross_instance.sh` runs separate operating-system processes (own memory, own folder) against the real `db/mavren.sql` functions in Postgres through the unchanged `SupabaseStore`: with the lease on, 1 of 6 registers; with the lease given up on purpose, 1 of 6; a late registration holding a stale pass and a valid spare code is refused and the first device is unchanged; the winner's spare code is used up and a losing request's spare code is not; a control with the version check and lease removed lets all 6 register, so the test can see the failure.

Setup key handling. It is read in two server files only (`lib/door.server.ts`, `lib/secret.ts`), typed into a masked field, compared on the server and never echoed. `lib/owner.setupkey.leak.test.ts` sends wrong, near-right, long and right keys through the real route and checks that the key appears in no answer, header, error, log line, audit text or stored file, that no browser file reaches it, and (mutation check) that the test fails if a refusal echoes the input. A failed face check does not use up the spare code (`lib/owner.firstkey.uv.test.ts`). Other routes that add or replace an owner device (away device, spare-code recovery, recovery key) are unchanged, require an existing device or the recovery proofs, and write to the audit trail.

Hire claim trigger (074). Test 95 shows the trigger is installed, enabled, row level BEFORE INSERT OR UPDATE and security definer, and refuses direct UPDATE and INSERT by the table-owner role during a freeze (and works again once lifted). A PostgreSQL superuser session with `session_replication_role = replica` skips all triggers, the 071 freeze guards included; that needs superuser and is outside this protection.

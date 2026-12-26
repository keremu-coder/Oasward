# Production runbook: migrations 077 and 078

**Status: DOCUMENTATION ONLY. Nothing here has been run on production. Do not run it without the owner's written approval of the exact commit and of this runbook.**
Cost of running it: none (two small metadata changes through the existing Supabase SQL access).

| | 077 | 078 |
|---|---|---|
| Does | PUBLIC can no longer execute six trigger functions and `core.is_demo(uuid)`; `is_demo` is granted to `oasward_core` and `oasward_app` | Turns on row-level security (no policy, not forced) on `core.step_up_spend_ctx` |
| PR | #245 (`fix/function-grants`) | #246 (`fix/step-up-spend-ctx-rls`) |
| Up SHA-256 | `9e61acaca89d13346d86c1f934e71d276196b2345d841f96f36ccba08376a725` | `c8708e5c7efeb595d5f9aca02aed7b8927fb13d8a6b8ae87f3f4f7a2a613ccc6` |
| Down SHA-256 | `946e60d6e81aa67d7605aa4af5a1bdf5451b814ec5513b8420f3ec8c12d64036` | `36ebe8e11fcd25a01d5b3fc09e039cd397d2f37df55e55bba2155752854ccda3` |
| Lock taken | catalog (ACL) updates only; not blocked by a running call (measured) | `ACCESS EXCLUSIVE` on a table only the freeze step-up uses; waits up to 5 s, then cancels with nothing changed (measured) |
| Needs 074-076? | No | No |

Both are independent of 074, 075 and 076 and of each other. 074-076 have their own review pack (`REVIEW_PACK_074_075_076.md`). Apply order here: 077, then 078.

## 0. Before anything: what must be true

1. The owner has approved, in writing, **which commit** (the file hashes above must match the files that will be pasted; recompute with `sha256sum`).
2. Both PRs have been reviewed and merged by the owner, or the owner has approved running the SQL from the branch.
3. It is a quiet moment (no one freezing or lifting payments). The migrations are small but 078 needs a moment when the freeze step-up is not mid-flight.
4. The person running it is signed in to Supabase SQL as role `postgres`. Read-only check (23 Dec): `postgres` is a member of `oasward_core` with inherit and already owns `is_demo` and `refuse_demo_payment_step`, so it may alter all objects involved. It is not a superuser; that is fine.
5. The owner keeps their current session. Nothing here touches sign-in, sessions, secrets or environment variables.

## 1. Read-only checks before (record the output)

```sql
-- A. migration history must end at 073 (074-076 may or may not be applied; 077/078 must not be)
select max(version) , count(*) from supabase_migrations.schema_migrations;   -- expect count 73 (or 76 if 074-076 were approved and applied first)

-- B. the seven functions are executable by PUBLIC today (expect 7 rows, all public_exec = true)
select p.proname, has_function_privilege('public', p.oid, 'execute') as public_exec, p.proacl::text
from pg_proc p
where p.pronamespace = 'core'::regnamespace
  and p.proname in ('payment_freeze_guard','hold_freeze_guard','dispatch_freeze_guard','payroll_freeze_guard','crew_freeze_guard','refuse_demo_payment_step','is_demo')
order by 1;

-- C. step_up_spend_ctx has RLS off (expect relrowsecurity = false, relforcerowsecurity = false, no grants, no policies)
select relrowsecurity, relforcerowsecurity, pg_get_userbyid(relowner) from pg_class where oid = 'core.step_up_spend_ctx'::regclass;
select count(*) from pg_policy where polrelid = 'core.step_up_spend_ctx'::regclass;              -- expect 0
select count(*) from information_schema.role_table_grants where table_name = 'step_up_spend_ctx' and grantee <> 'oasward_core';  -- expect 0

-- D. nothing is frozen mid-change and no step-up is open
select count(*) from core.payment_freezes where active;                                        -- note the number; it must be the same afterwards
select count(*) from pg_stat_activity where state <> 'idle' and query ilike '%step_up%' and pid <> pg_backend_pid();  -- expect 0
```

**Stop** if A, B or C do not match. Do not "fix up" production to make them match.

## 2. Apply 077

Paste the exact contents of `db/core/077_revoke_public_execute.sql` wrapped like this (one transaction, 5-second lock timeout):

```sql
begin;
set local lock_timeout = '5s';
-- paste db/core/077_revoke_public_execute.sql here
commit;
```

Expected: `COMMIT`, finishing in well under a second. Any error rolls the whole thing back (the file also refuses to run if a function or role is missing).

Record the migration in the history the same way 071-073 were recorded (name `077_revoke_public_execute`).

### Verify 077

```sql
select count(*) from pg_proc p where p.pronamespace = 'core'::regnamespace and p.prosecdef and has_function_privilege('public', p.oid, 'execute');  -- expect 0
select has_function_privilege('oasward_app',  'core.is_demo(uuid)', 'execute');   -- expect true
select has_function_privilege('oasward_core', 'core.is_demo(uuid)', 'execute');   -- expect true
select tgname, tgenabled from pg_trigger where tgname in ('payment_freeze_guard','hold_freeze_guard','dispatch_freeze_guard','payroll_freeze_guard','crew_freeze_guard','hire_claim_freeze_guard','a0_payments_demo_step');  -- every row 'O' (enabled)
```

## 3. Apply 078

```sql
begin;
set local lock_timeout = '5s';
-- paste db/core/078_step_up_spend_ctx_rls.sql here
commit;
```

Expected: `COMMIT` in about 0.03 s. If it answers `canceling statement due to lock timeout`, **nothing was changed**: someone was in the middle of a freeze. Wait a minute and try again (at most three tries, then stop and tell the owner).

Record it as `078_step_up_spend_ctx_rls`.

### Verify 078

```sql
select relrowsecurity, relforcerowsecurity from pg_class where oid = 'core.step_up_spend_ctx'::regclass;   -- expect true, false  (never true,true)
select count(*) from pg_policy where polrelid = 'core.step_up_spend_ctx'::regclass;                        -- expect 0
```

**Never run `FORCE ROW LEVEL SECURITY` on this table.** Test 98 shows it makes the freeze step-up fail.

## 4. After both: prove the product still works (no production data is created)

1. Supabase advisors (security): the only expected change is one new INFO line, "RLS enabled, no policy" for `core.step_up_spend_ctx`, matching the others. No new WARN/ERROR.
2. `select count(*) from core.payment_freezes where active;` equals the number noted in step 1D.
3. Vercel: open the latest production deployment's runtime errors and logs for the 30 minutes after the change (Hobby retains 1 hour): no new errors mentioning `permission denied`, `is_demo`, `step_up` or `row-level security`.
4. The owner opens the dashboard and the Freeze screen (read only; do **not** freeze or lift anything just to test). If the owner wants a real end-to-end proof, use the demonstration company and not a real company.
5. Record the time, the commit, the hashes of the files used, and the outputs of every verify query.

## 5. Abort and rollback

Rollback is safe at any time, runs in one transaction, and can be run twice. Run as `postgres`.

- 078: `db/core/rollback/078_step_up_spend_ctx_rls.down.sql` (SHA-256 above). Afterwards `relrowsecurity` is `false`.
- 077: `db/core/rollback/077_revoke_public_execute.down.sql` (SHA-256 above). Afterwards PUBLIC can execute all seven again. This restores an **equivalent** state, not byte-identical: a default ACL that was `NULL` becomes explicit entries (tested by comparing `proacl` before, after and after rollback). Behaviour is the same.
- Also remove the history rows you added for 077/078.

Roll back if: any verify query disagrees; the application logs `permission denied for function` or `row-level security` errors; a freeze or lift fails.

## 6. What this does not do, and what was and was not tested

Tested (run by Claude, disposable PostgreSQL 17.11 and 16.15 databases built from the repository, never production):
- Each applied alone on a database at migration 073: seven PUBLIC-executable definer functions become zero; function count unchanged (271).
- Tests 97 and 98, with negative controls: the reversal makes the check fail again; leaving one revoke out of 077 makes test 97 fail; turning RLS off makes test 98 fail; FORCE breaks the freeze (shown).
- The existing freeze, demo and 074-076 tests (74, 83, 85, 86, 87-98 subset) pass on both versions with 077 and 078 applied.
- Locks: 078 waits exactly 5.0 s and cancels cleanly if a transaction holds `step_up_spend_ctx`; 077 is not blocked by a running call to `is_demo`.
- Review points checked by hand: only `step_up_action_guard` and `set_payment_freeze` (both security definer, owned by `oasward_core`) touch `step_up_spend_ctx`; `oasward_auth` and the support roles do not call `is_demo`; only `oasward_core` has write rights on the guarded tables, so no other role's triggers change.

Not tested: real production traffic during the change; a human-operated Supabase SQL session; behaviour of roles that exist only in Supabase (`anon`, `authenticated`) beyond the catalog check that they have no table grants.

**Review status:** the reviewer was Claude, the same system that wrote the migrations. An attempted second, independent review (a separate agent with no access to my conclusions) was cut off by a usage limit before producing findings. The checks above are therefore **not independent**. The owner may want a person with PostgreSQL experience to read the two short files (23 and 7 lines of SQL) before approving.

Not covered by 077 (observation, not a finding against it): 14 invoker-rights trigger functions and 16 other functions in `core` remain PUBLIC-executable. They are not security-definer and cannot run with more rights than the caller.

## 7. Lock contention while a freeze or a payment step is in flight (measured 26 Dec, PostgreSQL 17.11, disposable database at migration 073)

Scripts and raw output: `docs/runbooks/evidence/lock_build.sh`, `lock_scenarios.sh`, `lock_contention_result_pg17.txt`. One run each, one machine, not repeated under load; the timings are indicative, not a guarantee. The scripts depend on branch paths on the author's machine and need editing to run elsewhere.

| Scenario | Result |
|---|---|
| A payment freeze is being switched on (open transaction, 4 s); 078 starts 1 s later | 078 waited about 3 s until the freeze finished, then applied (RLS on) |
| Same, freeze transaction open 9 s | 078 cancelled at 5.04 s ("canceling statement due to lock timeout"); RLS stayed off; nothing changed |
| A payment approval transaction open 9 s; 078 starts 1 s later | 078 applied in 0.04 s (approval does not touch `step_up_spend_ctx`) |
| Freeze in flight (4 s); 077 | 077 applied in 0.05 s, not blocked (PUBLIC-executable definer functions 7 -> 0) |
| Approval in flight (4 s); 077 | 077 applied in 0.05 s |
| Reverse: 078 transaction held open 4 s (a slow, careless run); owner switches the freeze on 1 s later | the freeze **waited about 3 s** then succeeded |
| Reverse: same, owner approves a payment | not delayed (0.06 s) |
| Reverse: 077 held open 4 s; owner freezes / approves | neither delayed (0.05-0.06 s) |

Consequences for the run: do not paste anything else into the 078 transaction, and do not leave it open; the only measured harm of a slow 078 is a delay to the owner's freeze equal to how long the transaction stays open. 077 had no measured effect on in-flight work.

Not measured: contention with the real application under load; behaviour on PostgreSQL 16 (suite tests pass there, lock timings were not repeated); a freeze started while 078 waits in the lock queue (a queued ACCESS EXCLUSIVE request can make later readers queue behind it for up to the 5 s timeout; not separately timed).

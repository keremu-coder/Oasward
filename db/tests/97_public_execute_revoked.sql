-- Test 97: migration 077. PUBLIC cannot execute the six trigger functions or is_demo; the two real callers of is_demo still can; the guards still fire
-- (tests 74, 83, 85, 86, 95 and the demo tests run after this migration too, so they prove the freeze and the demo guard still work); the reversal puts
-- the old state back (negative control: the same checks then FAIL), and applying 077 again restores the protection.
-- Runs the real files (\ir is relative to this file). The reversal has its own transaction, so none is wrapped around it here.
create temp table p97(fn text);
insert into p97 values ('core.payment_freeze_guard()'), ('core.hold_freeze_guard()'), ('core.dispatch_freeze_guard()'), ('core.payroll_freeze_guard()'),
  ('core.crew_freeze_guard()'), ('core.refuse_demo_payment_step()'), ('core.is_demo(uuid)');

select t.eq((select count(*) from p97 where has_function_privilege('public', fn::regprocedure, 'execute'))::int, 0, 'after 077 PUBLIC can execute none of the seven');
select t.eq(has_function_privilege('oasward_app', 'core.is_demo(uuid)'::regprocedure, 'execute'), true, 'oasward_app can still call is_demo');
select t.eq(has_function_privilege('oasward_core', 'core.is_demo(uuid)'::regprocedure, 'execute'), true, 'oasward_core (which runs the definer functions that call it) can too');
select t.eq((select count(*) from p97 where fn like '%guard%' and has_function_privilege('oasward_app', fn::regprocedure, 'execute'))::int, 0, 'oasward_app cannot call any guard directly');
select t.eq((select count(*) from p97 where fn like '%guard%' and fn not like '%hire%' and (select prosecdef from pg_proc where oid = fn::regprocedure))::int, 5, 'the five guards are still security definer (unchanged)');
select t.eq((select count(*) from pg_trigger t2 join pg_proc p on p.oid = t2.tgfoid where not t2.tgisinternal and t2.tgenabled = 'O' and p.proname in ('payment_freeze_guard','hold_freeze_guard','dispatch_freeze_guard','payroll_freeze_guard','crew_freeze_guard','hire_claim_freeze_guard','refuse_demo_payment_step'))::int, 7, 'all seven triggers are installed and enabled');
-- A direct call is refused by the database.
select t.expect_error($$set local role oasward_app; select core.payment_freeze_guard()$$, 'permission denied');
reset role;

-- Negative control: the reversal gives PUBLIC the right again, and the same checks then see it.
\ir ../core/rollback/077_revoke_public_execute.down.sql
select t.eq((select count(*) from p97 where has_function_privilege('public', fn::regprocedure, 'execute'))::int, 7, 'after the reversal PUBLIC can execute all seven again (the check can fail)');
-- Twice is harmless, then 077 again.
\ir ../core/rollback/077_revoke_public_execute.down.sql
\ir ../core/077_revoke_public_execute.sql
select t.eq((select count(*) from p97 where has_function_privilege('public', fn::regprocedure, 'execute'))::int, 0, 'applying 077 again removes it');
select t.eq(has_function_privilege('oasward_core', 'core.is_demo(uuid)'::regprocedure, 'execute'), true, 'and is_demo still works for oasward_core');
drop table p97;

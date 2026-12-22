-- Test 96: the rollback of migration 074 removes exactly the hire-claim guard (trigger and function), loses no data, leaves every other
-- freeze guard alone, and migration 074 can then be applied again and enforces the freeze as before.
-- Runs the real files (\ir is relative to this file). The rollback script has its own transaction, so this test does not wrap one around it.
create temp table r96_before as
  select (select count(*) from core.hire_claims) as claims,
         (select count(*) from pg_trigger t where not t.tgisinternal and t.tgname like '%freeze%' and t.tgname <> 'hire_claim_freeze_guard') as other_guards,
         (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'core' and p.proname like '%freeze%' and p.proname <> 'hire_claim_freeze_guard') as other_functions;
select t.eq((select count(*) from pg_trigger where tgname = 'hire_claim_freeze_guard' and not tgisinternal)::int, 1, 'before the rollback the guard trigger is installed');

\ir ../core/rollback/074_freeze_hire_claims.down.sql

select t.eq((select count(*) from pg_trigger where tgname = 'hire_claim_freeze_guard' and not tgisinternal)::int, 0, 'the rollback removes the trigger');
select t.eq((select count(*) from pg_proc where proname = 'hire_claim_freeze_guard')::int, 0, 'and the function');
select t.eq((select count(*) from core.hire_claims), (select claims from r96_before), 'no hire claim data is lost');
select t.eq((select count(*) from pg_trigger t where not t.tgisinternal and t.tgname like '%freeze%'), (select other_guards from r96_before), 'every other freeze guard is untouched');
select t.eq((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'core' and p.proname like '%freeze%'), (select other_functions from r96_before), 'and every other freeze function');

-- The rollback can be run twice (if exists), then 074 can be applied again.
\ir ../core/rollback/074_freeze_hire_claims.down.sql
\ir ../core/074_freeze_hire_claims.sql

select t.eq((select count(*) from pg_trigger where tgname = 'hire_claim_freeze_guard' and not tgisinternal)::int, 1, 'after applying 074 again the trigger is back');
select t.eq((select tgenabled::text from pg_trigger where tgname = 'hire_claim_freeze_guard'), 'O', 'and enabled');
select t.eq((select prosecdef from pg_proc where oid = 'core.hire_claim_freeze_guard()'::regprocedure), true, 'the guard is security definer again');
drop table r96_before;

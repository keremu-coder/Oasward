-- Test 98: migration 078. RLS is on for core.step_up_spend_ctx with no policy and no FORCE; the application login still has no rights on it; the
-- freeze step-up still works (its functions are owned by the table owner, which RLS does not bind); and FORCE would break the freeze, which is
-- why 078 must never use it (negative control, rolled back).
begin;
select t.eq((select relrowsecurity from pg_class where oid = 'core.step_up_spend_ctx'::regclass), true, 'row-level security is on');
select t.eq((select relforcerowsecurity from pg_class where oid = 'core.step_up_spend_ctx'::regclass), false, 'and not forced');
select t.eq((select count(*) from pg_policy where polrelid = 'core.step_up_spend_ctx'::regclass)::int, 0, 'there is no policy, so nothing broad exists');
select t.eq((select count(*) from information_schema.role_table_grants where table_schema = 'core' and table_name = 'step_up_spend_ctx' and grantee in ('oasward_app','oasward_auth','PUBLIC'))::int, 0, 'no login has any right on it');
select t.expect_error($$set local role oasward_app; select * from core.step_up_spend_ctx$$, 'permission denied');
reset role;

-- The step-up freeze and lift still work end to end, and the step-up is still spent once.
do $$
declare a jsonb := t.company('Spend98'); tn uuid := (a->>'tenant')::uuid; own uuid := (a->>'owner')::uuid; s uuid;
begin
  perform t.ok((t.freeze(tn, own, true, 'rls test')->>'frozen')::boolean, 'a fresh step-up still freezes with RLS on');
  perform t.ok(not (t.freeze(tn, own, false, 'rls test lift')->>'frozen')::boolean, 'and lifts');
  s := core.record_step_up_for(tn, own, 'totp', 'payment.freeze');
  perform core.set_payment_freeze(tn, own, true, 'once', 'c', s);
  perform t.expect_error(format('select core.set_payment_freeze(%L,%L,true,null,null,%L)', tn, own, s), 'fresh_authentication_required');
end $$;
rollback;

-- Negative control: with FORCE the owner's own functions are bound by RLS, see no row, and the freeze step-up stops working.
begin;
alter table core.step_up_spend_ctx force row level security;
do $$
declare a jsonb := t.company('Force98'); tn uuid := (a->>'tenant')::uuid; own uuid := (a->>'owner')::uuid; broke boolean := false;
begin
  begin perform t.freeze(tn, own, true, 'forced'); exception when others then broke := true; end;
  perform t.ok(broke, 'with FORCE the freeze step-up fails: this is why 078 does not force');
end $$;
rollback;

-- The reversal removes RLS and can be run twice; applying 078 again restores it.
\ir ../core/rollback/078_step_up_spend_ctx_rls.down.sql
select t.eq((select relrowsecurity from pg_class where oid = 'core.step_up_spend_ctx'::regclass), false, 'after the reversal RLS is off again');
\ir ../core/rollback/078_step_up_spend_ctx_rls.down.sql
\ir ../core/078_step_up_spend_ctx_rls.sql
select t.eq((select relrowsecurity from pg_class where oid = 'core.step_up_spend_ctx'::regclass), true, 'applying 078 again turns it back on');

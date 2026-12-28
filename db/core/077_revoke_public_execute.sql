-- Oasward core, step 77: stop PUBLIC from being able to execute six trigger functions and the demo-company check. (Development migration. NOT approved for production, NOT applied anywhere.)
--
-- Finding (read-only catalog check of production, 23 Dec 2026): seven security-definer functions in schema core are executable by PUBLIC, so by every role:
--   the five older freeze guards (payment_, hold_, dispatch_, payroll_, crew_freeze_guard) and refuse_demo_payment_step are trigger functions, and
--   is_demo(uuid) is a yes/no check used by the demo-company guards.
-- Trigger functions cannot be called directly, so this is not an exploit. But a function nobody needs to call should not be callable, and the
-- newer guard (074) and the lock and step-up objects (073, 075) already revoke PUBLIC. This makes the older ones consistent.
--
-- Why this cannot switch the freeze off: PostgreSQL checks EXECUTE on a trigger function when the trigger is CREATED, not when it fires. The guards keep
-- firing for every writer exactly as before (test 97 proves it by freezing and then trying to write through the application login).
-- is_demo is different: it is called by security-definer functions that run as oasward_core, and it is owned by another role, so oasward_core would
-- lose it with PUBLIC. It is therefore granted to oasward_core and oasward_app (the two callers) explicitly, in the same transaction.
--
-- Does NOT change function owners. Two of these are owned by the role that applied the earlier migrations; moving ownership is a separate decision.
-- Apply as ONE transaction after 073:  psql -v ON_ERROR_STOP=1 --single-transaction -c "set lock_timeout = '5s'" -f 077_revoke_public_execute.sql
-- Reverse with db/core/rollback/077_revoke_public_execute.down.sql.

do $precondition$
begin
  if to_regprocedure('core.payment_freeze_guard()') is null or to_regprocedure('core.is_demo(uuid)') is null or to_regrole('oasward_core') is null or to_regrole('oasward_app') is null then
    raise exception 'migration_077_needs_earlier_migrations: one of the guard functions, is_demo or the roles is missing. Nothing was changed.';
  end if;
end $precondition$;

revoke all on function core.payment_freeze_guard() from public;
revoke all on function core.hold_freeze_guard() from public;
revoke all on function core.dispatch_freeze_guard() from public;
revoke all on function core.payroll_freeze_guard() from public;
revoke all on function core.crew_freeze_guard() from public;
revoke all on function core.refuse_demo_payment_step() from public;
revoke all on function core.is_demo(uuid) from public;
grant execute on function core.is_demo(uuid) to oasward_core, oasward_app;

-- Reversal of migration 077. NOT a migration: outside db/core/*.sql so the test runner never applies it. Run only by a person, as the migration owner
-- or a superuser, as one transaction. Gives PUBLIC execute on the seven functions again (an EQUIVALENT state to before 077: PUBLIC can execute; the stored ACL text is not byte-identical, because a default ACL that was NULL becomes explicit entries) and removes the explicit is_demo grant
-- to oasward_core. oasward_app keeps its is_demo grant, as it had before 077. Safe to run twice.
begin;
set local lock_timeout = '5s';
grant execute on function core.payment_freeze_guard() to public;
grant execute on function core.hold_freeze_guard() to public;
grant execute on function core.dispatch_freeze_guard() to public;
grant execute on function core.payroll_freeze_guard() to public;
grant execute on function core.crew_freeze_guard() to public;
grant execute on function core.refuse_demo_payment_step() to public;
grant execute on function core.is_demo(uuid) to public;
revoke execute on function core.is_demo(uuid) from oasward_core;
commit;

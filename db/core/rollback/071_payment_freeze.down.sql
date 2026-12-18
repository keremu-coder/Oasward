-- Reversal of migration 071 (payment freeze). NOT a migration: it is outside db/core/*.sql so the test runner and migration tooling never apply it.
-- Run only by a person, as the migration owner or a superuser, in ONE transaction, and ONLY on a database where 073 has NOT been applied
-- (073 replaces the setter that this file drops; for a database that has 073, see "Forward recovery for 073" in the audit memo: restore from backup).
-- Never run against a persistent database without a verified backup and written approval. Tested only on throwaway databases (db/tests/79).
--
-- Everything migration 071 created, in dependency order:
--   5 triggers : payment_freeze_guard (payments), hold_freeze_guard (critical_holds), dispatch_freeze_guard (bank_dispatches),
--                payroll_freeze_guard (payroll_runs), crew_freeze_guard (crew_sheets)
--   9 functions: core.payment_freeze_guard(), core.hold_freeze_guard(), core.dispatch_freeze_guard(), core.payroll_freeze_guard(),
--                core.crew_freeze_guard(), core.assert_not_frozen(uuid,text), core.freeze_lock_key(uuid),
--                core.set_payment_freeze(uuid,uuid,boolean,text,text), core.payment_freeze_state(uuid)
--   1 table    : core.payment_freezes, with its primary key, foreign keys, row-level-security flag and policy tenant_isolation
--   the revokes/grants on those objects go with them.
-- Not removed, by design: rows already written to the hash-linked audit trail (core.audit_log) and the outbox by earlier freeze/lift calls.
-- Those are history and are append-only.
begin;
drop trigger if exists payment_freeze_guard on core.payments;
drop trigger if exists hold_freeze_guard on core.critical_holds;
drop trigger if exists dispatch_freeze_guard on core.bank_dispatches;
drop trigger if exists payroll_freeze_guard on core.payroll_runs;
drop trigger if exists crew_freeze_guard on core.crew_sheets;
drop function if exists core.payment_freeze_guard();
drop function if exists core.hold_freeze_guard();
drop function if exists core.dispatch_freeze_guard();
drop function if exists core.payroll_freeze_guard();
drop function if exists core.crew_freeze_guard();
drop function if exists core.assert_not_frozen(uuid, text);
drop function if exists core.set_payment_freeze(uuid, uuid, boolean, text, text);
drop function if exists core.payment_freeze_state(uuid);
drop function if exists core.freeze_lock_key(uuid);
drop table if exists core.payment_freezes;
commit;

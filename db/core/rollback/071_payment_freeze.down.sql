-- Reversal of migration 071 (payment freeze). NOT a migration: it is outside db/core/*.sql so the test runner and migration tooling never apply it.
-- Run only by a person, as the migration owner or a superuser. The whole file is ONE statement (a single DO block), so the checks and the drops
-- succeed or fail together whatever the client does about transactions or ON_ERROR_STOP.
-- It REFUSES, before dropping anything, in two cases:
--   1. Any part of migration 073 is present (even half of it). 073 builds on 071 and its step-up and replay protections guard the freeze;
--      removing 071 underneath it would silently switch payment-freeze enforcement off. The check looks at the catalogs, not at any
--      migration-history table, so a missing or edited history record cannot get round it. For such a database use "Forward recovery for 073"
--      in the audit memo, or restore from a verified backup.
--   2. The transaction is not READ COMMITTED (a stale snapshot could hide a freeze that was just switched on).
--   3. A company's freeze is currently ON. Dropping the table would unfreeze it. Lift the freeze first (through the owner's normal freeze control).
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
do $rollback$
declare found text[]; freezes boolean := false;
begin
  -- Fixed name resolution (an operator's search_path must not change what "uuid" or "text" mean below) and a bounded lock wait (a long-running
  -- transaction must not leave this request queued, stalling every freeze check behind it): after 5 s the reversal fails and changes nothing.
  perform set_config('search_path', 'pg_catalog, pg_temp', true);
  perform set_config('lock_timeout', '5s', true);
  -- 00. Under REPEATABLE READ or SERIALIZABLE the first statement would fix a snapshot that cannot see a freeze committed while we wait for the lock,
  --     so the checks below could pass wrongly. Refuse before taking any lock or snapshot.
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'rollback_refused_isolation: run this in READ COMMITTED (the default); current isolation is %. Nothing was changed.', current_setting('transaction_isolation');
  end if;
  -- One reversal at a time. No freeze or step-up operation uses this lock, so it cannot block or deadlock with them.
  perform pg_advisory_xact_lock(hashtextextended('oasward:rollback:071', 0));
  -- Two passes. Pass 1 checks WITHOUT taking any lock, so a reversal that is going to be refused never blocks, or deadlocks with, a legitimate
  -- freeze or unfreeze. Only a reversal that passed pass 1 takes locks, in the same order the freeze function uses (step_up_events, then
  -- payment_freezes), and then checks again (pass 2) with fresh statements, so a 073 or a freeze that committed in between is still seen.
  for pass in 1..2 loop
    -- 1. Refuse if any object of migration 073 exists.
    select array_remove(array[
      case when exists (select 1 from pg_attribute a join pg_class c on c.oid = a.attrelid where c.relnamespace = 'core'::regnamespace and c.relname = 'step_up_events' and a.attname = 'action' and not a.attisdropped) then 'column step_up_events.action' end,
      case when exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid where t.tgname = 'step_up_action_guard' and not t.tgisinternal and c.relnamespace = 'core'::regnamespace and c.relname = 'step_up_events') then 'trigger step_up_action_guard' end,
      case when to_regprocedure('core.step_up_action_guard()') is not null then 'function step_up_action_guard()' end,
      case when to_regprocedure('core.record_step_up_for(uuid,uuid,text,text)') is not null then 'function record_step_up_for' end,
      case when to_regprocedure('core.set_payment_freeze(uuid,uuid,boolean,text,text,uuid)') is not null then 'function set_payment_freeze (6 arguments)' end,
      case when to_regclass('core.totp_steps_used') is not null then 'table totp_steps_used' end,
      case when to_regclass('core.step_up_spend_ctx') is not null then 'table step_up_spend_ctx' end,
      case when to_regprocedure('core.claim_totp_step(text,bigint)') is not null then 'function claim_totp_step' end
    ], null) into found;
    if coalesce(array_length(found, 1), 0) > 0 then
      raise exception 'rollback_refused_073_present: migration 073 is applied (or partly applied): %. Rolling back 071 now would remove payment-freeze enforcement. Nothing was changed. Use the forward-recovery plan or restore from backup.', array_to_string(found, ', ');
    end if;
    -- 2. Refuse if any company has its freeze on.
    -- (dynamic, so the check also works on a database where the table is already gone)
    if to_regclass('core.payment_freezes') is not null then
      execute 'select exists (select 1 from core.payment_freezes where frozen)' into freezes;
    end if;
    if freezes then
      raise exception 'rollback_refused_freeze_active: at least one company has its payment freeze ON. Lift it first; dropping the table would unfreeze it. Nothing was changed.';
    end if;
    if pass = 1 then
      if to_regclass('core.step_up_events') is not null then
        execute 'lock table core.step_up_events in share mode';                       -- holds off a migration 073 that starts now
      end if;
      if to_regclass('core.payment_freezes') is not null then
        execute 'lock table core.payment_freezes in access exclusive mode';           -- nobody can switch a freeze on until the drop
      end if;
    end if;
  end loop;
  -- 3. The reversal itself.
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
end
$rollback$;

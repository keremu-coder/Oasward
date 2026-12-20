-- Oasward core, step 74: the payment freeze also stops a hire claim being approved. (Development migration. NOT approved for production, NOT applied anywhere.)
--
-- Why: approving a hire claim (decide_hire_claim) certifies an amount the company owes. hire_payable_room() adds up approved claims, and
-- request_payment() uses that room to decide whether a hire payment needs the "hire_above_certified" hold. While payments are frozen, two people
-- holding hire.claim and hire.certify could approve claims that raise the room, so that payments requested after the freeze is lifted
-- would skip that hold. No money moves at the claim step, and the payment itself is still stopped by the freeze, but the claim approval is an
-- approval step of the same kind as a payroll run or a casual-labour sheet, which 071 already guards. This guards it the same way.
--
-- What stays allowed while frozen, on purpose: claiming (SUBMITTED), rejecting a claim, and every other procurement step (requisitions,
-- purchase orders, supplier account checks, hire agreements). None of those releases money, and stopping them would stop the business while
-- the owner investigates. A payment that depends on them is still refused at approve, instruct and send.
--
-- Apply as ONE transaction, after 071 and 073:  psql -v ON_ERROR_STOP=1 --single-transaction -f 074_freeze_hire_claims.sql
-- Reverse with db/core/rollback/074_freeze_hire_claims.down.sql (before anything that depends on it).

set role oasward_core;
set search_path = core, pg_temp;

do $check$
begin
  if to_regprocedure('core.assert_not_frozen(uuid,text)') is null then
    raise exception 'migration_074_needs_071: core.assert_not_frozen does not exist. Nothing was changed.';
  end if;
  if to_regclass('core.hire_claims') is null then
    raise exception 'migration_074_needs_030: core.hire_claims does not exist. Nothing was changed.';
  end if;
end $check$;

create function core.hire_claim_freeze_guard() returns trigger
language plpgsql security definer set search_path = core, pg_temp
as $$
begin
  if new.state = 'APPROVED' and (tg_op = 'INSERT' or new.state is distinct from old.state) then
    perform core.assert_not_frozen(new.tenant_id, 'a hire claim');
  end if;
  return new;
end $$;
create trigger hire_claim_freeze_guard before insert or update on hire_claims for each row execute function core.hire_claim_freeze_guard();

reset role;
revoke all on function core.hire_claim_freeze_guard() from public;

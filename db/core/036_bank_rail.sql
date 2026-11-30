-- Oasward core, step 36: the bank steps run through a "rail". A demo company uses a simulated bank, a real company never can.
-- Step 35 refused every bank step on a demo company. The demo should show the whole story, so it now runs through a simulated bank:
--   * A demo company may instruct, release, send, confirm and reconcile, but only with a bank reference that starts with SIM-.
--     The simulated bank is the only thing that makes a SIM- reference, so nothing a person types can look like it.
--   * A real company can never be sent with a SIM- reference. Nothing simulated can ever stand in for a bank on real money.
--   * A demo company can still never use a real reference, so no simulated company can ever claim a real transfer.

drop trigger a0_hold_decisions_demo on core.hold_decisions;
drop function core.refuse_demo_money();

create or replace function core.refuse_demo_payment_step() returns trigger
language plpgsql security definer set search_path = core, pg_temp
as $$
declare demo boolean := core.is_demo(new.tenant_id); simulated boolean := coalesce(new.bank_reference, '') like 'SIM-%';
begin
  if new.state is distinct from old.state then
    if new.state = 'SUBMITTED' and not demo and simulated then
      raise exception 'simulated_reference_on_real_company: a simulated bank reference cannot be used on a real company';
    end if;
    if new.state in ('SUBMITTED', 'CONFIRMED', 'CONFIRMATION_MISMATCH', 'RECONCILED') and demo and not simulated then
      raise exception 'demo_company: this is a demonstration company. Only the simulated bank is used here. No real payment is sent, confirmed or reconciled.';
    end if;
  end if;
  return new;
end $$;

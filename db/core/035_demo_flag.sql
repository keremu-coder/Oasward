-- Oasward core, step 35: a demo company is marked once, can never be unmarked, and can never move money.
-- Before this, nothing in the database separated a demo company from a real one (launch blockers, item 9).
--   * core.organizations.is_demo is false for every company, and true only after core.mark_demo.
--   * core.mark_demo works only on a company that has no payment record. It is not granted to the app role: it is run by the database owner.
--   * Once true it cannot become false, and it cannot be set any other way.
--   * A demo company cannot release a hold, instruct a payment, send it to the bank, confirm it or reconcile it.
--     The reading, the proposing and the approving still work, so the demo shows the whole story up to the point where money would leave.

alter table core.organizations add column is_demo boolean not null default false;

create function core.is_demo(p_tenant uuid) returns boolean
language sql stable security definer set search_path = core, pg_temp
as $$ select coalesce((select is_demo from core.organizations where id = p_tenant), false) $$;

create function core.guard_demo_flag() returns trigger
language plpgsql set search_path = core, pg_temp
as $$
begin
  if new.is_demo is distinct from old.is_demo then
    if old.is_demo then raise exception 'demo_flag_permanent: a demo company stays a demo company'; end if;
    if current_setting('core.marking_demo', true) is distinct from 'on' then raise exception 'demo_flag_only_by_mark_demo'; end if;
  end if;
  return new;
end $$;
create trigger organizations_demo_flag before update on core.organizations for each row execute function core.guard_demo_flag();

create function core.mark_demo(p_tenant uuid) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
begin
  if not exists (select 1 from core.organizations where id = p_tenant) then raise exception 'company_not_found'; end if;
  if exists (select 1 from core.payments where tenant_id = p_tenant) then raise exception 'company_has_payments: a company with payment records cannot be made a demo'; end if;
  if exists (select 1 from core.hold_decisions where tenant_id = p_tenant) then raise exception 'company_has_decisions: a company with released holds cannot be made a demo'; end if;
  perform set_config('core.marking_demo', 'on', true);
  update core.organizations set is_demo = true where id = p_tenant;
  perform set_config('core.marking_demo', 'off', true);
end $$;
revoke all on function core.mark_demo(uuid) from public;

create function core.refuse_demo_money() returns trigger
language plpgsql security definer set search_path = core, pg_temp
as $$
begin
  if core.is_demo(new.tenant_id) then raise exception 'demo_company: this is a demonstration company. No payment is released, sent to a bank, confirmed or reconciled here.'; end if;
  return new;
end $$;

create function core.refuse_demo_payment_step() returns trigger
language plpgsql security definer set search_path = core, pg_temp
as $$
begin
  if new.state is distinct from old.state and new.state in ('INSTRUCTED', 'SUBMITTED', 'CONFIRMED', 'CONFIRMATION_MISMATCH', 'RECONCILED') and core.is_demo(new.tenant_id) then
    raise exception 'demo_company: this is a demonstration company. No payment is released, sent to a bank, confirmed or reconciled here.';
  end if;
  return new;
end $$;

create trigger a0_hold_decisions_demo before insert on core.hold_decisions for each row execute function core.refuse_demo_money();
create trigger a0_payments_demo_step before update of state on core.payments for each row execute function core.refuse_demo_payment_step();

grant execute on function core.is_demo(uuid) to oasward_app;

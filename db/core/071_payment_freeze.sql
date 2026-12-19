-- Oasward core, step 71: one company-level payment freeze, enforced by the database. (Development migration. NOT approved for production.)
--
-- What it is: ONE row per company says whether payments are frozen. Only an active owner authority can change it, and every change is
-- written to the hash-linked audit trail. While it is on, the database itself refuses every step that lets Oasward-managed money go out:
--   * a payment becoming APPROVED, INSTRUCTED or SUBMITTED (approve_payment, instruct_payment, submit_payment_to_bank and any direct write),
--   * a bank dispatch being claimed (the reservation made just before a payment is sent to the bank),
--   * a critical hold being released or put into the waiting-to-release state (release_hold, finish_release),
--   * a payroll run being approved,
--   * a casual-labour sheet being approved.
-- The checks are triggers, so no route, function or hand-written statement can go round them.
--
-- What it does NOT do, and must never be described as doing:
--   * it does not recall or cancel a payment that was already sent to a bank (state SUBMITTED, CONFIRMED, RECONCILED stay as they are);
--   * it does not stop anything at the bank: a payment made from the bank app, a branch or a standing order is outside Oasward;
--   * it does not stop evidence collection, verification, investigations, rejecting a payment or a hold, or recording the bank's confirmation
--     of something already sent.
-- Concurrency: a release takes a shared advisory lock for the company and the freeze takes the exclusive one, so a release and a freeze
-- cannot interleave. A release that committed first has already passed the point where Oasward can stop it. One that arrives after the
-- freeze commits is refused.

set role oasward_core;
set search_path = core, pg_temp;

create table payment_freezes (
  tenant_id uuid primary key references organizations(id),
  frozen boolean not null default false,
  reason text,
  changed_by uuid references identities(id),
  changed_at timestamptz not null default now(),
  version int not null default 0
);
-- The app login has no grant on this table: it is read and changed only through the functions below.
alter table payment_freezes enable row level security;
create policy tenant_isolation on payment_freezes using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());

create function core.freeze_lock_key(p_tenant uuid) returns bigint
language sql immutable set search_path = core, pg_temp as $$ select hashtextextended('payment_freeze:' || p_tenant::text, 0) $$;

-- Raises payment_frozen when the company's freeze is on. Takes the shared lock first, so a freeze being switched on waits for releases
-- already in flight, and a release starting after it sees the committed freeze.
create function core.assert_not_frozen(p_tenant uuid, p_what text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
begin
  -- Under REPEATABLE READ or SERIALIZABLE the check below would read a snapshot taken before the lock wait and could miss a freeze that committed
  -- meanwhile. A guarded write in such a transaction is refused rather than allowed on stale information.
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'payment_freeze_requires_read_committed: % cannot be checked against the payment freeze in a % transaction; use READ COMMITTED (the default)', p_what, current_setting('transaction_isolation');
  end if;
  perform pg_advisory_xact_lock_shared(core.freeze_lock_key(p_tenant));
  if exists (select 1 from payment_freezes where tenant_id = p_tenant and frozen) then
    raise exception 'payment_frozen: the owner has frozen payments for this company, so % cannot go ahead until the owner lifts the freeze', p_what;
  end if;
end $$;

create function core.payment_freeze_guard() returns trigger
language plpgsql security definer set search_path = core, pg_temp
as $$
begin
  -- A payment can also be created already approved, instructed or submitted, so the insert is checked as well as the update.
  if new.state in ('APPROVED', 'INSTRUCTED', 'SUBMITTED') and (tg_op = 'INSERT' or new.state is distinct from old.state) then
    perform core.assert_not_frozen(new.tenant_id, 'this payment');
  end if;
  return new;
end $$;
create trigger payment_freeze_guard before insert or update on payments for each row execute function core.payment_freeze_guard();

create function core.hold_freeze_guard() returns trigger
language plpgsql security definer set search_path = core, pg_temp
as $$
begin
  if new.state in ('RELEASED_BY_OWNER', 'RELEASE_PENDING') and (tg_op = 'INSERT' or new.state is distinct from old.state) then
    perform core.assert_not_frozen(new.tenant_id, 'a held payment');
  end if;
  return new;
end $$;
create trigger hold_freeze_guard before insert or update on critical_holds for each row execute function core.hold_freeze_guard();

create function core.dispatch_freeze_guard() returns trigger
language plpgsql security definer set search_path = core, pg_temp
as $$
begin
  perform core.assert_not_frozen(new.tenant_id, 'sending a payment to the bank');
  return new;
end $$;
create trigger dispatch_freeze_guard before insert on bank_dispatches for each row execute function core.dispatch_freeze_guard();

create function core.payroll_freeze_guard() returns trigger
language plpgsql security definer set search_path = core, pg_temp
as $$
begin
  if new.state = 'APPROVED' and (tg_op = 'INSERT' or new.state is distinct from old.state) then
    perform core.assert_not_frozen(new.tenant_id, 'a payroll run');
  end if;
  return new;
end $$;
create trigger payroll_freeze_guard before insert or update on payroll_runs for each row execute function core.payroll_freeze_guard();

create function core.crew_freeze_guard() returns trigger
language plpgsql security definer set search_path = core, pg_temp
as $$
begin
  if new.state = 'APPROVED' and (tg_op = 'INSERT' or new.state is distinct from old.state) then
    perform core.assert_not_frozen(new.tenant_id, 'a casual-labour sheet');
  end if;
  return new;
end $$;
create trigger crew_freeze_guard before insert or update on crew_sheets for each row execute function core.crew_freeze_guard();

-- The only way to change the freeze. An active owner authority is required; nobody else, whatever permissions they hold.
create function core.set_payment_freeze(p_tenant uuid, p_actor uuid, p_on boolean, p_reason text, p_correlation text) returns jsonb
language plpgsql security definer set search_path = core, pg_temp
as $$
declare was boolean; v int;
begin
  perform core.need_context(p_tenant);
  if p_on is null then raise exception 'bad_request: say whether to freeze or lift'; end if;
  if core.active_authority(p_tenant, p_actor, null) is null then
    raise exception 'owner_authority_required: only an active owner can freeze or lift payments';
  end if;
  if length(coalesce(p_reason, '')) > 300 then raise exception 'reason_too_long'; end if;
  perform pg_advisory_xact_lock(core.freeze_lock_key(p_tenant));
  select frozen into was from payment_freezes where tenant_id = p_tenant for update;
  if not found then
    insert into payment_freezes (tenant_id, frozen, reason, changed_by, version) values (p_tenant, p_on, nullif(btrim(coalesce(p_reason, '')), ''), p_actor, case when p_on then 1 else 0 end);
    was := false;
    v := case when p_on then 1 else 0 end;
  elsif was is distinct from p_on then
    update payment_freezes set frozen = p_on, reason = nullif(btrim(coalesce(p_reason, '')), ''), changed_by = p_actor, changed_at = now(), version = version + 1
     where tenant_id = p_tenant returning version into v;
  else
    select version into v from payment_freezes where tenant_id = p_tenant;
    return jsonb_build_object('frozen', p_on, 'changed', false, 'version', v);
  end if;
  if was is distinct from p_on then
    perform core.log(p_tenant, p_actor, case when p_on then 'payment.freeze' else 'payment.unfreeze' end, 'company', p_tenant::text,
      jsonb_build_object('reason', nullif(btrim(coalesce(p_reason, '')), ''), 'version', v), p_correlation);
    perform core.emit(p_tenant, 'payment.freeze_changed', 'payment-freeze-' || p_tenant::text || '-' || v::text, jsonb_build_object('frozen', p_on, 'version', v));
  end if;
  return jsonb_build_object('frozen', p_on, 'changed', was is distinct from p_on, 'version', v);
end $$;

-- Read-only view of the state, for any screen that needs to say it. Needs the company context only.
create function core.payment_freeze_state(p_tenant uuid) returns jsonb
language plpgsql stable security definer set search_path = core, pg_temp
as $$
declare r payment_freezes;
begin
  perform core.need_context(p_tenant);
  select * into r from payment_freezes where tenant_id = p_tenant;
  if not found then return jsonb_build_object('frozen', false, 'changedAt', null, 'version', 0); end if;
  return jsonb_build_object('frozen', r.frozen, 'changedAt', r.changed_at, 'version', r.version);
end $$;

reset role;
revoke all on core.payment_freezes from public, oasward_app, oasward_auth;
revoke all on function core.assert_not_frozen(uuid, text), core.set_payment_freeze(uuid, uuid, boolean, text, text), core.payment_freeze_state(uuid), core.freeze_lock_key(uuid) from public;
grant execute on function core.set_payment_freeze(uuid, uuid, boolean, text, text), core.payment_freeze_state(uuid) to oasward_app;

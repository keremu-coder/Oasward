-- RESUME script for migration 073. NOT a migration (outside db/core/*.sql). Use only to finish 073 on a database where 073 stopped halfway
-- (see "Forward recovery for 073" in docs/OASWARD_PAYMENT_FREEZE_AND_SECURITY_AUDIT.md). It is 073 made repeatable: every statement can be run again.
-- It never touches migration 071's triggers or tables, so the freeze guards on payments, holds, dispatches, payroll and crew sheets stay enforced throughout.
-- Generated from 073 by db/core/recovery/make_073_resume.py (create becomes create or replace / if not exists; the old setter is dropped only if present).
-- db/tests/79 proves a database finished by this file is identical, object for object, to one migrated normally. Run it in ONE transaction.
-- Never run against a persistent database without a verified backup and written approval.
begin;
-- Precondition: 073 builds on 071. If 071 (or its guards) is missing, applying 073 would leave step-up and replay objects with nothing to protect, and
-- the recovery check would still say "complete". Refuse before anything is changed. (Run 073 in ONE transaction: psql --single-transaction -v ON_ERROR_STOP=1.)
do $precondition$
begin
  -- Wait for any reversal of 071 that is running (it holds this lock), so its outcome is what we check. Wait at most 5 seconds: an access-exclusive
  -- request that queues behind a long reader would block every step-up (and so every freeze) behind it. Timing out changes nothing; run 073 again.
  perform set_config('lock_timeout', '5s', true);
  lock table core.step_up_events in access exclusive mode;
  if to_regclass('core.payment_freezes') is null
     or (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid
          where t.tgname in ('payment_freeze_guard', 'hold_freeze_guard', 'dispatch_freeze_guard', 'payroll_freeze_guard', 'crew_freeze_guard')
            and not t.tgisinternal and c.relnamespace = 'core'::regnamespace) <> 5 then
    raise exception 'migration_073_requires_071: migration 071 (core.payment_freezes and its five guard triggers) is not fully present. Nothing was changed.';
  end if;
end
$precondition$;

set role oasward_core;
set search_path = core, pg_temp;

alter table step_up_events add column if not exists action text check (action is null or action in ('payment.freeze', 'payment.unfreeze'));

-- The only thing that lets an action-bound step-up be spent. A database setting (GUC) cannot do this job: any caller, including the application login,
-- can set one. This table has no grants for any login, so only the functions that own it (security definer, owned by oasward_core) can write it,
-- and only core.set_payment_freeze does, for the length of its own transaction.
create table if not exists step_up_spend_ctx (
  txid   xid8 primary key,
  action text not null check (action in ('payment.freeze', 'payment.unfreeze'))
);
revoke all on step_up_spend_ctx from public, oasward_app, oasward_auth;

create or replace function core.step_up_action_guard() returns trigger
language plpgsql security definer set search_path = core, pg_temp
as $$
begin
  if tg_op = 'UPDATE' then
    if new.action is distinct from old.action or new.identity_id is distinct from old.identity_id or new.tenant_id is distinct from old.tenant_id
       or new.verified_at is distinct from old.verified_at then
      raise exception 'step_up_immutable: a step-up cannot be changed, only spent';
    end if;
    if old.action is not null and new.consumed_at is not null and old.consumed_at is null
       and not exists (select 1 from core.step_up_spend_ctx c where c.txid = pg_current_xact_id() and c.action = old.action) then
      raise exception 'step_up_action_mismatch: this step-up was made for %, not for this action', old.action;
    end if;
    if old.consumed_at is not null and new.consumed_at is distinct from old.consumed_at then
      raise exception 'step_up_spent: a spent step-up cannot be changed';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists step_up_action_guard on step_up_events;
create trigger step_up_action_guard before update on step_up_events for each row execute function core.step_up_action_guard();

create or replace function core.record_step_up_for(p_tenant uuid, p_identity uuid, p_method text, p_action text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare s uuid;
begin
  perform core.need_context(p_tenant);
  if p_action not in ('payment.freeze', 'payment.unfreeze') then raise exception 'bad_request: unknown step-up action'; end if;
  if core.active_authority(p_tenant, p_identity, null) is null then raise exception 'owner_authority_required: only an active owner can make this step-up'; end if;
  insert into step_up_events (tenant_id, identity_id, method, action) values (p_tenant, p_identity, p_method, p_action) returning id into s;
  perform core.log(p_tenant, p_identity, 'auth.step_up', 'identity', p_identity::text, jsonb_build_object('method', p_method, 'action', p_action), null);
  return s;
end $$;

drop function if exists core.set_payment_freeze(uuid, uuid, boolean, text, text);

create or replace function core.set_payment_freeze(p_tenant uuid, p_actor uuid, p_on boolean, p_reason text, p_correlation text, p_step_up uuid) returns jsonb
language plpgsql security definer set search_path = core, pg_temp
as $$
declare was boolean; v int; su step_up_events; want text;
begin
  perform core.need_context(p_tenant);
  if p_on is null then raise exception 'bad_request: say whether to freeze or lift'; end if;
  if core.active_authority(p_tenant, p_actor, null) is null then
    raise exception 'owner_authority_required: only an active owner can freeze or lift payments';
  end if;
  if length(coalesce(p_reason, '')) > 300 then raise exception 'reason_too_long'; end if;
  want := case when p_on then 'payment.freeze' else 'payment.unfreeze' end;
  select * into su from step_up_events where id = p_step_up and tenant_id = p_tenant and identity_id = p_actor for update;
  if not found or su.consumed_at is not null or su.action is distinct from want
     or su.verified_at < clock_timestamp() - interval '2 minutes' or su.verified_at > clock_timestamp() + interval '1 minute' then
    raise exception 'fresh_authentication_required: verify with your six numbers again, then freeze or lift';
  end if;
  insert into step_up_spend_ctx (txid, action) values (pg_current_xact_id(), want) on conflict (txid) do update set action = excluded.action;
  update step_up_events set consumed_at = now() where id = p_step_up;
  delete from step_up_spend_ctx where txid = pg_current_xact_id();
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
    perform core.log(p_tenant, p_actor, want, 'company', p_tenant::text,
      jsonb_build_object('reason', nullif(btrim(coalesce(p_reason, '')), ''), 'version', v, 'step_up', p_step_up), p_correlation);
    perform core.emit(p_tenant, 'payment.freeze_changed', 'payment-freeze-' || p_tenant::text || '-' || v::text, jsonb_build_object('frozen', p_on, 'version', v));
  end if;
  return jsonb_build_object('frozen', p_on, 'changed', was is distinct from p_on, 'version', v);
end $$;

-- One accepted six-number time-step per factor. The primary key is the atomic claim.
create table if not exists totp_steps_used (
  factor_ref text not null check (factor_ref ~ '^[a-f0-9]{32,64}$'),
  step bigint not null check (step > 0),
  used_at timestamptz not null default now(),
  primary key (factor_ref, step)
);
alter table totp_steps_used enable row level security;

create or replace function core.claim_totp_step(p_factor_ref text, p_step bigint) returns boolean
language plpgsql security definer set search_path = core, pg_temp
as $$
declare n int;
begin
  if p_factor_ref is null or p_factor_ref !~ '^[a-f0-9]{32,64}$' or p_step is null or p_step <= 0 then raise exception 'bad_request: factor or step is not valid'; end if;
  insert into totp_steps_used (factor_ref, step) values (p_factor_ref, p_step) on conflict do nothing;
  get diagnostics n = row_count;
  -- Steps older than two days can never be accepted again (the check allows about a minute either side), so they are dropped here.
  delete from totp_steps_used where used_at < now() - interval '2 days';
  return n = 1;
end $$;

revoke all on core.totp_steps_used from public, oasward_app, oasward_auth;
revoke all on function core.record_step_up_for(uuid, uuid, text, text), core.claim_totp_step(text, bigint),
  core.set_payment_freeze(uuid, uuid, boolean, text, text, uuid), core.step_up_action_guard() from public;
grant execute on function core.record_step_up_for(uuid, uuid, text, text), core.claim_totp_step(text, bigint) to oasward_auth;
grant execute on function core.set_payment_freeze(uuid, uuid, boolean, text, text, uuid) to oasward_app;

reset role;
commit;

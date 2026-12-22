-- Oasward core, step 76: a freeze notification can no longer be swallowed after the freeze is reversed and applied again. (Development migration. NOT approved for production, NOT applied anywhere.)
--
-- Problem: each freeze change queues one notification under the key "payment-freeze-<company>-<version>". The version counter lives in core.payment_freezes.
-- If the freeze (071) is ever reversed and applied again, the table is new, the counter starts at 1 again, and the first change of the new life repeats a key
-- the old life already used. The notification queue ignores a repeated key, so that notification was dropped without a word. The freeze itself and the audit
-- trail were never affected; only the message to the owner.
--
-- Fix: the key also carries a token that is created when this migration is applied. A new life of the freeze means 076 is applied again, so a new token, so a new
-- key. Nothing else about the freeze changes: the function below is the 073 function with that one expression changed.
-- The old keys stay as they are; new notifications use the new form, which cannot equal an old one.
--
-- Order after a reversal: 071, then 073, then 075 (if used), then this. Applying 076 never fails a freeze: the token row is read inside the same function that
-- already needs the freeze tables.
-- Apply as ONE transaction, after 073:  psql -v ON_ERROR_STOP=1 --single-transaction -c "set lock_timeout = '5s'" -f 076_freeze_notification_token.sql
-- Reverse with db/core/rollback/076_freeze_notification_token.down.sql.

do $precondition$
begin
  if to_regprocedure('core.set_payment_freeze(uuid, uuid, boolean, text, text, uuid)') is null or to_regclass('core.step_up_events') is null then
    raise exception 'migration_076_needs_073: the step-up freeze (migration 073) is not present. Nothing was changed.';
  end if;
  if to_regclass('core.freeze_life') is not null then
    raise exception 'migration_076_already_applied: core.freeze_life exists. Nothing was changed.';
  end if;
end
$precondition$;

set role oasward_core;
set search_path = core, pg_temp;

create table freeze_life (
  only_row boolean primary key default true check (only_row),
  token text not null default gen_random_uuid()::text,
  created_at timestamptz not null default now()
);
insert into freeze_life default values;
create trigger freeze_life_fixed before update or delete on freeze_life for each row execute function core.refuse_change();
alter table freeze_life enable row level security;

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
    perform core.emit(p_tenant, 'payment.freeze_changed', 'payment-freeze-' || (select l.token from freeze_life l) || '-' || p_tenant::text || '-' || v::text, jsonb_build_object('frozen', p_on, 'version', v));
  end if;
  return jsonb_build_object('frozen', p_on, 'changed', was is distinct from p_on, 'version', v);
end $$;

reset role;
revoke all on core.freeze_life from public, oasward_app, oasward_auth;

-- Reversal of migration 076. NOT a migration: outside db/core/*.sql so the test runner never applies it. Run only by a person, as the migration owner or a
-- superuser, as one transaction. Restores the 073 function exactly as it was and removes core.freeze_life. Notifications queued under the new key form stay queued.
begin;
set local lock_timeout = '5s';
set local role oasward_core;
set local search_path = core, pg_temp;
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
reset role;
drop table core.freeze_life;
commit;

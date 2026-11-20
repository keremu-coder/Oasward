-- Oasward core, step 12: owner recovery key.
-- If the owner loses every device, a long random recovery key (made once, kept offline, only its hash stored here) can start a recovery.
-- The key never works at once: it opens a waiting period (policy recovery_wait_hours, default 72) during which every owner is alerted
-- and any active owner can cancel. Only after the wait, with the same key, ownership passes to a new identity, and the authority of the
-- owner who set the key is revoked. Wrong guesses are counted; five in an hour stop all attempts for that company for an hour.
-- Setting or replacing the key needs an active owner and fresh authentication.

set role oasward_core;
set search_path = core, pg_temp;

alter table procurement_policy add column recovery_wait_hours int not null default 72 check (recovery_wait_hours between 24 and 336);

create table recovery_keys (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  key_hash bytea not null check (octet_length(key_hash) = 32),
  set_by uuid not null references identities(id),
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);
create unique index recovery_keys_one_active on recovery_keys (tenant_id) where revoked_at is null;

create table recovery_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  key_id uuid not null references recovery_keys(id),
  state text not null default 'WAITING' check (state in ('WAITING', 'CANCELLED', 'COMPLETED')),
  note text not null default '',
  started_at timestamptz not null default now(),
  ready_at timestamptz not null,
  decided_at timestamptz,
  new_identity uuid references identities(id)
);
create unique index recovery_one_waiting on recovery_requests (tenant_id) where state = 'WAITING';

create table recovery_misses (
  id bigserial primary key,
  tenant_id uuid not null references organizations(id),
  at timestamptz not null default now()
);

alter table recovery_keys enable row level security;
alter table recovery_keys force row level security;
create policy tenant_isolation on recovery_keys using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
alter table recovery_requests enable row level security;
alter table recovery_requests force row level security;
create policy tenant_isolation on recovery_requests using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
alter table recovery_misses enable row level security;
alter table recovery_misses force row level security;
create policy tenant_isolation on recovery_misses using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());

create function core.set_recovery_key(p_tenant uuid, p_actor uuid, p_key_hash bytea, p_step_up uuid, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare k uuid; su step_up_events;
begin
  perform core.need_context(p_tenant);
  if core.active_authority(p_tenant, p_actor, null) is null then raise exception 'owner_authority_required: only an active owner can set the recovery key'; end if;
  if p_key_hash is null or octet_length(p_key_hash) <> 32 then raise exception 'recovery_key_invalid'; end if;
  select * into su from step_up_events where id = p_step_up and tenant_id = p_tenant and identity_id = p_actor for update;
  if not found or su.consumed_at is not null or su.verified_at < now() - interval '5 minutes' or su.verified_at > now() + interval '1 minute' then
    raise exception 'fresh_authentication_required: verify again, then continue';
  end if;
  update recovery_requests set state = 'CANCELLED', decided_at = now() where tenant_id = p_tenant and state = 'WAITING';
  update recovery_keys set revoked_at = now() where tenant_id = p_tenant and revoked_at is null;
  insert into recovery_keys (tenant_id, key_hash, set_by) values (p_tenant, p_key_hash, p_actor) returning id into k;
  update step_up_events set consumed_at = now() where id = p_step_up;
  perform core.log(p_tenant, p_actor, 'recovery.key_set', 'recovery_key', k::text, '{}'::jsonb, p_correlation);
  return k;
end $$;

-- Starts the waiting period. Needs no sign-in (the owner may have lost everything), only the key. A wrong key is counted, never explained.
create function core.start_recovery(p_tenant uuid, p_key_hash bytea, p_note text, p_correlation text) returns jsonb
language plpgsql security definer set search_path = core, pg_temp
as $$
declare k recovery_keys; r recovery_requests; pol procurement_policy; misses int;
begin
  perform core.need_context(p_tenant);
  select count(*) into misses from recovery_misses where tenant_id = p_tenant and at > now() - interval '1 hour';
  if misses >= 5 then return jsonb_build_object('started', false, 'reason', 'locked'); end if;
  select * into k from recovery_keys where tenant_id = p_tenant and revoked_at is null and key_hash = p_key_hash;
  if not found then
    insert into recovery_misses (tenant_id) values (p_tenant);
    return jsonb_build_object('started', false, 'reason', 'wrong');
  end if;
  select * into r from recovery_requests where tenant_id = p_tenant and state = 'WAITING';
  if not found then
    pol := core.policy_of(p_tenant);
    insert into recovery_requests (tenant_id, key_id, note, ready_at, state) values (p_tenant, k.id, left(btrim(coalesce(p_note, '')), 200), now() + make_interval(hours => pol.recovery_wait_hours), 'WAITING') returning * into r;
    perform core.log(p_tenant, null, 'recovery.started', 'recovery_request', r.id::text, jsonb_build_object('ready_at', r.ready_at), p_correlation);
    perform core.emit(p_tenant, 'recovery.started', 'recovery-started-' || r.id::text, jsonb_build_object('request', r.id, 'ready_at', r.ready_at));
  end if;
  return jsonb_build_object('started', true, 'request', r.id, 'ready_at', r.ready_at);
end $$;

-- Any active owner can stop a recovery at any time.
create function core.cancel_recovery(p_tenant uuid, p_actor uuid, p_request uuid, p_reason text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare r recovery_requests;
begin
  perform core.need_context(p_tenant);
  if core.active_authority(p_tenant, p_actor, null) is null then raise exception 'owner_authority_required: only an active owner can cancel a recovery'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'reason_required: write why'; end if;
  select * into r from recovery_requests where id = p_request and tenant_id = p_tenant for update;
  if not found then raise exception 'recovery_not_found'; end if;
  if r.state <> 'WAITING' then raise exception 'recovery_not_waiting: this recovery is %', r.state; end if;
  update recovery_requests set state = 'CANCELLED', decided_at = now() where id = p_request;
  perform core.log(p_tenant, p_actor, 'recovery.cancelled', 'recovery_request', p_request::text, jsonb_build_object('reason', p_reason), p_correlation);
end $$;

-- After the wait, with the same key: ownership passes to a new identity; the authority of the owner who set the key is revoked.
create function core.complete_recovery(p_tenant uuid, p_request uuid, p_key_hash bytea, p_new_name text, p_correlation text) returns jsonb
language plpgsql security definer set search_path = core, pg_temp
as $$
declare r recovery_requests; k recovery_keys; n uuid; misses int;
begin
  perform core.need_context(p_tenant);
  select count(*) into misses from recovery_misses where tenant_id = p_tenant and at > now() - interval '1 hour';
  if misses >= 5 then return jsonb_build_object('completed', false, 'reason', 'locked'); end if;
  if length(btrim(coalesce(p_new_name, ''))) < 2 then raise exception 'name_required'; end if;
  select * into r from recovery_requests where id = p_request and tenant_id = p_tenant for update;
  if not found or r.state <> 'WAITING' then raise exception 'recovery_not_waiting: there is no recovery waiting'; end if;
  select * into k from recovery_keys where id = r.key_id and tenant_id = p_tenant;
  if k.revoked_at is not null or k.key_hash <> p_key_hash then
    insert into recovery_misses (tenant_id) values (p_tenant);
    return jsonb_build_object('completed', false, 'reason', 'wrong');
  end if;
  if now() < r.ready_at then raise exception 'recovery_waiting: this recovery can be completed after %', to_char(r.ready_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI "UTC"'); end if;
  n := gen_random_uuid();
  insert into identities (id, display_name) values (n, btrim(p_new_name));
  insert into memberships (tenant_id, identity_id, role) values (p_tenant, n, 'owner');
  insert into owner_authorities (tenant_id, identity_id, kind, legal_basis, granted_by) values (p_tenant, n, 'owner', 'Recovery by recovery key, request ' || p_request::text, k.set_by);
  update owner_authorities set revoked_at = now(), revoked_by = n where tenant_id = p_tenant and identity_id = k.set_by and revoked_at is null;
  update recovery_keys set revoked_at = now() where id = k.id;
  update recovery_requests set state = 'COMPLETED', decided_at = now(), new_identity = n where id = p_request;
  perform core.log(p_tenant, n, 'recovery.completed', 'recovery_request', p_request::text, jsonb_build_object('new_identity', n, 'replaced', k.set_by), p_correlation);
  perform core.emit(p_tenant, 'recovery.completed', 'recovery-completed-' || p_request::text, jsonb_build_object('request', p_request));
  return jsonb_build_object('completed', true, 'identity', n);
end $$;

reset role;
revoke all on function core.set_recovery_key(uuid, uuid, bytea, uuid, text), core.start_recovery(uuid, bytea, text, text), core.cancel_recovery(uuid, uuid, uuid, text, text), core.complete_recovery(uuid, uuid, bytea, text, text) from public;
grant execute on function core.set_recovery_key(uuid, uuid, bytea, uuid, text), core.cancel_recovery(uuid, uuid, uuid, text, text) to oasward_app;
grant execute on function core.start_recovery(uuid, bytea, text, text), core.complete_recovery(uuid, uuid, bytea, text, text) to oasward_auth;

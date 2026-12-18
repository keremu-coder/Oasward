-- Test helpers. They live in schema t, which exists only in the throwaway test database.
create schema t;
grant usage on schema t to oasward_app, oasward_auth;

-- Runs a statement and requires it to fail with a message containing the pattern.
create function t.expect_error(p_sql text, p_pattern text) returns void
language plpgsql as $$
declare msg text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics msg = message_text;
    if msg not like '%' || p_pattern || '%' then
      raise exception 'wrong error. wanted [%], got [%], for: %', p_pattern, msg, p_sql;
    end if;
    return;
  end;
  raise exception 'expected an error containing [%] but the statement succeeded: %', p_pattern, p_sql;
end $$;

create function t.eq(p_got anyelement, p_want anyelement, p_what text) returns void
language plpgsql as $$
begin
  if p_got is distinct from p_want then raise exception 'FAILED %: got [%], wanted [%]', p_what, p_got, p_want; end if;
end $$;

create function t.ok(p_cond boolean, p_what text) returns void
language plpgsql as $$
begin
  if p_cond is not true then raise exception 'FAILED: %', p_what; end if;
end $$;

-- A company with one person in every role. Returns the ids. Leaves the tenant context on this company.
create function t.company(p_name text) returns jsonb
language plpgsql as $$
declare o jsonb; tn uuid; own uuid; r jsonb := '{}'; role text;
begin
  o := core.establish_organization(p_name, 'NG', 'NGN', p_name || ' Owner', 'CAC certificate RC-' || p_name, 'fixture');
  tn := (o->>'tenant_id')::uuid; own := (o->>'owner_identity_id')::uuid;
  perform core.use_tenant(tn);
  r := jsonb_build_object('tenant', tn, 'owner', own, 'authority', o->>'authority_id');
  foreach role in array array['admin', 'finance', 'procurement', 'storekeeper', 'auditor', 'director', 'employee'] loop
    r := r || jsonb_build_object(role, core.add_member(tn, own, p_name || ' ' || role, role, 'fixture'));
  end loop;
  r := r || jsonb_build_object('system', core.add_member(tn, own, p_name || ' system', 'system', 'fixture'));
  return r;
end $$;

create function t.hold(p_co jsonb, p_amount bigint default 120000000, p_required text[] default '{}', p_subject text default 'PW-0902') returns uuid
language plpgsql as $$
begin
  perform core.use_tenant((p_co->>'tenant')::uuid);
  return core.create_hold((p_co->>'tenant')::uuid, (p_co->>'finance')::uuid, null, 'invoice', p_subject, p_amount, 'NGN', 'critical',
    'Count was by someone not on the owner''s list', p_required, 'fixture');
end $$;

-- A fresh authentication for an identity, recorded the way the auth service records it.
create function t.stepup(p_co jsonb, p_identity uuid) returns uuid
language plpgsql as $$
begin
  perform core.use_tenant((p_co->>'tenant')::uuid);
  return core.record_step_up((p_co->>'tenant')::uuid, p_identity, 'passkey');
end $$;

-- A fresh step-up for the freeze (made for the action), then the call. Used by every test that needs to freeze or lift as an owner.
create function t.freeze(p_tenant uuid, p_actor uuid, p_on boolean, p_reason text default null) returns jsonb
language plpgsql as $$
declare s uuid;
begin
  perform core.use_tenant(p_tenant);
  s := core.record_step_up_for(p_tenant, p_actor, 'totp', case when p_on then 'payment.freeze' else 'payment.unfreeze' end);
  return core.set_payment_freeze(p_tenant, p_actor, p_on, p_reason, 'test', s);
end $$;

grant execute on all functions in schema t to oasward_app, oasward_auth;

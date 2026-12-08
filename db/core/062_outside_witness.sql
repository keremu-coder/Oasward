-- Oasward core, step 62: an outside witness who can see every time the owner steps around a control.
--
-- The owner names one to three outside people (an external accountant, a lawyer, a director, a family member) and gives each a private read-only link. The
-- link needs no sign-in. It shows the owner-level and control-weakening events of the last 90 days in plain words: holds released, approval limits changed,
-- people added or removed, authority granted, recovery started, bank-letter name exceptions, new tip links, support access, and changes to the witness
-- list itself. It also shows the head of the audit chain (sequence and hash), so a witness who keeps a note of it can later tell if history was rewritten.
-- Each look is recorded, and the owner and the audit trail can see when each witness last looked. If the owner ends a link, the witness who opens it
-- is told it was ended, and when, rather than seeing nothing, so ending a witness is not silent.
-- A witness sees events and the people who did them (name and seat), and only the old and new amounts of a policy change. Nothing else of the payload.
-- The database also refuses 20 wrong secrets an hour, as with the tip link.
-- Applied to production only with the founder's approval. The grants run as the function owner (oasward_core), before `reset role`.

set role oasward_core;
set search_path = core, pg_temp;

insert into role_permissions (role, permission) values ('owner', 'witness.manage');

create table witness_links (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  label text not null check (length(btrim(label)) between 3 and 80),
  secret_hash bytea not null check (octet_length(secret_hash) = 32),
  made_by uuid not null references identities(id),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz,
  revoked_at timestamptz
);
create table witness_misses (
  id bigserial primary key,
  tenant_id uuid not null references organizations(id),
  at timestamptz not null default now()
);
alter table witness_links enable row level security;
alter table witness_links force row level security;
create policy tenant_isolation on witness_links using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
alter table witness_misses enable row level security;
alter table witness_misses force row level security;
create policy tenant_isolation on witness_misses using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());

create function core.is_override_action(p_action text) returns boolean language sql immutable set search_path = core, pg_temp as
$$ select p_action like any (array['hold.release\_%', 'policy.%', 'recovery.%', 'member.%', 'authority.%', 'support.%', 'pay.change\_%', 'project.budget\_change\_%', 'witness.%'])
       or p_action in ('payment.mismatch_resolved', 'bank_account.name_exception', 'tip.link_made', 'fuel.baseline_set') $$;

create function core.override_words(p_action text) returns text language sql immutable set search_path = core, pg_temp as
$$ select case
     when p_action = 'hold.release_requested' then 'Asked to release a payment hold'
     when p_action = 'hold.release_completed' then 'Released a payment hold'
     when p_action = 'hold.release_cancelled' then 'Cancelled a request to release a hold'
     when p_action like 'policy.%' then 'Changed a company approval rule'
     when p_action = 'recovery.started' then 'Started recovery of the owner seat'
     when p_action = 'recovery.completed' then 'Completed recovery of the owner seat'
     when p_action = 'recovery.cancelled' then 'Cancelled recovery of the owner seat'
     when p_action = 'recovery.key_set' then 'Set the owner recovery key'
     when p_action = 'member.added' then 'Added a person to the company'
     when p_action = 'member.removed' then 'Removed a person from the company'
     when p_action like 'member.%' then 'Changed a person''s seat'
     when p_action = 'authority.granted' then 'Granted a person extra authority'
     when p_action = 'authority.revoked' then 'Took back extra authority'
     when p_action like 'authority.%' then 'Changed a person''s authority'
     when p_action = 'support.granted' then 'Let Oasward support see the company'
     when p_action = 'support.revoked' then 'Ended Oasward support access'
     when p_action = 'support.accessed' then 'Oasward support looked at the company'
     when p_action like 'pay.change\_%' then 'Asked to change someone''s pay'
     when p_action like 'project.budget\_change\_%' then 'Asked to change a project budget'
     when p_action = 'payment.mismatch_resolved' then 'Resolved a payment that did not match the bank'
     when p_action = 'bank_account.name_exception' then 'Verified a bank account whose name differs from the letter, with a written reason'
     when p_action = 'tip.link_made' then 'Made a new staff tip link'
     when p_action = 'fuel.baseline_set' then 'Changed the fuel use baseline for a machine'
     when p_action = 'witness.link_made' then 'Added an outside witness'
     when p_action = 'witness.link_revoked' then 'Ended an outside witness link'
     else 'A control was changed' end $$;

create function core.make_witness_link(p_tenant uuid, p_actor uuid, p_label text, p_secret_hash bytea, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare k uuid;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'witness.manage') then raise exception 'permission_denied: witness.manage'; end if;
  if length(btrim(coalesce(p_label, ''))) < 3 then raise exception 'label_required: say who the witness is, for example the external accountant''s name'; end if;
  if p_secret_hash is null or octet_length(p_secret_hash) <> 32 then raise exception 'witness_secret_invalid'; end if;
  if (select count(*) from witness_links where tenant_id = p_tenant and revoked_at is null) >= 3 then raise exception 'too_many_witnesses: three at most'; end if;
  insert into witness_links (tenant_id, label, secret_hash, made_by) values (p_tenant, left(btrim(p_label), 80), p_secret_hash, p_actor) returning id into k;
  perform core.log(p_tenant, p_actor, 'witness.link_made', 'witness_link', k::text, '{}'::jsonb, p_correlation);
  return k;
end $$;

create function core.revoke_witness_link(p_tenant uuid, p_actor uuid, p_link uuid, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'witness.manage') then raise exception 'permission_denied: witness.manage'; end if;
  update witness_links set revoked_at = now() where id = p_link and tenant_id = p_tenant and revoked_at is null;
  if not found then raise exception 'witness_not_found'; end if;
  perform core.log(p_tenant, p_actor, 'witness.link_revoked', 'witness_link', p_link::text, '{}'::jsonb, p_correlation);
end $$;

create function core.list_witness_links(p_tenant uuid, p_actor uuid) returns table (id uuid, label text, created_at timestamptz, last_seen_at timestamptz, revoked_at timestamptz)
language plpgsql security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'witness.manage') then raise exception 'permission_denied: witness.manage'; end if;
  return query select w.id, w.label, w.created_at, w.last_seen_at, w.revoked_at from witness_links w where w.tenant_id = p_tenant order by w.created_at desc;
end $$;

-- No sign-in. The caller names the company and holds the secret. Returns null for any wrong company or secret.
create function core.witness_view(p_tenant uuid, p_secret_hash bytea) returns jsonb
language plpgsql security definer set search_path = core, pg_temp
as $$
declare w witness_links; events jsonb; head audit_events; company text;
begin
  perform core.need_context(p_tenant);
  if (select count(*) from witness_misses where tenant_id = p_tenant and at > now() - interval '1 hour') >= 20 then return null; end if;
  select * into w from witness_links where tenant_id = p_tenant and secret_hash = p_secret_hash;
  if not found or p_secret_hash is null then
    insert into witness_misses (tenant_id) values (p_tenant);
    return null;
  end if;
  select name into company from organizations where id = p_tenant;
  if w.revoked_at is not null then
    return jsonb_build_object('status', 'ended', 'company', company, 'label', w.label, 'ended_on', w.revoked_at::date);
  end if;
  update witness_links set last_seen_at = now() where id = w.id;
  select * into head from audit_events where tenant_id = p_tenant order by seq desc limit 1;
  select coalesce(jsonb_agg(e order by (e->>'seq')::bigint desc), '[]'::jsonb) into events from (
    select jsonb_build_object(
      'seq', a.seq,
      'on', a.occurred_at::date,
      'what', core.override_words(a.action),
      'by', coalesce(i.display_name, 'Someone') || coalesce(' (' || m.role || ')', ''),
      'old_minor', case when a.action like 'policy.%' then a.payload->'old_minor' end,
      'new_minor', case when a.action like 'policy.%' then coalesce(a.payload->'new_minor', a.payload->'amount_minor') end) as e
      from audit_events a
      left join identities i on i.id = a.actor
      left join memberships m on m.tenant_id = a.tenant_id and m.identity_id = a.actor and m.status = 'active'
     where a.tenant_id = p_tenant and a.occurred_at > now() - interval '90 days' and core.is_override_action(a.action)
     order by a.seq desc limit 200) s;
  return jsonb_build_object('status', 'open', 'company', company, 'label', w.label, 'events', events,
    'head_seq', coalesce(head.seq, 0), 'head_hash', coalesce(encode(head.hash, 'hex'), ''));
end $$;

revoke all on function core.is_override_action(text), core.override_words(text), core.make_witness_link(uuid, uuid, text, bytea, text), core.revoke_witness_link(uuid, uuid, uuid, text),
  core.list_witness_links(uuid, uuid), core.witness_view(uuid, bytea) from public;
grant execute on function core.make_witness_link(uuid, uuid, text, bytea, text), core.revoke_witness_link(uuid, uuid, uuid, text), core.list_witness_links(uuid, uuid) to oasward_app;
grant execute on function core.witness_view(uuid, bytea) to oasward_auth;

reset role;

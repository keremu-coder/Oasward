-- Oasward core, step 56: an anonymous tip channel for staff.
--
-- A company's owner makes a private tip link. Anyone holding it can send a tip with no sign-in. The database keeps no name, no address, no device and
-- no time of day: a tip carries only the date it was received, a category and the text. At most 30 tips are taken per company per day, and a wrong
-- secret is counted and stopped after 20 an hour (the same shape as the recovery key). Only a seat holding tip.read (owner, auditor) can read tips; only
-- the owner can make or replace the link. Reading and handling a tip is written to the audit trail without the text. Making a new link ends the old one.
-- A tip is a lead, never proof, because anyone holding the link can say anything about anyone. So a tip has no field for a person and attaches to no
-- employee record, nothing in the system acts on a tip by itself (no hold, no block, no flag), and a tip cannot be closed without an outcome and a
-- note on what was checked. The outcomes are confirmed by records, not confirmed, or unfounded (a false or malicious tip); confirmed needs a longer
-- note naming the record that was checked.
-- This does not make a sender impossible to identify: the style of a message, or being the only person who knew a fact, can still point to someone,
-- and the hosting provider keeps its own request logs. The page tells senders so.
-- Applied to production only with the founder's approval. The grants run as the function owner (oasward_core), before `reset role`.

set role oasward_core;
set search_path = core, pg_temp;

insert into role_permissions (role, permission) values ('owner', 'tip.read'), ('auditor', 'tip.read'), ('owner', 'tip.manage');

create table tip_links (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  secret_hash bytea not null check (octet_length(secret_hash) = 32),
  made_by uuid not null references identities(id),
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);
create unique index tip_links_one_active on tip_links (tenant_id) where revoked_at is null;

create table tips (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  received_on date not null default current_date,
  category text not null check (category in ('payment', 'supplier', 'payroll', 'stock', 'owner_or_manager', 'other')),
  body text not null check (length(btrim(body)) between 10 and 3000),
  state text not null default 'new' check (state in ('new', 'looked_at', 'closed')),
  outcome text check (outcome in ('confirmed', 'not_confirmed', 'unfounded')),
  check ((state = 'closed') = (outcome is not null)),
  handled_by uuid references identities(id),
  handled_at timestamptz,
  note text not null default '' check (length(note) <= 500)
);

create table tip_misses (
  id bigserial primary key,
  tenant_id uuid not null references organizations(id),
  at timestamptz not null default now()
);

alter table tip_links enable row level security;
alter table tip_links force row level security;
create policy tenant_isolation on tip_links using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
alter table tips enable row level security;
alter table tips force row level security;
create policy tenant_isolation on tips using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
alter table tip_misses enable row level security;
alter table tip_misses force row level security;
create policy tenant_isolation on tip_misses using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());

create function core.make_tip_link(p_tenant uuid, p_actor uuid, p_secret_hash bytea, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare k uuid;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'tip.manage') then raise exception 'permission_denied: tip.manage'; end if;
  if p_secret_hash is null or octet_length(p_secret_hash) <> 32 then raise exception 'tip_secret_invalid'; end if;
  update tip_links set revoked_at = now() where tenant_id = p_tenant and revoked_at is null;
  insert into tip_links (tenant_id, secret_hash, made_by) values (p_tenant, p_secret_hash, p_actor) returning id into k;
  perform core.log(p_tenant, p_actor, 'tip.link_made', 'tip_link', k::text, '{}'::jsonb, p_correlation);
  return k;
end $$;

-- No sign-in. The caller names the company and holds the secret. Wrong secrets are counted. The tip records nothing about who sent it.
create function core.submit_tip(p_tenant uuid, p_secret_hash bytea, p_category text, p_body text) returns text
language plpgsql security definer set search_path = core, pg_temp
as $$
declare misses int; sent int;
begin
  perform core.need_context(p_tenant);
  select count(*) into misses from tip_misses where tenant_id = p_tenant and at > now() - interval '1 hour';
  if misses >= 20 then return 'locked'; end if;
  if p_secret_hash is null or not exists (select 1 from tip_links where tenant_id = p_tenant and revoked_at is null and secret_hash = p_secret_hash) then
    insert into tip_misses (tenant_id) values (p_tenant);
    return 'wrong';
  end if;
  select count(*) into sent from tips where tenant_id = p_tenant and received_on = current_date;
  if sent >= 30 then return 'full'; end if;
  insert into tips (tenant_id, category, body) values (p_tenant, p_category, btrim(p_body));
  return 'ok';
end $$;

create function core.list_tips(p_tenant uuid, p_actor uuid, p_correlation text) returns table (id uuid, received_on date, category text, body text, state text, outcome text, handled_by uuid, handled_at timestamptz, note text)
language plpgsql security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'tip.read') then raise exception 'permission_denied: tip.read'; end if;
  perform core.log(p_tenant, p_actor, 'tip.list_read', 'tip', 'all', '{}'::jsonb, p_correlation);
  return query select t.id, t.received_on, t.category, t.body, t.state, t.outcome, t.handled_by, t.handled_at, t.note from tips t where t.tenant_id = p_tenant order by t.received_on desc, t.id limit 200;
end $$;

create function core.handle_tip(p_tenant uuid, p_actor uuid, p_tip uuid, p_state text, p_outcome text, p_note text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare v_note text := left(btrim(coalesce(p_note, '')), 500);
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'tip.read') then raise exception 'permission_denied: tip.read'; end if;
  if p_state not in ('looked_at', 'closed') then raise exception 'tip_state_invalid'; end if;
  if p_state = 'looked_at' and p_outcome is not null then raise exception 'tip_state_invalid'; end if;
  if p_state = 'closed' then
    if p_outcome is null or p_outcome not in ('confirmed', 'not_confirmed', 'unfounded') then raise exception 'outcome_required: say whether the records confirmed it, did not confirm it, or it was unfounded'; end if;
    if length(v_note) < 10 then raise exception 'note_required: say in a few words what was checked'; end if;
    if p_outcome = 'confirmed' and length(v_note) < 40 then raise exception 'note_required: name the record that confirmed it, in at least 40 characters'; end if;
  end if;
  update tips set state = p_state, outcome = p_outcome, handled_by = p_actor, handled_at = now(), note = v_note where id = p_tip and tenant_id = p_tenant and state <> 'closed';
  if not found then raise exception 'tip_not_found'; end if;
  perform core.log(p_tenant, p_actor, 'tip.' || p_state, 'tip', p_tip::text, jsonb_build_object('outcome', p_outcome), p_correlation);
end $$;

revoke all on function core.make_tip_link(uuid, uuid, bytea, text), core.submit_tip(uuid, bytea, text, text), core.list_tips(uuid, uuid, text), core.handle_tip(uuid, uuid, uuid, text, text, text, text) from public;
grant execute on function core.make_tip_link(uuid, uuid, bytea, text), core.list_tips(uuid, uuid, text), core.handle_tip(uuid, uuid, uuid, text, text, text, text) to oasward_app;
grant execute on function core.submit_tip(uuid, bytea, text, text) to oasward_auth;

reset role;

-- Oasward core, step 46: controlled first-administrator bootstrap, invitation audit trail, cancellation and cleanup.
-- Additive to 045. Not applied to production. All new functions run as the table owner and are executable only by the support administrator role.

set role oasward_core;
set search_path = core, pg_temp;

-- Every invitation event is recorded and cannot be edited or removed by any runtime role.
create table support_invite_events (
  id bigserial primary key,
  invite_id uuid not null references support_operator_invites(id),
  kind text not null check (kind in ('issued', 'accepted', 'cancelled', 'expired', 'bootstrap_issued')),
  actor_operator_id uuid references support_operators(id),
  occurred_at timestamptz not null default now()
);
create index support_invite_events_invite on support_invite_events(invite_id, occurred_at);
revoke all on support_invite_events, support_invite_events_id_seq
  from public, oasward_app, oasward_auth, oasward_support, oasward_support_auth, oasward_support_admin;
grant all on support_invite_events to oasward_core;

create function core.support_invite_events_guard() returns trigger
language plpgsql set search_path = core, pg_temp as $$
begin
  raise exception 'support_invite_events_append_only';
end $$;
create trigger support_invite_events_no_change before update or delete on support_invite_events
for each row execute function core.support_invite_events_guard();

-- The 045 guard froze every invitation field. Cancelling needs one narrow exception: the expiry may be moved earlier, never later.
create or replace function core.support_operator_invite_guard() returns trigger
language plpgsql set search_path = core, pg_temp as $$
begin
  if tg_op = 'DELETE' then raise exception 'append_only: support invitations cannot be deleted'; end if;
  if (new.id, new.email, new.display_name, new.token_hash, new.created_by, new.created_at)
     is distinct from (old.id, old.email, old.display_name, old.token_hash, old.created_by, old.created_at) then
    raise exception 'invite_immutable';
  end if;
  if new.expires_at > old.expires_at then raise exception 'invite_immutable: expiry cannot be extended'; end if;
  if old.accepted_at is not null and (new.accepted_at is distinct from old.accepted_at or new.expires_at is distinct from old.expires_at) then raise exception 'invite_consumed'; end if;
  return new;
end $$;

-- Acceptance is recorded by the database itself when the invitation is marked accepted.
create function core.support_invite_accepted_event() returns trigger
language plpgsql security definer set search_path = core, pg_temp as $$
begin
  if old.accepted_at is null and new.accepted_at is not null then
    insert into support_invite_events(invite_id, kind) values(new.id, 'accepted');
  end if;
  return new;
end $$;
create trigger support_invite_accepted_audit after update of accepted_at on support_operator_invites
for each row execute function core.support_invite_accepted_event();

-- Issuing. The first administrator (bootstrap) is the only case with no inviter, and only while no operator has ever existed.
-- After that every invitation must name an active operator. Existing-operator and open-invitation cases give one generic error,
-- so the function does not tell its caller which addresses already belong to staff.
create or replace function core.create_support_operator_invite(
  p_email text, p_display_name text, p_token_hash bytea, p_hours integer, p_created_by uuid default null
) returns uuid
language plpgsql security definer set search_path = core, pg_temp as $$
declare invite_id uuid; email_value text := lower(btrim(coalesce(p_email, ''))); name_value text := btrim(coalesce(p_display_name, '')); first_one boolean;
begin
  if email_value !~ '^[^[:space:]@]+@[^[:space:]@]+$' or length(email_value) > 254 then raise exception 'support_invite_email_invalid'; end if;
  if length(name_value) not between 2 and 120 then raise exception 'support_invite_name_invalid'; end if;
  if p_token_hash is null or octet_length(p_token_hash) <> 32 then raise exception 'support_invite_token_invalid'; end if;
  if p_hours is null or p_hours < 1 or p_hours > 72 then raise exception 'support_invite_duration_invalid'; end if;
  perform pg_advisory_xact_lock(hashtext('support_invite_issue'));
  first_one := not exists (select 1 from support_operators);
  if p_created_by is null then
    if not first_one then raise exception 'support_inviter_required'; end if;
    if exists (select 1 from support_operator_invites i where i.accepted_at is null and i.expires_at > now()) then raise exception 'support_invite_not_available'; end if;
  elsif not exists (select 1 from support_operators o where o.id = p_created_by and o.status = 'active') then
    raise exception 'support_inviter_inactive';
  end if;
  if exists (select 1 from support_operators o where o.email = email_value)
     or exists (select 1 from support_operator_invites i where i.email = email_value and i.accepted_at is null and i.expires_at > now()) then
    raise exception 'support_invite_not_available';
  end if;
  insert into support_operator_invites(email, display_name, token_hash, expires_at, created_by)
  values(email_value, name_value, p_token_hash, now() + make_interval(hours => p_hours), p_created_by)
  returning id into invite_id;
  insert into support_invite_events(invite_id, kind, actor_operator_id)
  values(invite_id, case when first_one then 'bootstrap_issued' else 'issued' end, p_created_by);
  return invite_id;
end $$;

-- Cancelling a still-open invitation. The caller must be an active operator.
create function core.cancel_support_operator_invite(p_invite_id uuid, p_by uuid) returns boolean
language plpgsql security definer set search_path = core, pg_temp as $$
declare changed integer;
begin
  if not exists (select 1 from support_operators o where o.id = p_by and o.status = 'active') then raise exception 'support_inviter_inactive'; end if;
  update support_operator_invites set expires_at = now()
   where id = p_invite_id and accepted_at is null and expires_at > now();
  get diagnostics changed = row_count;
  if changed = 0 then return false; end if;
  insert into support_invite_events(invite_id, kind, actor_operator_id) values(p_invite_id, 'cancelled', p_by);
  return true;
end $$;

-- Safe retention: records expired invitations in the trail, then removes used or expired challenges older than a day
-- and rate-limit windows older than a day. Invitations themselves are never deleted. Run on a schedule by the founder's infrastructure.
create function core.sweep_support_auth() returns table(challenges_removed integer, rate_limits_removed integer, invites_expired integer)
language plpgsql security definer set search_path = core, pg_temp as $$
declare c integer; r integer; e integer;
begin
  insert into support_invite_events(invite_id, kind)
  select i.id, 'expired' from support_operator_invites i
   where i.accepted_at is null and i.expires_at <= now()
     and not exists (select 1 from support_invite_events v where v.invite_id = i.id and v.kind in ('expired', 'cancelled', 'accepted'));
  get diagnostics e = row_count;
  delete from support_auth_challenges where coalesce(used_at, expires_at) < now() - interval '1 day';
  get diagnostics c = row_count;
  delete from support_auth_rate_limits where updated_at < now() - interval '1 day';
  get diagnostics r = row_count;
  return query select c, r, e;
end $$;

revoke all on function core.support_invite_accepted_event() from public, oasward_app, oasward_auth, oasward_support, oasward_support_auth, oasward_support_admin;
revoke all on function core.cancel_support_operator_invite(uuid,uuid) from public, oasward_app, oasward_auth, oasward_support, oasward_support_auth;
revoke all on function core.sweep_support_auth() from public, oasward_app, oasward_auth, oasward_support, oasward_support_auth;
grant execute on function core.cancel_support_operator_invite(uuid,uuid) to oasward_support_admin;
grant execute on function core.sweep_support_auth() to oasward_support_admin;

-- Defence in depth for the staff tables. No runtime role has table grants, so these were already unreachable; with row security on and no policy,
-- an accidental future grant to a runtime role would still show nothing. The table owner (and the definer functions above) are not affected.
alter table support_operators enable row level security;
alter table support_operator_sessions enable row level security;
alter table support_operator_credentials enable row level security;
alter table support_operator_invites enable row level security;
alter table support_auth_challenges enable row level security;
alter table support_auth_rate_limits enable row level security;
alter table support_invite_events enable row level security;
revoke all on function core.close_support_sessions_on_operator_status() from public, oasward_app, oasward_auth, oasward_support, oasward_support_auth, oasward_support_admin;

reset role;

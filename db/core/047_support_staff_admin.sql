-- Oasward core, step 47: staff administration for platform support operators.
-- Invite, cancel, suspend or revoke other staff, and manage your own passkeys, all from a signed-in staff session.
-- Every function re-checks the session inside the database (live, not revoked, operator active). Anything that changes
-- something also needs a FRESH session (passkey verified in the last 10 minutes). Granted only to the staff sign-in role.
-- Not applied to production until approved.

set role oasward_core;
set search_path = core, pg_temp;

-- Every staff administration action is recorded and cannot be changed or removed.
create table support_staff_events (
  id bigserial primary key,
  actor_operator_id uuid not null references support_operators(id),
  kind text not null check (kind in ('invite_issued', 'invite_cancelled', 'operator_suspended', 'operator_revoked', 'passkey_added', 'passkey_removed')),
  target_operator_id uuid references support_operators(id),
  target_invite_id uuid references support_operator_invites(id),
  detail text check (detail is null or length(detail) <= 200),
  occurred_at timestamptz not null default now()
);
create index support_staff_events_recent on support_staff_events(occurred_at desc);
revoke all on support_staff_events, support_staff_events_id_seq
  from public, oasward_app, oasward_auth, oasward_support, oasward_support_auth, oasward_support_admin;
grant all on support_staff_events to oasward_core;
alter table support_staff_events enable row level security;

create function core.support_staff_events_guard() returns trigger
language plpgsql set search_path = core, pg_temp as $$
begin
  raise exception 'support_staff_events_append_only';
end $$;
create trigger support_staff_events_no_change before update or delete on support_staff_events
for each row execute function core.support_staff_events_guard();

-- A staff member adds a passkey to their own account through a new kind of challenge.
do $$
declare c record;
begin
  for c in select conname from pg_constraint
    where conrelid = 'core.support_auth_challenges'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%purpose%'
  loop
    execute format('alter table core.support_auth_challenges drop constraint %I', c.conname);
  end loop;
end $$;
alter table support_auth_challenges add constraint support_auth_challenges_purpose_known
  check (purpose in ('registration', 'login', 'credential'));
alter table support_auth_challenges add constraint support_auth_challenges_purpose_shape
  check ((purpose = 'registration' and operator_id is null and invite_id is not null)
      or (purpose = 'login' and operator_id is null and invite_id is null)
      or (purpose = 'credential' and operator_id is not null and invite_id is null));

-- Internal helper (not granted to anyone). Returns the operator behind a session, or refuses.
create function core.support_staff_actor(p_session uuid, p_token_hash bytea, p_need_fresh boolean) returns uuid
language plpgsql security definer set search_path = core, pg_temp as $$
declare op uuid; auth_at timestamptz;
begin
  if p_session is null or p_token_hash is null or octet_length(p_token_hash) <> 32 then raise exception 'staff_session_invalid'; end if;
  select s.operator_id, s.authenticated_at into op, auth_at
    from support_operator_sessions s join support_operators o on o.id = s.operator_id
   where s.id = p_session and s.token_hash = p_token_hash and s.revoked_at is null
     and s.expires_at > now() and o.status = 'active';
  if op is null then raise exception 'staff_session_invalid'; end if;
  if p_need_fresh and auth_at < now() - interval '10 minutes' then raise exception 'staff_session_stale'; end if;
  return op;
end $$;
revoke all on function core.support_staff_actor(uuid,bytea,boolean) from public, oasward_app, oasward_auth, oasward_support, oasward_support_auth, oasward_support_admin;

-- One read for the staff screen: who is staff, open invitations, my passkeys, recent actions. Needs a live session only.
create function core.staff_overview(p_session uuid, p_token_hash bytea) returns jsonb
language plpgsql security definer set search_path = core, pg_temp as $$
declare me uuid := core.support_staff_actor(p_session, p_token_hash, false);
begin
  return jsonb_build_object(
    'me', me,
    'operators', coalesce((select jsonb_agg(jsonb_build_object(
        'id', o.id, 'email', o.email, 'displayName', o.display_name, 'status', o.status, 'createdAt', o.created_at,
        'passkeys', (select count(*) from support_operator_credentials c where c.operator_id = o.id and c.revoked_at is null)
      ) order by o.created_at) from support_operators o), '[]'::jsonb),
    'invites', coalesce((select jsonb_agg(jsonb_build_object(
        'id', i.id, 'email', i.email, 'displayName', i.display_name, 'expiresAt', i.expires_at, 'createdAt', i.created_at
      ) order by i.created_at desc) from support_operator_invites i where i.accepted_at is null and i.expires_at > now()), '[]'::jsonb),
    'passkeys', coalesce((select jsonb_agg(jsonb_build_object(
        'id', c.credential_id, 'createdAt', c.created_at, 'lastUsedAt', c.last_used_at
      ) order by c.created_at) from support_operator_credentials c where c.operator_id = me and c.revoked_at is null), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(q.x order by q.at desc) from (
        select jsonb_build_object('kind', e.kind, 'by', a.email, 'target', t.email, 'at', e.occurred_at) as x, e.occurred_at as at
          from support_staff_events e join support_operators a on a.id = e.actor_operator_id left join support_operators t on t.id = e.target_operator_id
         order by e.occurred_at desc limit 20) q), '[]'::jsonb)
  );
end $$;

create function core.staff_invite(p_session uuid, p_token_hash bytea, p_email text, p_display_name text, p_invite_hash bytea, p_hours integer) returns uuid
language plpgsql security definer set search_path = core, pg_temp as $$
declare me uuid := core.support_staff_actor(p_session, p_token_hash, true); invite uuid;
begin
  invite := core.create_support_operator_invite(p_email, p_display_name, p_invite_hash, p_hours, me);
  insert into support_staff_events(actor_operator_id, kind, target_invite_id) values(me, 'invite_issued', invite);
  return invite;
end $$;

create function core.staff_cancel_invite(p_session uuid, p_token_hash bytea, p_invite uuid) returns boolean
language plpgsql security definer set search_path = core, pg_temp as $$
declare me uuid := core.support_staff_actor(p_session, p_token_hash, true); done boolean;
begin
  done := core.cancel_support_operator_invite(p_invite, me);
  if done then insert into support_staff_events(actor_operator_id, kind, target_invite_id) values(me, 'invite_cancelled', p_invite); end if;
  return done;
end $$;

-- Suspend or revoke ANOTHER operator. You cannot do it to yourself.
-- Status changes lock every active operator first, in a fixed order. Two administrators cannot suspend each other
-- at the same time and leave nobody who can sign in. A session that is no longer active is refused after the lock.
create function core.staff_set_status(p_session uuid, p_token_hash bytea, p_target uuid, p_status text) returns boolean
language plpgsql security definer set search_path = core, pg_temp as $$
declare me uuid; changed integer;
begin
  if p_status not in ('suspended', 'revoked') then raise exception 'staff_status_invalid'; end if;
  perform 1 from support_operators where status = 'active' order by id for update;
  me := core.support_staff_actor(p_session, p_token_hash, true);
  if p_target is null or p_target = me then raise exception 'staff_cannot_change_self'; end if;
  update support_operators set status = p_status where id = p_target and status = 'active';
  get diagnostics changed = row_count;
  if changed = 0 then return false; end if;
  if not exists (select 1 from support_operators where id = me and status = 'active') then
    raise exception 'staff_session_invalid';
  end if;
  insert into support_staff_events(actor_operator_id, kind, target_operator_id)
  values(me, case p_status when 'suspended' then 'operator_suspended' else 'operator_revoked' end, p_target);
  return true;
end $$;

-- Adding a passkey to your own account: begin (returns what the browser needs), then complete.
create function core.staff_begin_credential(p_session uuid, p_token_hash bytea, p_challenge_hash bytea)
returns table(challenge_id uuid, operator_id uuid, email text, display_name text, existing text[])
language plpgsql security definer set search_path = core, pg_temp as $$
declare me uuid := core.support_staff_actor(p_session, p_token_hash, true); ch uuid; n integer;
begin
  if p_challenge_hash is null or octet_length(p_challenge_hash) <> 32 then raise exception 'staff_challenge_invalid'; end if;
  select count(*) into n from support_operator_credentials c where c.operator_id = me and c.revoked_at is null;
  if n >= 5 then raise exception 'staff_passkey_limit'; end if;
  update support_auth_challenges x set used_at = now() where x.operator_id = me and x.purpose = 'credential' and x.used_at is null;
  insert into support_auth_challenges(challenge_hash, purpose, operator_id, expires_at)
  values(p_challenge_hash, 'credential', me, now() + interval '5 minutes') returning id into ch;
  return query select ch, o.id, o.email, o.display_name,
    coalesce((select array_agg(c.credential_id) from support_operator_credentials c where c.operator_id = me and c.revoked_at is null), '{}'::text[])
    from support_operators o where o.id = me;
end $$;

create function core.staff_complete_credential(
  p_session uuid, p_token_hash bytea, p_challenge_id uuid, p_challenge_hash bytea,
  p_credential_id text, p_public_key bytea, p_sign_count bigint, p_transports text[]
) returns boolean
language plpgsql security definer set search_path = core, pg_temp as $$
declare me uuid := core.support_staff_actor(p_session, p_token_hash, true); ch support_auth_challenges;
begin
  select * into ch from support_auth_challenges chrow
   where chrow.id = p_challenge_id and chrow.challenge_hash = p_challenge_hash and chrow.operator_id = me
     and chrow.purpose = 'credential' and chrow.used_at is null and chrow.expires_at > now() for update;
  if not found then raise exception 'staff_challenge_invalid'; end if;
  if p_credential_id is null or length(p_credential_id) not between 1 and 1024
     or p_public_key is null or octet_length(p_public_key) not between 1 and 4096
     or p_sign_count is null or p_sign_count < 0 then raise exception 'staff_credential_invalid'; end if;
  insert into support_operator_credentials(credential_id, operator_id, public_key, sign_count, transports)
  values(p_credential_id, me, p_public_key, p_sign_count, coalesce(p_transports, '{}'));
  update support_auth_challenges set used_at = now() where id = ch.id;
  insert into support_staff_events(actor_operator_id, kind, target_operator_id) values(me, 'passkey_added', me);
  return true;
end $$;

-- Remove one of your own passkeys. The last one cannot be removed, so nobody locks themselves out.
create function core.staff_revoke_credential(p_session uuid, p_token_hash bytea, p_credential_id text) returns boolean
language plpgsql security definer set search_path = core, pg_temp as $$
declare me uuid := core.support_staff_actor(p_session, p_token_hash, true); n integer; changed integer;
begin
  select count(*) into n from support_operator_credentials c where c.operator_id = me and c.revoked_at is null;
  if n <= 1 then raise exception 'staff_last_passkey'; end if;
  update support_operator_credentials set revoked_at = now() where credential_id = p_credential_id and operator_id = me and revoked_at is null;
  get diagnostics changed = row_count;
  if changed = 0 then return false; end if;
  insert into support_staff_events(actor_operator_id, kind, target_operator_id) values(me, 'passkey_removed', me);
  return true;
end $$;

revoke all on function core.staff_overview(uuid,bytea) from public, oasward_app, oasward_auth, oasward_support, oasward_support_admin;
revoke all on function core.staff_invite(uuid,bytea,text,text,bytea,integer) from public, oasward_app, oasward_auth, oasward_support, oasward_support_admin;
revoke all on function core.staff_cancel_invite(uuid,bytea,uuid) from public, oasward_app, oasward_auth, oasward_support, oasward_support_admin;
revoke all on function core.staff_set_status(uuid,bytea,uuid,text) from public, oasward_app, oasward_auth, oasward_support, oasward_support_admin;
revoke all on function core.staff_begin_credential(uuid,bytea,bytea) from public, oasward_app, oasward_auth, oasward_support, oasward_support_admin;
revoke all on function core.staff_complete_credential(uuid,bytea,uuid,bytea,text,bytea,bigint,text[]) from public, oasward_app, oasward_auth, oasward_support, oasward_support_admin;
revoke all on function core.staff_revoke_credential(uuid,bytea,text) from public, oasward_app, oasward_auth, oasward_support, oasward_support_admin;
revoke all on function core.support_staff_events_guard() from public, oasward_app, oasward_auth, oasward_support, oasward_support_auth, oasward_support_admin;

grant execute on function core.staff_overview(uuid,bytea) to oasward_support_auth;
grant execute on function core.staff_invite(uuid,bytea,text,text,bytea,integer) to oasward_support_auth;
grant execute on function core.staff_cancel_invite(uuid,bytea,uuid) to oasward_support_auth;
grant execute on function core.staff_set_status(uuid,bytea,uuid,text) to oasward_support_auth;
grant execute on function core.staff_begin_credential(uuid,bytea,bytea) to oasward_support_auth;
grant execute on function core.staff_complete_credential(uuid,bytea,uuid,bytea,text,bytea,bigint,text[]) to oasward_support_auth;
grant execute on function core.staff_revoke_credential(uuid,bytea,text) to oasward_support_auth;

reset role;

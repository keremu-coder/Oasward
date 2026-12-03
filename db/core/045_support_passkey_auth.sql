-- Oasward core, step 45: separate staff passkey authentication storage and RPC boundary.
-- No customer identity, passkey, or session is reused. All runtime roles remain NOLOGIN.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'oasward_support_auth') then create role oasward_support_auth nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'oasward_support_admin') then create role oasward_support_admin nologin; end if;
end $$;
grant usage on schema core to oasward_support_auth, oasward_support_admin;

set role oasward_core;
set search_path = core, pg_temp;

create table support_operator_credentials (
  credential_id text primary key check (length(credential_id) between 1 and 1024),
  operator_id uuid not null references support_operators(id),
  public_key bytea not null check (octet_length(public_key) between 1 and 4096),
  sign_count bigint not null default 0 check (sign_count >= 0),
  transports text[] not null default '{}',
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
create index support_operator_credentials_active on support_operator_credentials(operator_id) where revoked_at is null;
create unique index support_operator_sessions_token_hash on support_operator_sessions(token_hash);

create table support_operator_invites (
  id uuid primary key default gen_random_uuid(),
  email text not null check (email = lower(btrim(email)) and email ~ '^[^[:space:]@]+@[^[:space:]@]+$'),
  display_name text not null check (length(btrim(display_name)) between 2 and 120),
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  expires_at timestamptz not null,
  created_by uuid references support_operators(id),
  created_at timestamptz not null default now(),
  accepted_at timestamptz
);
create index support_operator_invites_open on support_operator_invites(email, expires_at) where accepted_at is null;

create table support_auth_challenges (
  id uuid primary key default gen_random_uuid(),
  challenge_hash bytea not null unique check (octet_length(challenge_hash) = 32),
  purpose text not null check (purpose in ('registration', 'login')),
  operator_id uuid references support_operators(id),
  invite_id uuid references support_operator_invites(id),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  used_at timestamptz,
  check ((purpose = 'registration' and operator_id is null and invite_id is not null)
      or (purpose = 'login' and operator_id is null and invite_id is null)),
  check (expires_at > created_at and expires_at <= created_at + interval '5 minutes')
);
create index support_auth_challenges_open on support_auth_challenges(expires_at) where used_at is null;

revoke all on support_operator_credentials, support_operator_invites, support_auth_challenges
  from public, oasward_app, oasward_auth, oasward_support, oasward_support_auth, oasward_support_admin;
grant all on support_operator_credentials, support_operator_invites, support_auth_challenges to oasward_core;

-- Rate-limit keys are HMACs produced by the trusted auth service. Raw IPs and emails
-- never enter this table. Separate keys can enforce both per-source and per-ceremony limits.
create table support_auth_rate_limits (
  key_hash bytea primary key check (octet_length(key_hash) = 32),
  window_started_at timestamptz not null,
  attempts integer not null check (attempts >= 1),
  updated_at timestamptz not null default now()
);
revoke all on support_auth_rate_limits from public, oasward_app, oasward_auth, oasward_support, oasward_support_auth, oasward_support_admin;
grant all on support_auth_rate_limits to oasward_core;

create function core.take_support_auth_attempt(p_key_hash bytea, p_limit integer, p_window_seconds integer)
returns boolean
language plpgsql security definer set search_path = core, pg_temp as $rate_limit$
declare attempt_count integer;
begin
  if p_key_hash is null or octet_length(p_key_hash) <> 32
     or p_limit is null or p_limit < 1 or p_limit > 100
     or p_window_seconds is null or p_window_seconds < 30 or p_window_seconds > 3600 then
    return false;
  end if;
  insert into support_auth_rate_limits as current_limit(key_hash, window_started_at, attempts, updated_at)
  values(p_key_hash, now(), 1, now())
  on conflict (key_hash) do update set
    window_started_at = case
      when current_limit.window_started_at <= now() - make_interval(secs => p_window_seconds) then now()
      else current_limit.window_started_at end,
    attempts = case
      when current_limit.window_started_at <= now() - make_interval(secs => p_window_seconds) then 1
      else current_limit.attempts + 1 end,
    updated_at = now()
  returning attempts into attempt_count;
  return attempt_count <= p_limit;
end $rate_limit$;

create function core.support_operator_credential_guard() returns trigger
language plpgsql set search_path = core, pg_temp as $$
begin
  if tg_op = 'DELETE' then raise exception 'append_only: support credentials cannot be deleted'; end if;
  if (new.credential_id, new.operator_id, new.public_key, new.created_at)
     is distinct from (old.credential_id, old.operator_id, old.public_key, old.created_at) then
    raise exception 'credential_immutable';
  end if;
  if new.sign_count < old.sign_count then raise exception 'credential_counter_rollback'; end if;
  if old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at then raise exception 'credential_revoked'; end if;
  if old.last_used_at is not null and (new.last_used_at is null or new.last_used_at < old.last_used_at) then raise exception 'credential_time_rollback'; end if;
  return new;
end $$;
create trigger support_operator_credentials_guard before update or delete on support_operator_credentials
for each row execute function core.support_operator_credential_guard();

create function core.support_operator_invite_guard() returns trigger
language plpgsql set search_path = core, pg_temp as $$
begin
  if tg_op = 'DELETE' then raise exception 'append_only: support invitations cannot be deleted'; end if;
  if (new.id, new.email, new.display_name, new.token_hash, new.expires_at, new.created_by, new.created_at)
     is distinct from (old.id, old.email, old.display_name, old.token_hash, old.expires_at, old.created_by, old.created_at) then
    raise exception 'invite_immutable';
  end if;
  if old.accepted_at is not null and new.accepted_at is distinct from old.accepted_at then raise exception 'invite_consumed'; end if;
  return new;
end $$;
create trigger support_operator_invites_guard before update or delete on support_operator_invites
for each row execute function core.support_operator_invite_guard();

create function core.support_auth_challenge_guard() returns trigger
language plpgsql set search_path = core, pg_temp as $$
begin
  if tg_op = 'DELETE' then raise exception 'append_only: support challenges cannot be deleted'; end if;
  if (new.id, new.challenge_hash, new.purpose, new.operator_id, new.invite_id, new.expires_at, new.created_at)
     is distinct from (old.id, old.challenge_hash, old.purpose, old.operator_id, old.invite_id, old.expires_at, old.created_at) then
    raise exception 'challenge_immutable';
  end if;
  if old.used_at is not null and new.used_at is distinct from old.used_at then raise exception 'challenge_consumed'; end if;
  return new;
end $$;
create trigger support_auth_challenges_guard before update or delete on support_auth_challenges
for each row execute function core.support_auth_challenge_guard();

-- A suspended/revoked operator loses every active session at once.
create function core.close_support_sessions_on_operator_status() returns trigger
language plpgsql security definer set search_path = core, pg_temp as $$
begin
  if old.status = 'active' and new.status in ('suspended', 'revoked') then
    update support_operator_sessions set revoked_at = coalesce(revoked_at, now())
    where operator_id = new.id and revoked_at is null;
  end if;
  return new;
end $$;
create trigger support_operator_status_closes_sessions after update of status on support_operators
for each row execute function core.close_support_sessions_on_operator_status();

-- Invitation creation is an administrative action. No public or application role can issue one.
create function core.create_support_operator_invite(
  p_email text, p_display_name text, p_token_hash bytea, p_hours integer, p_created_by uuid default null
) returns uuid
language plpgsql security definer set search_path = core, pg_temp as $$
declare invite_id uuid; email_value text := lower(btrim(coalesce(p_email, ''))); name_value text := btrim(coalesce(p_display_name, ''));
begin
  if email_value !~ '^[^[:space:]@]+@[^[:space:]@]+$' or length(email_value) > 254 then raise exception 'support_invite_email_invalid'; end if;
  if length(name_value) not between 2 and 120 then raise exception 'support_invite_name_invalid'; end if;
  if p_token_hash is null or octet_length(p_token_hash) <> 32 then raise exception 'support_invite_token_invalid'; end if;
  if p_hours is null or p_hours < 1 or p_hours > 72 then raise exception 'support_invite_duration_invalid'; end if;
  if exists (select 1 from support_operators where email = email_value)
     or exists (select 1 from support_operator_invites where email = email_value and accepted_at is null and expires_at > now()) then
    raise exception 'support_operator_or_invite_exists';
  end if;
  if p_created_by is not null and not exists (select 1 from support_operators where id = p_created_by and status = 'active') then
    raise exception 'support_inviter_inactive';
  end if;
  insert into support_operator_invites(email, display_name, token_hash, expires_at, created_by)
  values(email_value, name_value, p_token_hash, now() + make_interval(hours => p_hours), p_created_by)
  returning id into invite_id;
  return invite_id;
end $$;

-- Returns invitation metadata only to the trusted auth service, after presenting the token hash.
-- This lets the service create accurate WebAuthn user information without table access.
create function core.read_support_invite(p_token_hash bytea)
returns table(invite_id uuid, email text, display_name text)
language sql security definer set search_path = core, pg_temp as $invite$
  select i.id, i.email, i.display_name
  from support_operator_invites i
  where i.token_hash = p_token_hash and i.accepted_at is null and i.expires_at > now()
    and not exists (select 1 from support_operators o where o.email = i.email)
$invite$;

-- A registration ceremony is possible only with a valid, unused invitation.
create function core.begin_support_registration(p_token_hash bytea, p_challenge_hash bytea)
returns table(invite_id uuid, email text, display_name text, challenge_id uuid)
language plpgsql security definer set search_path = core, pg_temp as $$
declare inv support_operator_invites; challenge uuid;
begin
  if p_token_hash is null or octet_length(p_token_hash) <> 32 or p_challenge_hash is null or octet_length(p_challenge_hash) <> 32 then return; end if;
  select * into inv from support_operator_invites
   where token_hash = p_token_hash and accepted_at is null and expires_at > now() for update;
  if not found or exists (select 1 from support_operators so where so.email = inv.email) then return; end if;
  update support_auth_challenges ch set used_at = now()
   where ch.invite_id = inv.id and ch.purpose = 'registration' and ch.used_at is null;
  insert into support_auth_challenges(challenge_hash, purpose, invite_id, expires_at)
  values(p_challenge_hash, 'registration', inv.id, now() + interval '5 minutes') returning id into challenge;
  return query select inv.id, inv.email, inv.display_name, challenge;
end $$;

-- Call only after server-side WebAuthn verification has checked challenge, origin, RP ID,
-- credential response and user verification. Invite/challenge consumption is atomic.
create function core.complete_support_registration(
  p_invite_hash bytea, p_challenge_id uuid, p_challenge_hash bytea, p_credential_id text,
  p_public_key bytea, p_sign_count bigint, p_transports text[], p_session_hash bytea
) returns table(operator_id uuid, session_id uuid, email text, display_name text, expires_at timestamptz)
language plpgsql security definer set search_path = core, pg_temp as $$
declare inv support_operator_invites; ch support_auth_challenges; op uuid; sess uuid; expiry timestamptz;
begin
  select * into inv from support_operator_invites invrow
   where invrow.token_hash = p_invite_hash and invrow.accepted_at is null and invrow.expires_at > now() for update;
  if not found then raise exception 'support_invite_invalid_or_used'; end if;
  select * into ch from support_auth_challenges chrow
   where chrow.id = p_challenge_id and chrow.challenge_hash = p_challenge_hash and chrow.invite_id = inv.id
     and chrow.purpose = 'registration' and chrow.used_at is null and chrow.expires_at > now() for update;
  if not found then raise exception 'support_challenge_invalid_or_used'; end if;
  if exists (select 1 from support_operators so where so.email = inv.email) then raise exception 'support_operator_exists'; end if;
  if p_credential_id is null or length(p_credential_id) not between 1 and 1024
     or p_public_key is null or octet_length(p_public_key) not between 1 and 4096
     or p_sign_count is null or p_sign_count < 0
     or p_session_hash is null or octet_length(p_session_hash) <> 32 then raise exception 'support_credential_invalid'; end if;
  insert into support_operators(email, display_name) values(inv.email, inv.display_name) returning id into op;
  insert into support_operator_credentials(credential_id, operator_id, public_key, sign_count, transports)
  values(p_credential_id, op, p_public_key, p_sign_count, coalesce(p_transports, '{}'));
  update support_operator_invites set accepted_at = now() where id = inv.id;
  update support_auth_challenges set used_at = now() where id = ch.id;
  expiry := now() + interval '12 hours';
  insert into support_operator_sessions(operator_id, token_hash, authenticated_at, expires_at)
  values(op, p_session_hash, now(), expiry) returning id into sess;
  return query select op, sess, inv.email, inv.display_name, expiry;
end $$;

-- Discoverable credentials avoid email-based account enumeration. Every active
-- authenticator must have been registered with residentKey and user verification required.
create function core.begin_support_login(p_challenge_hash bytea)
returns table(challenge_id uuid)
language plpgsql security definer set search_path = core, pg_temp as $$
declare challenge uuid;
begin
  if p_challenge_hash is null or octet_length(p_challenge_hash) <> 32 then return; end if;
  insert into support_auth_challenges(challenge_hash, purpose, expires_at)
  values(p_challenge_hash, 'login', now() + interval '5 minutes') returning id into challenge;
  return query select challenge;
end $$;

-- The credential ID comes from the signed WebAuthn assertion. Only the trusted server
-- can call this function to obtain the public key needed to verify that assertion.
create function core.get_support_credential(p_challenge_id uuid, p_challenge_hash bytea, p_credential_id text)
returns table(operator_id uuid, display_name text, public_key bytea, sign_count bigint, transports text[])
language sql security definer set search_path = core, pg_temp as $cred$
  select o.id, o.display_name, c.public_key, c.sign_count, c.transports
  from support_operator_credentials c join support_operators o on o.id = c.operator_id
  where c.credential_id = p_credential_id and c.revoked_at is null and o.status = 'active'
    and exists (select 1 from support_auth_challenges ch
      where ch.id = p_challenge_id and ch.challenge_hash = p_challenge_hash
        and ch.purpose = 'login' and ch.used_at is null and ch.expires_at > now())
$cred$;
-- The challenge is consumed and the sign counter advanced in the same transaction as
-- session creation. Replaying a verified assertion cannot mint a second session.
create function core.complete_support_login(
  p_challenge_id uuid, p_challenge_hash bytea, p_credential_id text, p_new_sign_count bigint, p_session_hash bytea
) returns table(operator_id uuid, session_id uuid, email text, display_name text, expires_at timestamptz)
language plpgsql security definer set search_path = core, pg_temp as $$
declare ch support_auth_challenges; op support_operators; cred support_operator_credentials; sess uuid; expiry timestamptz;
begin
  select * into ch from support_auth_challenges chrow where chrow.id = p_challenge_id and chrow.challenge_hash = p_challenge_hash
    and chrow.purpose = 'login' and chrow.used_at is null and chrow.expires_at > now() for update;
  if not found then raise exception 'support_challenge_invalid_or_used'; end if;
  select * into cred from support_operator_credentials where credential_id = p_credential_id
    and revoked_at is null for update;
  if not found then raise exception 'support_credential_not_found'; end if;
  select * into op from support_operators where id = cred.operator_id and status = 'active';
  if not found then raise exception 'support_operator_inactive'; end if;
  if p_new_sign_count is null or p_new_sign_count < 0 or (cred.sign_count > 0 and p_new_sign_count <= cred.sign_count) then
    raise exception 'support_credential_counter_invalid';
  end if;
  if p_session_hash is null or octet_length(p_session_hash) <> 32 then raise exception 'support_session_hash_invalid'; end if;
  update support_operator_credentials set sign_count = greatest(sign_count, p_new_sign_count), last_used_at = now()
    where credential_id = cred.credential_id;
  update support_auth_challenges set used_at = now() where id = ch.id;
  expiry := now() + interval '12 hours';
  insert into support_operator_sessions(operator_id, token_hash, authenticated_at, expires_at)
    values(op.id, p_session_hash, now(), expiry) returning id into sess;
  return query select op.id, sess, op.email, op.display_name, expiry;
end $$;

create function core.read_support_session(p_session_id uuid, p_token_hash bytea)
returns table(operator_id uuid, email text, display_name text, authenticated_at timestamptz, expires_at timestamptz)
language sql security definer set search_path = core, pg_temp as $$
  select o.id, o.email, o.display_name, s.authenticated_at, s.expires_at
  from support_operator_sessions s join support_operators o on o.id = s.operator_id
  where s.id = p_session_id and s.token_hash = p_token_hash and s.revoked_at is null
    and s.expires_at > now() and o.status = 'active'
$$;

create function core.revoke_support_session(p_session_id uuid, p_token_hash bytea) returns boolean
language plpgsql security definer set search_path = core, pg_temp as $$
begin
  update support_operator_sessions set revoked_at = now()
   where id = p_session_id and token_hash = p_token_hash and revoked_at is null;
  return found;
end $$;

revoke all on function core.take_support_auth_attempt(bytea,integer,integer) from public, oasward_app, oasward_auth, oasward_support, oasward_support_admin;
revoke all on function core.create_support_operator_invite(text,text,bytea,integer,uuid) from public, oasward_app, oasward_auth, oasward_support, oasward_support_auth;
revoke all on function core.read_support_invite(bytea) from public, oasward_app, oasward_auth, oasward_support, oasward_support_admin;
revoke all on function core.begin_support_registration(bytea,bytea) from public, oasward_app, oasward_auth, oasward_support, oasward_support_admin;
revoke all on function core.complete_support_registration(bytea,uuid,bytea,text,bytea,bigint,text[],bytea) from public, oasward_app, oasward_auth, oasward_support, oasward_support_admin;
revoke all on function core.begin_support_login(bytea) from public, oasward_app, oasward_auth, oasward_support, oasward_support_admin;
revoke all on function core.get_support_credential(uuid,bytea,text) from public, oasward_app, oasward_auth, oasward_support, oasward_support_admin;
revoke all on function core.complete_support_login(uuid,bytea,text,bigint,bytea) from public, oasward_app, oasward_auth, oasward_support, oasward_support_admin;
revoke all on function core.read_support_session(uuid,bytea) from public, oasward_app, oasward_auth, oasward_support, oasward_support_admin;
revoke all on function core.revoke_support_session(uuid,bytea) from public, oasward_app, oasward_auth, oasward_support, oasward_support_admin;

grant execute on function core.take_support_auth_attempt(bytea,integer,integer) to oasward_support_auth;
grant execute on function core.create_support_operator_invite(text,text,bytea,integer,uuid) to oasward_support_admin;
grant execute on function core.read_support_invite(bytea) to oasward_support_auth;
grant execute on function core.begin_support_registration(bytea,bytea) to oasward_support_auth;
grant execute on function core.complete_support_registration(bytea,uuid,bytea,text,bytea,bigint,text[],bytea) to oasward_support_auth;
grant execute on function core.begin_support_login(bytea) to oasward_support_auth;
grant execute on function core.get_support_credential(uuid,bytea,text) to oasward_support_auth;
grant execute on function core.complete_support_login(uuid,bytea,text,bigint,bytea) to oasward_support_auth;
grant execute on function core.read_support_session(uuid,bytea) to oasward_support_auth;
grant execute on function core.revoke_support_session(uuid,bytea) to oasward_support_auth;

reset role;

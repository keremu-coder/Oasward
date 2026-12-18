-- Oasward core, step 72: durable records of refused security attempts. (Development migration. NOT approved for production.)
--
-- Problem: when a protected operation is refused by the database (a non-owner tries to release a hold, a payment is frozen, an owner
-- control is changed by someone who may not), the refusal is an exception, and the exception rolls back everything the transaction did,
-- including any audit row written inside it. The refused attempt then leaves no trace.
--
-- Design: the application catches the refusal, and AFTER the failed transaction has ended it calls core.record_security_attempt in a NEW
-- transaction. That write cannot be undone by the refused operation because it is not part of it. The function:
--   * writes one row to core.security_attempts (append-only; nobody can update or delete it) and one row to the hash-linked audit trail;
--   * takes the actor only as an identity id the server established from the signed-in session, and checks it is a member of that company.
--     A name or role sent by a client is never an input. The seat label is context only, and is cut down to a safe token;
--   * accepts only a fixed list of actions, a fixed list of outcomes and a short reason CODE (lower-case letters and underscores). It has
--     no field in which a password, recovery key, token or free text could be stored;
--   * dedupes: the same actor, action, subject and reason within the same minute is one event, however many times it is retried.
-- It records an attempt. It does not decide anything and does not change the refusal.
--
-- Limits, stated plainly: the record is only as complete as the application's calls to it; a crash between the refusal and the call loses
-- that one event; and a per-minute dedupe means a flood of identical attempts shows as one row per minute.

set role oasward_core;
set search_path = core, pg_temp;

create table security_attempts (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references organizations(id),
  occurred_at timestamptz not null default clock_timestamp(),
  actor uuid references identities(id),
  seat text check (seat is null or seat ~ '^[a-z0-9_-]{1,40}$'),
  action text not null check (action in ('hold.release_refused', 'hold.override_refused', 'payment.release_refused', 'payment.freeze_refused',
                                         'recovery.refused', 'owner_control.change_refused', 'permission.refused')),
  subject_type text not null check (subject_type ~ '^[a-z_]{2,40}$'),
  subject_ref text not null check (length(subject_ref) between 1 and 80 and subject_ref !~ '[[:space:]]'),
  outcome text not null check (outcome in ('refused', 'locked')),
  reason_code text not null check (reason_code ~ '^[a-z_]{3,60}$'),
  dedupe_key text not null,
  unique (tenant_id, dedupe_key)
);
create trigger security_attempts_append_only before update or delete on security_attempts for each row execute function core.refuse_change();
alter table security_attempts enable row level security;
alter table security_attempts force row level security;
create policy tenant_isolation on security_attempts using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());

create function core.record_security_attempt(p_tenant uuid, p_actor uuid, p_seat text, p_action text, p_subject_type text, p_subject_ref text,
                                             p_outcome text, p_reason text) returns boolean
language plpgsql security definer set search_path = core, pg_temp
as $$
declare who uuid := null; seat text := null; key text; n int; new_id bigint;
begin
  perform core.need_context(p_tenant);
  if p_actor is not null and exists (select 1 from memberships m where m.tenant_id = p_tenant and m.identity_id = p_actor) then who := p_actor; end if;
  if p_seat is not null and p_seat ~ '^[a-z0-9_-]{1,40}$' then seat := p_seat; end if;
  key := encode(sha256(convert_to(concat_ws('|', p_tenant::text, coalesce(who::text, '-'), coalesce(seat, '-'), p_action, p_subject_type, p_subject_ref, p_reason,
                                            floor(extract(epoch from clock_timestamp()) / 60)::text), 'UTF8')), 'hex');
  insert into security_attempts (tenant_id, actor, seat, action, subject_type, subject_ref, outcome, reason_code, dedupe_key)
  values (p_tenant, who, seat, p_action, p_subject_type, p_subject_ref, p_outcome, p_reason, key)
  on conflict (tenant_id, dedupe_key) do nothing
  returning id into new_id;
  get diagnostics n = row_count;
  if n = 0 then return false; end if;
  perform core.log(p_tenant, who, 'security.attempt', 'security', new_id::text,
    jsonb_build_object('action', p_action, 'outcome', p_outcome, 'reason', p_reason, 'subject_type', p_subject_type, 'subject_ref', p_subject_ref, 'seat', seat), null);
  return true;
end $$;

-- Who may read them: an owner, an auditor or anyone with audit.read.
create function core.security_attempts_for(p_tenant uuid, p_actor uuid, p_limit int default 100)
returns table (id bigint, occurred_at timestamptz, actor uuid, seat text, action text, subject_type text, subject_ref text, outcome text, reason_code text)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'audit.read') then raise exception 'permission_denied: audit.read'; end if;
  return query select s.id, s.occurred_at, s.actor, s.seat, s.action, s.subject_type, s.subject_ref, s.outcome, s.reason_code
                 from security_attempts s where s.tenant_id = p_tenant order by s.id desc limit greatest(1, least(coalesce(p_limit, 100), 500));
end $$;

reset role;
revoke all on core.security_attempts from public, oasward_app, oasward_auth;
revoke all on function core.record_security_attempt(uuid, uuid, text, text, text, text, text, text), core.security_attempts_for(uuid, uuid, int) from public;
grant execute on function core.record_security_attempt(uuid, uuid, text, text, text, text, text, text), core.security_attempts_for(uuid, uuid, int) to oasward_app;

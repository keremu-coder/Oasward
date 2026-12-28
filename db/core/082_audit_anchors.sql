-- Migration 082 (R-04): audit-chain anchors. NOT applied to production.
--
-- The problem: core.verify_audit_chain proves the chain is consistent with itself. Someone who can write to the database as an administrator can delete the
-- LAST events (or rewrite a whole suffix and recompute every hash) and the chain still verifies. Only a copy of the chain head kept OUTSIDE the database can
-- tell. Budget is zero, so "outside" means the owner's own copy (a printed or messaged receipt line), not a paid service.
--
-- What this adds:
--   audit_anchors              append-only record of (seq, hash) heads taken at a moment, who took them, and where the owner keeps the copy.
--   record_audit_anchor        takes the current head after verifying the chain since the previous anchor (so a broken chain is never anchored), idempotent.
--   audit_chain_status         one call that says: chain consistent, no gaps, every anchor still matches the live chain, deleted tail, rewritten history, stale anchor.
--   verify_audit_receipts      checks receipt lines the owner holds OUTSIDE the database against the live chain. Works even if the anchors table was wiped.
--
-- Honest limits (also in docs/remediation/R-04_AUDIT_ANCHOR.md):
--   * An administrator can change anything AFTER the newest copy that exists outside the database. Detection covers history up to the newest receipt only.
--     Receipts must be taken often and kept somewhere the administrator cannot reach (the owner's phone, an email, paper).
--   * Anchors stored in the database are evidence against anyone who cannot also edit the anchors table; an administrator who can is caught only by receipts.
--   * Nothing here publishes anything automatically: that needs a place outside the database, which costs a decision (see the document).
-- Apply as ONE transaction:  psql -v ON_ERROR_STOP=1 --single-transaction -f 082_audit_anchors.sql
-- Reverse with db/core/rollback/082_audit_anchors.down.sql (the table is kept as audit_anchors_archived_082).

set role oasward_core;
set search_path = core, pg_temp;

do $check$
begin
  if to_regclass('core.audit_events') is null or to_regprocedure('core.verify_audit_chain(uuid)') is null or to_regprocedure('core.audit_hash(core.audit_events)') is null
     or to_regprocedure('core.active_authority(uuid,uuid,uuid)') is null then
    raise exception 'migration_082_needs_earlier_steps: the audit chain functions are missing. Nothing was changed.';
  end if;
end $check$;

create table core.audit_anchors (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references core.organizations(id),
  seq bigint not null check (seq >= 1),
  hash bytea not null check (length(hash) = 32),
  kind text not null check (kind in ('automatic', 'owner_receipt', 'external_copy')),
  reference text check (reference is null or length(reference) <= 200),
  recorded_by uuid references core.identities(id),
  recorded_at timestamptz not null default clock_timestamp(),
  unique (tenant_id, seq, kind)
);
create index audit_anchors_latest on core.audit_anchors (tenant_id, seq desc);

alter table core.audit_anchors enable row level security;
alter table core.audit_anchors force row level security;
create policy tenant_isolation on core.audit_anchors using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
grant select on core.audit_anchors to oasward_app;

create trigger audit_anchors_no_change before update or delete on core.audit_anchors for each row execute function core.refuse_change();
create trigger audit_anchors_no_truncate before truncate on core.audit_anchors for each statement execute function core.refuse_change();

-- ---------------------------------------------------------------- take an anchor

create function core.record_audit_anchor(p_tenant uuid, p_actor uuid, p_kind text, p_reference text, p_correlation text)
returns table (seq bigint, hash_hex text, recorded_at timestamptz, created boolean)
language plpgsql security definer set search_path = core, pg_temp
as $$
declare head record; a record; r audit_events; expected_prev bytea; expected_seq bigint; live bytea; existing audit_anchors; made audit_anchors;
begin
  perform core.need_context(p_tenant);
  if p_kind not in ('automatic', 'owner_receipt', 'external_copy') then raise exception 'bad_anchor_kind'; end if;
  if p_kind = 'automatic' then
    if not core.has_permission(p_tenant, p_actor, 'audit.read') then raise exception 'permission_denied: audit.read'; end if;
  elsif core.active_authority(p_tenant, p_actor, null) is null then
    raise exception 'owner_authority_required: only the owner records a receipt or an outside copy';
  end if;
  -- the same lock the chain uses to add an event: the head cannot move while the anchor is checked and written
  perform pg_advisory_xact_lock(hashtextextended(p_tenant::text, 42));
  select e.seq, e.hash into head from audit_events e where e.tenant_id = p_tenant order by e.seq desc limit 1;
  if not found then raise exception 'no_events: there is nothing to anchor yet'; end if;
  -- the newest anchor must still match, then the WHOLE chain is verified: an edit before the anchor would not move the anchor's hash
  select x.seq, x.hash into a from audit_anchors x where x.tenant_id = p_tenant order by x.seq desc limit 1;
  if found then
    select e.hash into live from audit_events e where e.tenant_id = p_tenant and e.seq = a.seq;
    if live is null then raise exception 'audit_tail_missing: the newest anchor (event %) points at an event that is gone', a.seq; end if;
    if live <> a.hash then raise exception 'audit_rewritten_at_anchor: event % no longer matches its anchor', a.seq; end if;
  end if;
  expected_prev := decode(repeat('00', 32), 'hex'); expected_seq := 1;
  for r in select * from audit_events e where e.tenant_id = p_tenant order by e.seq loop
    if r.seq <> expected_seq or r.prev_hash <> expected_prev or r.hash <> core.audit_hash(r) then
      raise exception 'audit_chain_broken_at_%: a broken chain is never anchored', r.seq;
    end if;
    expected_prev := r.hash; expected_seq := expected_seq + 1;
  end loop;
  if expected_seq - 1 <> head.seq then raise exception 'audit_chain_broken_at_%: events are missing', expected_seq; end if;
  select * into existing from audit_anchors x where x.tenant_id = p_tenant and x.seq = head.seq and x.kind = p_kind;
  if found then
    if existing.hash <> head.hash then raise exception 'audit_rewritten_at_anchor: event % differs from its anchor', head.seq; end if;
    return query select existing.seq, encode(existing.hash, 'hex'), existing.recorded_at, false;
    return;
  end if;
  insert into audit_anchors (tenant_id, seq, hash, kind, reference, recorded_by) values (p_tenant, head.seq, head.hash, p_kind, nullif(btrim(coalesce(p_reference, '')), ''), p_actor) returning * into made;
  return query select made.seq, encode(made.hash, 'hex'), made.recorded_at, true;
end $$;

-- ---------------------------------------------------------------- what the owner copies outside the database

create function core.audit_receipt_line(p_tenant uuid, p_seq bigint, p_hash_hex text, p_at timestamptz) returns text
language sql immutable set search_path = core, pg_temp
as $$
  select 'OASWARD-AUDIT v1 ' || left(p_tenant::text, 8) || ' seq=' || p_seq || ' hash=' || p_hash_hex || ' at=' || to_char(p_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
         || ' check=' || left(encode(sha256(convert_to(left(p_tenant::text, 8) || '|' || p_seq || '|' || p_hash_hex, 'UTF8')), 'hex'), 8)
$$;

-- ---------------------------------------------------------------- one call that says whether the record can be trusted

create function core.audit_chain_status(p_tenant uuid) returns jsonb
language plpgsql stable security definer set search_path = core, pg_temp
as $$
declare r audit_events; expected_prev bytea := decode(repeat('00', 32), 'hex'); expected_seq bigint := 1; broken bigint; head_seq bigint := 0; head_hash bytea; n bigint := 0;
  a record; live bytea; problems jsonb := '[]'; anchors int := 0; last_anchor_seq bigint; last_anchor_at timestamptz; warn jsonb := '[]';
begin
  perform core.need_context(p_tenant);
  for r in select * from audit_events e where e.tenant_id = p_tenant order by e.seq loop
    n := n + 1;
    if broken is null and (r.seq <> expected_seq or r.prev_hash <> expected_prev or r.hash <> core.audit_hash(r)) then broken := r.seq; end if;
    expected_prev := r.hash; expected_seq := r.seq + 1; head_seq := r.seq; head_hash := r.hash;
  end loop;
  if broken is not null then problems := problems || jsonb_build_object('code', 'chain_broken', 'at', broken); end if;
  if broken is null and n <> head_seq then problems := problems || jsonb_build_object('code', 'gap', 'events', n, 'head', head_seq); end if;
  for a in select * from audit_anchors x where x.tenant_id = p_tenant order by x.seq loop
    anchors := anchors + 1;
    if a.seq > head_seq then
      problems := problems || jsonb_build_object('code', 'tail_deleted', 'anchor', a.seq, 'head', head_seq, 'events_missing', a.seq - head_seq);
    else
      select e.hash into live from audit_events e where e.tenant_id = p_tenant and e.seq = a.seq;
      if live is null then problems := problems || jsonb_build_object('code', 'event_missing_at_anchor', 'at', a.seq);
      elsif live <> a.hash then problems := problems || jsonb_build_object('code', 'rewritten_history', 'at', a.seq, 'kind', a.kind);
      end if;
    end if;
    last_anchor_seq := greatest(coalesce(last_anchor_seq, 0), a.seq); last_anchor_at := greatest(coalesce(last_anchor_at, a.recorded_at), a.recorded_at);
  end loop;
  if anchors = 0 then warn := warn || jsonb_build_object('code', 'never_anchored');
  elsif head_seq - last_anchor_seq > 200 or last_anchor_at < clock_timestamp() - interval '7 days' then
    warn := warn || jsonb_build_object('code', 'anchor_stale', 'events_since', head_seq - last_anchor_seq, 'last_anchor_at', last_anchor_at);
  end if;
  return jsonb_build_object('ok', jsonb_array_length(problems) = 0, 'problems', problems, 'warnings', warn, 'events', n, 'head_seq', head_seq,
    'head_hash', case when head_hash is null then null else encode(head_hash, 'hex') end, 'anchors', anchors, 'newest_anchor_seq', last_anchor_seq,
    'events_since_newest_anchor', case when last_anchor_seq is null then n else head_seq - last_anchor_seq end);
end $$;

-- ---------------------------------------------------------------- receipts the owner holds outside the database
-- p_receipts: [{"seq": 120, "hash": "<64 hex>"}, ...]. Works without the anchors table, so an administrator who wiped it is still caught.

create function core.verify_audit_receipts(p_tenant uuid, p_receipts jsonb) returns jsonb
language plpgsql stable security definer set search_path = core, pg_temp
as $$
declare item jsonb; s bigint; h text; live bytea; head_seq bigint; results jsonb := '[]'; verdict text; newest bigint := 0; bad int := 0; status jsonb; seen jsonb := '{}'; prior text;
begin
  perform core.need_context(p_tenant);
  if p_receipts is null or jsonb_typeof(p_receipts) <> 'array' or jsonb_array_length(p_receipts) = 0 or jsonb_array_length(p_receipts) > 200 then
    raise exception 'bad_receipts: give between 1 and 200 receipts';
  end if;
  select coalesce(max(e.seq), 0) into head_seq from audit_events e where e.tenant_id = p_tenant;
  for item in select * from jsonb_array_elements(p_receipts) loop
    begin
      s := (item ->> 'seq')::bigint; h := lower(item ->> 'hash');
    exception when others then s := null; h := null;
    end;
    if s is null or s < 1 or h is null or h !~ '^[0-9a-f]{64}$' then
      verdict := 'malformed';
    else
      prior := seen ->> s::text;
      if prior is not null and prior <> h then verdict := 'conflicting_receipts';
      else
        seen := seen || jsonb_build_object(s::text, h);
        select e.hash into live from audit_events e where e.tenant_id = p_tenant and e.seq = s;
        if s > head_seq then verdict := 'missing_tail';
        elsif live is null then verdict := 'missing_event';
        elsif encode(live, 'hex') = h then verdict := 'match'; newest := greatest(newest, s);
        else verdict := 'rewritten';
        end if;
      end if;
    end if;
    if verdict <> 'match' then bad := bad + 1; end if;
    results := results || jsonb_build_object('seq', s, 'verdict', verdict);
  end loop;
  status := core.audit_chain_status(p_tenant);
  return jsonb_build_object('ok', bad = 0 and (status ->> 'ok')::boolean, 'receipts', results, 'newest_matching_seq', newest, 'head_seq', head_seq,
    'events_after_newest_receipt', head_seq - newest, 'chain', status);
end $$;

revoke all on function core.record_audit_anchor(uuid, uuid, text, text, text), core.audit_chain_status(uuid), core.verify_audit_receipts(uuid, jsonb), core.audit_receipt_line(uuid, bigint, text, timestamptz) from public;
grant execute on function core.record_audit_anchor(uuid, uuid, text, text, text), core.audit_chain_status(uuid), core.verify_audit_receipts(uuid, jsonb), core.audit_receipt_line(uuid, bigint, text, timestamptz) to oasward_app;

reset role;

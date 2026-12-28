-- Migration 081 (R-03): evidence integrity. NOT applied to production.
--
-- What it closes (each item has a test in db/tests/102_evidence_integrity.sql and 103/104):
--   1. The same file (same SHA-256) recorded again for the SAME subject is refused (unique index + intake trigger, so a direct INSERT is refused too).
--      The same file for ANOTHER subject, or after the first copy was rejected, is allowed but recorded as a reuse link and cannot be ACCEPTED until a
--      second person rules on it ("legitimate" with a reason, or "suspect"). A matching hash is not proof of fraud; it is a reason for a second look.
--   2. An event time in the future (more than 5 minutes ahead of the server clock) is refused. captured_at and created_at are always the server clock.
--   3. Evidence state moves only through advance_evidence, only forward, and ACCEPTED and REJECTED are final. Content was already immutable.
--   4. Duplicate records with different metadata (type, source, device, note, storage path) are the same file: refused as in 1.
--   5. The person who submitted evidence, or who accepted it, cannot use it to verify the thing it proves (delivery count, bank account, stock count...).
--      Enforced by triggers on the tables that hold the verification, so every database path is covered, not only the application functions.
--   6. Stage separation: nobody who submitted or checked a piece of evidence can accept it. Checking (validated + independently verified) may be one
--      person; accepting is always a second person.
--   7. One piece of evidence can be consumed once for one purpose (single-use ledger): a count photo cannot verify two deliveries, an invoice
--      document cannot back two invoices.
--   8. Evidence used for a quotation, invoice, delivery, bank account, stock count, certificate or disposal must be about exactly that subject.
--   9. Evidence submitted while an investigation case is open on its subject is marked, and only the owner can accept it.
--  10. Replace, delete, conceal: deletes and TRUNCATE are refused on every evidence table; direct state edits are refused; the only way to replace a
--      file is supersede_evidence (a new record, owner authority if the old one was accepted, reason, audit event). The old record stays, with its custody.
--
-- Honest limits: a database superuser can disable triggers or set the switches by hand; the reuse rule works inside one company only (evidence from
-- another company is never compared, on purpose); a stored file swapped in the vault is detected when it is opened (fingerprint), not by this migration.
-- Apply as ONE transaction:  psql -v ON_ERROR_STOP=1 --single-transaction -f 081_evidence_integrity.sql
-- Reverse with db/core/rollback/081_evidence_integrity.down.sql (the new tables are kept as *_archived_081).

set role oasward_core;
set search_path = core, pg_temp;

do $check$
declare dup int;
begin
  if to_regclass('core.evidence_objects') is null or to_regprocedure('core.advance_evidence(uuid,uuid,uuid,text,text,text)') is null
     or to_regprocedure('core.active_authority(uuid,uuid,uuid)') is null or to_regclass('core.cases') is null then
    raise exception 'migration_081_needs_earlier_steps: evidence, cases or active_authority is missing. Nothing was changed.';
  end if;
  select count(*) into dup from (select 1 from core.evidence_objects where state <> 'REJECTED' group by tenant_id, subject_type, subject_ref, sha256 having count(*) > 1) d;
  if dup > 0 then
    raise exception 'migration_081_existing_duplicates: % groups of the same file recorded twice for the same subject. Review them (core.evidence_hash_reuse needs 081; use a read-only query) before applying. Nothing was changed.', dup;
  end if;
  select count(*) into dup from (select 1 from core.evidence_objects where storage_ref like 'sealed:%' group by tenant_id, storage_ref having count(*) > 1) d;
  if dup > 0 then raise exception 'migration_081_existing_duplicates: % stored files recorded twice. Nothing was changed.', dup; end if;
end $check$;

-- ---------------------------------------------------------------- tables

create table core.evidence_reuse (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references core.organizations(id),
  evidence_id uuid not null references core.evidence_objects(id),   -- the later record
  prior_id uuid not null references core.evidence_objects(id),      -- the earlier record with the same file
  kind text not null check (kind in ('other_subject', 'after_rejection')),
  state text not null default 'OPEN' check (state in ('OPEN', 'LEGITIMATE', 'SUSPECT')),
  ruled_by uuid references core.identities(id),
  ruling_reason text,
  ruled_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  check (evidence_id <> prior_id),
  check ((state = 'OPEN' and ruled_by is null and ruled_at is null) or (state <> 'OPEN' and ruled_by is not null and ruled_at is not null and length(btrim(coalesce(ruling_reason, ''))) >= 20)),
  unique (evidence_id, prior_id)
);
create index evidence_reuse_open on core.evidence_reuse (tenant_id, state) where state <> 'LEGITIMATE';

create table core.evidence_uses (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references core.organizations(id),
  evidence_id uuid not null references core.evidence_objects(id),
  purpose text not null,
  used_for_type text not null,
  used_for_ref text not null,
  used_by uuid references core.identities(id),
  used_at timestamptz not null default clock_timestamp(),
  unique (tenant_id, evidence_id, purpose)
);

create table core.evidence_supersessions (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references core.organizations(id),
  old_id uuid not null references core.evidence_objects(id),
  new_id uuid not null references core.evidence_objects(id),
  old_state text not null,
  reason text not null check (length(btrim(reason)) >= 10),
  by_identity uuid not null references core.identities(id),
  at timestamptz not null default clock_timestamp(),
  unique (old_id),
  check (old_id <> new_id)
);

create table core.evidence_case_marks (
  evidence_id uuid primary key references core.evidence_objects(id),
  tenant_id uuid not null references core.organizations(id),
  case_id uuid not null,
  marked_at timestamptz not null default clock_timestamp(),
  foreign key (case_id, tenant_id) references core.cases (id, tenant_id)
);

do $rls$
declare t text;
begin
  foreach t in array array['evidence_reuse', 'evidence_uses', 'evidence_supersessions', 'evidence_case_marks'] loop
    execute format('alter table core.%I enable row level security', t);
    execute format('alter table core.%I force row level security', t);
    execute format('create policy tenant_isolation on core.%I using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant())', t);
    execute format('grant select on core.%I to oasward_app', t);
  end loop;
end $rls$;

create index evidence_sha256 on core.evidence_objects (tenant_id, sha256);
create unique index evidence_one_file_per_subject on core.evidence_objects (tenant_id, subject_type, subject_ref, sha256) where state <> 'REJECTED';
create unique index evidence_one_stored_file on core.evidence_objects (tenant_id, storage_ref) where storage_ref like 'sealed:%';

-- ---------------------------------------------------------------- append-only guards (rows) and no TRUNCATE on any evidence table

create function core.evidence_row_guard() returns trigger
language plpgsql set search_path = core, pg_temp
as $$
begin
  raise exception 'append_only: % on % is not allowed', tg_op, tg_table_name;
end $$;
create trigger evidence_uses_no_change before update or delete on core.evidence_uses for each row execute function core.evidence_row_guard();
create trigger evidence_supersessions_no_change before update or delete on core.evidence_supersessions for each row execute function core.evidence_row_guard();
create trigger evidence_case_marks_no_change before update or delete on core.evidence_case_marks for each row execute function core.evidence_row_guard();
create trigger evidence_reuse_no_delete before delete on core.evidence_reuse for each row execute function core.evidence_row_guard();

create function core.evidence_truncate_guard() returns trigger
language plpgsql set search_path = core, pg_temp
as $$
begin
  raise exception 'append_only: TRUNCATE on % is not allowed', tg_table_name;
end $$;
do $tr$
declare t text;
begin
  foreach t in array array['evidence_objects', 'evidence_custody', 'evidence_scans', 'evidence_reuse', 'evidence_uses', 'evidence_supersessions', 'evidence_case_marks'] loop
    execute format('create trigger %I before truncate on core.%I for each statement execute function core.evidence_truncate_guard()', t || '_no_truncate', t);
  end loop;
end $tr$;

-- A ruling is the only change a reuse link ever gets, and only through rule_evidence_reuse.
create function core.evidence_reuse_guard() returns trigger
language plpgsql set search_path = core, pg_temp
as $$
begin
  if old.state <> 'OPEN' then raise exception 'append_only: a ruling on evidence reuse is final'; end if;
  if (new.id, new.tenant_id, new.evidence_id, new.prior_id, new.kind, new.created_at) is distinct from (old.id, old.tenant_id, old.evidence_id, old.prior_id, old.kind, old.created_at)
     or coalesce(current_setting('core.evidence_ruling', true), '') <> 'on' then
    raise exception 'evidence_reuse_ruling_only: a reuse link changes only through rule_evidence_reuse';
  end if;
  return new;
end $$;
create trigger evidence_reuse_change before update on core.evidence_reuse for each row execute function core.evidence_reuse_guard();

-- Custody times are the server clock, never a value a caller supplies.
create function core.custody_clock() returns trigger
language plpgsql set search_path = core, pg_temp
as $$
begin
  new.at := clock_timestamp();
  return new;
end $$;
create trigger a0_custody_clock before insert on core.evidence_custody for each row execute function core.custody_clock();

-- ---------------------------------------------------------------- intake: reliable time, one file once per subject, reuse links, case marks

create function core.open_case_for_subject(p_tenant uuid, p_type text, p_ref text) returns uuid
language sql stable security definer set search_path = core, pg_temp
as $$
  select c.id from cases c
   where c.tenant_id = p_tenant and c.state = 'OPEN' and (
     (c.subject_type = p_type and c.subject_id::text = p_ref and p_type in ('worker', 'payment', 'stock_item', 'asset'))
     or (p_type = 'supplier_bank_account' and c.subject_type = 'supplier' and c.subject_id in (select a.supplier_id from supplier_bank_accounts a where a.tenant_id = p_tenant and a.id::text = p_ref))
     or (p_type = 'delivery' and c.subject_type = 'supplier' and c.subject_id in (select po.supplier_id from deliveries d join purchase_orders po on po.id = d.order_id where d.tenant_id = p_tenant and d.id::text = p_ref))
     or (p_type = 'invoice' and c.subject_type = 'supplier' and c.subject_id in (select i.supplier_id from invoices i where i.tenant_id = p_tenant and lower(btrim(i.invoice_no)) = lower(btrim(p_ref)))))
   order by c.opened_at limit 1
$$;
revoke all on function core.open_case_for_subject(uuid, text, text) from public;

create function core.evidence_intake() returns trigger
language plpgsql set search_path = core, pg_temp
as $$
declare existing uuid;
begin
  -- the same file arriving at the same moment for two subjects must be seen by both, so they queue here
  perform pg_advisory_xact_lock(hashtextextended(new.tenant_id::text || encode(new.sha256, 'hex'), 81));
  new.captured_at := clock_timestamp();
  new.created_at := clock_timestamp();
  if new.event_at is not null and new.event_at > new.captured_at + interval '5 minutes' then
    raise exception 'evidence_future_dated: the time recorded for this evidence is in the future (%)', new.event_at;
  end if;
  select id into existing from evidence_objects
   where tenant_id = new.tenant_id and subject_type = new.subject_type and subject_ref = new.subject_ref and sha256 = new.sha256 and state <> 'REJECTED' limit 1;
  if found then
    raise exception 'evidence_duplicate: this exact file is already recorded for this subject (record %). Use the existing record, or submit a different file.', existing;
  end if;
  return new;
end $$;
create trigger a1_evidence_intake before insert on core.evidence_objects for each row execute function core.evidence_intake();

create function core.evidence_after_intake() returns trigger
language plpgsql set search_path = core, pg_temp
as $$
declare prior record; case_id uuid;
begin
  for prior in
    select id, subject_type, subject_ref, state from evidence_objects
     where tenant_id = new.tenant_id and sha256 = new.sha256 and id <> new.id
       and ((subject_type, subject_ref) is distinct from (new.subject_type, new.subject_ref) or state = 'REJECTED')
  loop
    insert into evidence_reuse (tenant_id, evidence_id, prior_id, kind)
    values (new.tenant_id, new.id, prior.id, case when prior.subject_type = new.subject_type and prior.subject_ref = new.subject_ref then 'after_rejection' else 'other_subject' end)
    on conflict do nothing;
    perform core.log(new.tenant_id, new.submitted_by, 'evidence.reuse_flagged', 'evidence', new.id::text,
      jsonb_build_object('prior', prior.id, 'prior_subject', prior.subject_type || ':' || prior.subject_ref, 'subject', new.subject_type || ':' || new.subject_ref), null, array[new.id, prior.id]);
  end loop;
  case_id := core.open_case_for_subject(new.tenant_id, new.subject_type, new.subject_ref);
  if case_id is not null then
    insert into evidence_case_marks (evidence_id, tenant_id, case_id) values (new.id, new.tenant_id, case_id);
    perform core.log(new.tenant_id, new.submitted_by, 'evidence.submitted_during_case', 'evidence', new.id::text, jsonb_build_object('case', case_id), null, array[new.id]);
  end if;
  return null;
end $$;
create trigger z1_evidence_after_intake after insert on core.evidence_objects for each row execute function core.evidence_after_intake();

-- ---------------------------------------------------------------- state moves only through advance_evidence, forward only, ACCEPTED and REJECTED are final

create function core.evidence_state_guard() returns trigger
language plpgsql set search_path = core, pg_temp
as $$
begin
  if new.state is distinct from old.state then
    if coalesce(current_setting('core.evidence_step', true), '') <> 'on' then
      raise exception 'evidence_state_direct: the state of evidence moves only through advance_evidence';
    end if;
    if not ((old.state = 'SUBMITTED' and new.state in ('VALIDATED', 'REJECTED')) or (old.state = 'VALIDATED' and new.state in ('INDEPENDENTLY_VERIFIED', 'REJECTED'))
         or (old.state = 'INDEPENDENTLY_VERIFIED' and new.state in ('ACCEPTED', 'REJECTED'))) then
      raise exception 'evidence_bad_transition: % to % is not a step', old.state, new.state;
    end if;
  end if;
  return new;
end $$;
create trigger b1_evidence_state_guard before update on core.evidence_objects for each row execute function core.evidence_state_guard();

create or replace function core.advance_evidence(p_tenant uuid, p_evidence uuid, p_actor uuid, p_to text, p_note text, p_correlation text) returns text
language plpgsql security definer set search_path = core, pg_temp
as $$
declare e evidence_objects; need text; act text; open_reuse int; marked uuid;
begin
  perform core.need_context(p_tenant);
  select * into e from evidence_objects where id = p_evidence and tenant_id = p_tenant for update;
  if not found then raise exception 'evidence_not_found'; end if;
  if p_to = 'REJECTED' then
    if e.state = 'ACCEPTED' then raise exception 'accepted_evidence_is_not_rejected: record a new finding instead'; end if;
    need := 'evidence.verify'; act := 'rejected';
  elsif exists (select 1 from evidence_supersessions where old_id = p_evidence) then
    raise exception 'evidence_superseded: a newer record replaced this one, review the newer one';
  elsif e.state = 'SUBMITTED' and p_to = 'VALIDATED' then need := 'evidence.verify'; act := 'validated';
  elsif e.state = 'VALIDATED' and p_to = 'INDEPENDENTLY_VERIFIED' then need := 'evidence.verify'; act := 'verified';
  elsif e.state = 'INDEPENDENTLY_VERIFIED' and p_to = 'ACCEPTED' then need := 'evidence.accept'; act := 'accepted';
  else raise exception 'bad_transition: % to %', e.state, p_to;
  end if;
  if not core.has_permission(p_tenant, p_actor, need) then raise exception 'permission_denied: %', need; end if;
  if p_to in ('INDEPENDENTLY_VERIFIED', 'ACCEPTED') then
    if p_actor = e.submitted_by then raise exception 'independence_required: the person who submitted it cannot verify or accept it'; end if;
    if e.evidence_type = 'declaration' then raise exception 'declaration_is_not_independent: record an independent confirmation as its own evidence'; end if;
  end if;
  if p_to = 'ACCEPTED' then
    if exists (select 1 from evidence_custody where evidence_id = p_evidence and action in ('validated', 'verified') and actor = p_actor) then
      raise exception 'stage_separation: the person who checked this evidence cannot also accept it; a second person accepts';
    end if;
    select count(*) into open_reuse from evidence_reuse where evidence_id = p_evidence and state <> 'LEGITIMATE';
    if open_reuse > 0 then raise exception 'evidence_reuse_unresolved: this file was recorded before (see the reuse link); a second person must rule on it before it is accepted'; end if;
    select case_id into marked from evidence_case_marks m join cases c on c.id = m.case_id and c.tenant_id = m.tenant_id where m.evidence_id = p_evidence and c.state = 'OPEN';
    if marked is not null and core.active_authority(p_tenant, p_actor, null) is null then
      raise exception 'owner_acceptance_required: this evidence arrived while an investigation was open on its subject; only the owner accepts it';
    end if;
  end if;
  perform set_config('core.evidence_step', 'on', true);
  update evidence_objects set state = p_to where id = p_evidence;
  perform set_config('core.evidence_step', 'off', true);
  insert into evidence_custody (tenant_id, evidence_id, action, actor, detail) values (p_tenant, p_evidence, act, p_actor, coalesce(p_note, ''));
  perform core.log(p_tenant, p_actor, 'evidence.' || act, 'evidence', p_evidence::text, jsonb_build_object('from', e.state, 'to', p_to), p_correlation, array[p_evidence]);
  return p_to;
end $$;

-- ---------------------------------------------------------------- a second person rules on a reused file

create function core.rule_evidence_reuse(p_tenant uuid, p_actor uuid, p_reuse uuid, p_ruling text, p_reason text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare r evidence_reuse; n evidence_objects; p evidence_objects;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'evidence.accept') then raise exception 'permission_denied: evidence.accept'; end if;
  if p_ruling not in ('legitimate', 'suspect') then raise exception 'bad_ruling: legitimate or suspect'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 20 then raise exception 'reason_required: explain the ruling in at least 20 characters'; end if;
  select * into r from evidence_reuse where id = p_reuse and tenant_id = p_tenant for update;
  if not found then raise exception 'reuse_not_found'; end if;
  if r.state <> 'OPEN' then raise exception 'ruling_final: this reuse link was already ruled on'; end if;
  select * into n from evidence_objects where id = r.evidence_id;
  select * into p from evidence_objects where id = r.prior_id;
  if p_actor in (n.submitted_by, p.submitted_by) then raise exception 'separation_of_duties: whoever submitted either record cannot rule on the reuse'; end if;
  if exists (select 1 from evidence_custody where evidence_id = n.id and actor = p_actor and action in ('validated', 'verified')) then
    raise exception 'separation_of_duties: whoever checked the later record cannot rule on its reuse';
  end if;
  perform set_config('core.evidence_ruling', 'on', true);
  update evidence_reuse set state = case p_ruling when 'legitimate' then 'LEGITIMATE' else 'SUSPECT' end, ruled_by = p_actor, ruling_reason = btrim(p_reason), ruled_at = clock_timestamp() where id = p_reuse;
  perform set_config('core.evidence_ruling', 'off', true);
  perform core.log(p_tenant, p_actor, 'evidence.reuse_' || p_ruling, 'evidence', n.id::text,
    jsonb_build_object('prior', p.id, 'prior_subject', p.subject_type || ':' || p.subject_ref, 'subject', n.subject_type || ':' || n.subject_ref, 'reason', btrim(p_reason)), p_correlation, array[n.id, p.id]);
end $$;

-- Read-only: groups of records in one company that carry the same file. Used to review existing data and to list what still needs a ruling.
create function core.evidence_hash_reuse(p_tenant uuid) returns table (sha256_hex text, records int, subjects int, first_seen timestamptz, open_links int)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  return query
    select encode(e.sha256, 'hex'), count(*)::int, count(distinct (e.subject_type, e.subject_ref))::int, min(e.captured_at),
           (select count(*)::int from evidence_reuse r where r.tenant_id = p_tenant and r.state <> 'LEGITIMATE' and r.evidence_id in (select id from evidence_objects x where x.tenant_id = p_tenant and x.sha256 = e.sha256))
      from evidence_objects e where e.tenant_id = p_tenant group by e.sha256 having count(*) > 1 order by min(e.captured_at);
end $$;

-- ---------------------------------------------------------------- replacing evidence: a new record, a reason, the old one stays with its custody

create function core.supersede_evidence(p_tenant uuid, p_actor uuid, p_old uuid, p_new uuid, p_reason text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare o evidence_objects; n evidence_objects; used int;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'evidence.accept') then raise exception 'permission_denied: evidence.accept'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'reason_required: say why in at least 10 characters'; end if;
  -- lock both rows in a fixed order so two replacements cannot deadlock
  perform 1 from evidence_objects where id in (p_old, p_new) and tenant_id = p_tenant order by id for update;
  select * into o from evidence_objects where id = p_old and tenant_id = p_tenant;
  select * into n from evidence_objects where id = p_new and tenant_id = p_tenant;
  if o.id is null or n.id is null then raise exception 'evidence_not_found'; end if;
  if (o.subject_type, o.subject_ref) is distinct from (n.subject_type, n.subject_ref) then raise exception 'subject_mismatch: a replacement must be about the same subject'; end if;
  if o.sha256 = n.sha256 then raise exception 'same_file: a replacement must be a different file'; end if;
  if n.state = 'REJECTED' or exists (select 1 from evidence_supersessions where old_id = p_new) then raise exception 'replacement_not_usable: the newer record is rejected or itself replaced'; end if;
  if n.captured_at <= o.captured_at then raise exception 'replacement_not_newer: the replacement must be recorded after the original'; end if;
  if o.state = 'REJECTED' then raise exception 'nothing_to_replace: the original is already rejected'; end if;
  if exists (select 1 from evidence_supersessions where old_id = p_old) then raise exception 'already_superseded'; end if;
  if p_actor = n.submitted_by then raise exception 'separation_of_duties: whoever submitted the replacement cannot declare it the replacement'; end if;
  if o.state = 'ACCEPTED' and core.active_authority(p_tenant, p_actor, null) is null then
    raise exception 'owner_authority_required: replacing evidence that was already accepted is the owner''s decision';
  end if;
  insert into evidence_supersessions (tenant_id, old_id, new_id, old_state, reason, by_identity) values (p_tenant, p_old, p_new, o.state, btrim(p_reason), p_actor);
  insert into evidence_custody (tenant_id, evidence_id, action, actor, detail) values (p_tenant, p_old, 'rejected', p_actor, 'superseded by ' || p_new::text || ': ' || btrim(p_reason));
  select count(*) into used from evidence_uses where evidence_id = p_old;
  perform core.log(p_tenant, p_actor, 'evidence.superseded', 'evidence', p_old::text,
    jsonb_build_object('new', p_new, 'old_state', o.state, 'old_sha256', encode(o.sha256, 'hex'), 'new_sha256', encode(n.sha256, 'hex'), 'already_used', used, 'reason', btrim(p_reason)), p_correlation, array[p_old, p_new]);
end $$;

-- ---------------------------------------------------------------- consumers: what a record that relies on evidence must satisfy, in the database itself
-- TG_ARGV: 0 evidence column, 1 actor column, 2 purpose, 3 subject type, 4 subject column ('invoice_no' is compared case-insensitively), 5 'self' when the actor MUST be the submitter (gate photo), 'other' when the actor must neither have submitted nor accepted it (a verification), 'any' for a document its own uploader attaches (quotation, invoice, disposal)

create function core.evidence_consume_guard() returns trigger
language plpgsql set search_path = core, pg_temp
as $$
declare j jsonb := to_jsonb(new); ev uuid := nullif(j ->> tg_argv[0], '')::uuid; act uuid := nullif(j ->> tg_argv[1], '')::uuid; ref text := j ->> tg_argv[4]; e evidence_objects; accepter uuid;
begin
  if ev is null then return new; end if;
  if tg_op = 'UPDATE' and ev is not distinct from nullif(to_jsonb(old) ->> tg_argv[0], '')::uuid then return new; end if;
  select * into e from evidence_objects where id = ev and tenant_id = new.tenant_id;
  if not found then raise exception 'evidence_not_found: this record points at evidence that does not exist for this company'; end if;
  if e.state = 'REJECTED' then raise exception 'evidence_rejected: rejected evidence cannot back a record'; end if;
  if e.scan_state = 'infected' then raise exception 'evidence_infected: this file did not pass the malware scan'; end if;
  if exists (select 1 from evidence_supersessions where old_id = ev) then raise exception 'evidence_superseded: a newer record replaced this evidence'; end if;
  if e.subject_type <> tg_argv[3] or (case when tg_argv[4] = 'invoice_no' then lower(btrim(e.subject_ref)) <> lower(btrim(ref)) else e.subject_ref <> ref end) then
    raise exception 'evidence_wrong_subject: this evidence is about % %, not about % %', e.subject_type, e.subject_ref, tg_argv[3], ref;
  end if;
  if tg_argv[5] = 'other' and act is not null then
    if e.submitted_by = act then raise exception 'independence_required: the person who submitted the evidence cannot use it to verify'; end if;
    select actor into accepter from evidence_custody where evidence_id = ev and action = 'accepted' limit 1;
    if accepter = act then raise exception 'independence_required: the person who accepted the evidence cannot use it to verify'; end if;
  end if;
  begin
    insert into evidence_uses (tenant_id, evidence_id, purpose, used_for_type, used_for_ref, used_by) values (new.tenant_id, ev, tg_argv[2], tg_argv[3], ref, act);
  exception when unique_violation then
    raise exception 'evidence_already_used: this evidence already backs another % record; each record needs its own evidence', tg_argv[2];
  end;
  return new;
end $$;

create trigger evidence_use_quotation before insert on core.quotations for each row execute function core.evidence_consume_guard('evidence_id', 'recorded_by', 'quotation', 'requisition', 'requisition_id', 'any');
create trigger evidence_use_invoice before insert on core.invoices for each row execute function core.evidence_consume_guard('evidence_id', 'submitted_by', 'invoice', 'invoice', 'invoice_no', 'any');
create trigger evidence_use_gate_photo before update on core.deliveries for each row execute function core.evidence_consume_guard('gate_photo_evidence', 'gate_recorded_by', 'gate_photo', 'delivery', 'id', 'self');
create trigger evidence_use_delivery_count before update on core.deliveries for each row execute function core.evidence_consume_guard('verification_evidence', 'verified_by', 'delivery_count', 'delivery', 'id', 'other');
create trigger evidence_use_bank_account before update on core.supplier_bank_accounts for each row execute function core.evidence_consume_guard('verification_evidence', 'verified_by', 'bank_verification', 'supplier_bank_account', 'id', 'other');
create trigger evidence_use_stock_count before insert on core.stock_counts for each row execute function core.evidence_consume_guard('evidence_id', 'counted_by', 'stock_count', 'stock_item', 'item_id', 'other');
create trigger evidence_use_certificate before insert on core.material_certificates for each row execute function core.evidence_consume_guard('evidence_id', 'recorded_by', 'certificate', 'delivery', 'delivery_id', 'other');
create trigger evidence_use_disposal before insert on core.asset_disposals for each row execute function core.evidence_consume_guard('evidence_id', 'requested_by', 'asset_disposal', 'asset', 'asset_id', 'any');

-- ---------------------------------------------------------------- privileges

revoke all on function core.rule_evidence_reuse(uuid, uuid, uuid, text, text, text), core.supersede_evidence(uuid, uuid, uuid, uuid, text, text), core.evidence_hash_reuse(uuid),
  core.evidence_row_guard(), core.evidence_truncate_guard(), core.evidence_reuse_guard(), core.custody_clock(), core.evidence_intake(), core.evidence_after_intake(),
  core.evidence_state_guard(), core.evidence_consume_guard() from public;
grant execute on function core.rule_evidence_reuse(uuid, uuid, uuid, text, text, text), core.supersede_evidence(uuid, uuid, uuid, uuid, text, text), core.evidence_hash_reuse(uuid) to oasward_app;

reset role;

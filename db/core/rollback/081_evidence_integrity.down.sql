-- Rollback of 081. Restores the pre-081 advance_evidence, removes every trigger, function and index that 081 added, and removes the guards on the
-- consumer tables. The four new tables are PRESERVED (renamed *_archived_081, guard triggers removed, app access revoked) so no reuse ruling, use record,
-- supersession or case mark is lost. Re-applying 081 afterwards creates fresh empty tables; a second rollback while an archive exists is refused.
set role oasward_core;
set search_path = core, pg_temp;

do $arch$
begin
  if to_regclass('core.evidence_reuse_archived_081') is not null or to_regclass('core.evidence_uses_archived_081') is not null
     or to_regclass('core.evidence_supersessions_archived_081') is not null or to_regclass('core.evidence_case_marks_archived_081') is not null then
    if to_regclass('core.evidence_reuse') is not null then
      raise exception 'archive_exists: an earlier 081 archive is still present; export and drop the *_archived_081 tables first';
    end if;
  end if;
end $arch$;

drop trigger if exists evidence_use_quotation on core.quotations;
drop trigger if exists evidence_use_invoice on core.invoices;
drop trigger if exists evidence_use_gate_photo on core.deliveries;
drop trigger if exists evidence_use_delivery_count on core.deliveries;
drop trigger if exists evidence_use_bank_account on core.supplier_bank_accounts;
drop trigger if exists evidence_use_stock_count on core.stock_counts;
drop trigger if exists evidence_use_certificate on core.material_certificates;
drop trigger if exists evidence_use_disposal on core.asset_disposals;
drop trigger if exists a1_evidence_intake on core.evidence_objects;
drop trigger if exists z1_evidence_after_intake on core.evidence_objects;
drop trigger if exists b1_evidence_state_guard on core.evidence_objects;
drop trigger if exists a0_custody_clock on core.evidence_custody;
drop trigger if exists evidence_objects_no_truncate on core.evidence_objects;
drop trigger if exists evidence_custody_no_truncate on core.evidence_custody;
drop trigger if exists evidence_scans_no_truncate on core.evidence_scans;
drop index if exists core.evidence_one_file_per_subject;
drop index if exists core.evidence_one_stored_file;
drop index if exists core.evidence_sha256;
drop function if exists core.supersede_evidence(uuid, uuid, uuid, uuid, text, text);
drop function if exists core.rule_evidence_reuse(uuid, uuid, uuid, text, text, text);
drop function if exists core.evidence_hash_reuse(uuid);

do $keep$
declare t text;
begin
  foreach t in array array['evidence_reuse', 'evidence_uses', 'evidence_supersessions', 'evidence_case_marks'] loop
    if to_regclass('core.' || t) is not null then
      execute format('drop trigger if exists %I on core.%I', t || '_no_change', t);
      execute format('drop trigger if exists %I on core.%I', t || '_no_delete', t);
      execute format('drop trigger if exists %I on core.%I', t || '_no_truncate', t);
      execute format('drop trigger if exists evidence_reuse_change on core.%I', t);
      execute format('drop policy if exists tenant_isolation on core.%I', t);
      execute format('alter table core.%I rename to %I', t, t || '_archived_081');
      execute format('revoke all on core.%I from oasward_app', t || '_archived_081');
    end if;
  end loop;
  for t in select c.relname from pg_class c where c.relnamespace = 'core'::regnamespace and c.relkind = 'i'
            and c.relname in (select i.relname from pg_index x join pg_class i on i.oid = x.indexrelid join pg_class tb on tb.oid = x.indrelid
                               where tb.relnamespace = 'core'::regnamespace and tb.relname like 'evidence\_%\_archived\_081') and c.relname not like '%archived\_081%' loop
    execute format('alter index core.%I rename to %I', t, left(t, 50) || '_a081');
  end loop;
end $keep$;

drop function if exists core.evidence_consume_guard();
drop function if exists core.evidence_after_intake();
drop function if exists core.evidence_intake();
drop function if exists core.evidence_state_guard();
drop function if exists core.evidence_reuse_guard();
drop function if exists core.custody_clock();
drop function if exists core.evidence_truncate_guard();
drop function if exists core.evidence_row_guard();
drop function if exists core.open_case_for_subject(uuid, text, text);

create or replace function core.advance_evidence(p_tenant uuid, p_evidence uuid, p_actor uuid, p_to text, p_note text, p_correlation text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'core', 'pg_temp'
AS $function$
declare e evidence_objects; need text; act text;
begin
  perform core.need_context(p_tenant);
  select * into e from evidence_objects where id = p_evidence and tenant_id = p_tenant for update;
  if not found then raise exception 'evidence_not_found'; end if;
  if p_to = 'REJECTED' then
    if e.state = 'ACCEPTED' then raise exception 'accepted_evidence_is_not_rejected: record a new finding instead'; end if;
    need := 'evidence.verify'; act := 'rejected';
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
  update evidence_objects set state = p_to where id = p_evidence;
  insert into evidence_custody (tenant_id, evidence_id, action, actor, detail) values (p_tenant, p_evidence, act, p_actor, coalesce(p_note, ''));
  perform core.log(p_tenant, p_actor, 'evidence.' || act, 'evidence', p_evidence::text, jsonb_build_object('from', e.state, 'to', p_to), p_correlation, array[p_evidence]);
  return p_to;
end $function$
;

reset role;

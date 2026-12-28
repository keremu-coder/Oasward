-- Rollback of 082. The anchors are PRESERVED: the table is renamed core.audit_anchors_archived_082 (guards removed so an administrator can export or purge it),
-- and the app role loses access. A second rollback while an archive exists is refused.
set role oasward_core;
set search_path = core, pg_temp;
do $arch$
begin
  if to_regclass('core.audit_anchors') is not null and to_regclass('core.audit_anchors_archived_082') is not null then
    raise exception 'archive_exists: core.audit_anchors_archived_082 already exists; export and drop it first';
  end if;
end $arch$;
drop function if exists core.verify_audit_receipts(uuid, jsonb);
drop function if exists core.audit_chain_status(uuid);
drop function if exists core.record_audit_anchor(uuid, uuid, text, text, text);
drop function if exists core.audit_receipt_line(uuid, bigint, text, timestamptz);
do $keep$
begin
  if to_regclass('core.audit_anchors') is not null then
    drop trigger if exists audit_anchors_no_change on core.audit_anchors;
    drop trigger if exists audit_anchors_no_truncate on core.audit_anchors;
    drop policy if exists tenant_isolation on core.audit_anchors;
    alter table core.audit_anchors rename to audit_anchors_archived_082;
    alter index core.audit_anchors_pkey rename to audit_anchors_archived_082_pkey;
    alter index core.audit_anchors_tenant_id_seq_kind_key rename to audit_anchors_archived_082_key;
    alter index core.audit_anchors_latest rename to audit_anchors_archived_082_latest;
    revoke all on core.audit_anchors_archived_082 from oasward_app;
  end if;
end $keep$;
reset role;

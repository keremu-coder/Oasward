-- Rollback of 080. Removes the guards and the three functions. The correction and history rows are PRESERVED: both tables are renamed to
-- core.hire_log_corrections_archived_080 and core.hire_log_history_archived_080 (their guard triggers are removed so an administrator can export or purge them deliberately).
-- Re-applying 080 afterwards creates fresh empty tables; the archives stay until someone drops them.
set role oasward_core;
set search_path = core, pg_temp;
drop trigger if exists hire_log_guard on core.hire_logs;
drop trigger if exists hire_log_history on core.hire_logs;
drop function if exists core.request_hire_day_correction(uuid, uuid, bigint, numeric, text, text);
drop function if exists core.verify_hire_day_correction(uuid, uuid, uuid, text, text);
drop function if exists core.decide_hire_day_correction(uuid, uuid, uuid, text, text, text);
drop trigger if exists hire_history_guard on core.hire_log_history;
drop trigger if exists hire_correction_no_delete on core.hire_log_corrections;
do $arch$
begin
  if to_regclass('core.hire_log_corrections') is not null then
    if to_regclass('core.hire_log_corrections_archived_080') is not null then raise exception 'archive_exists: core.hire_log_corrections_archived_080 already exists; export and drop it first'; end if;
    alter table core.hire_log_corrections rename to hire_log_corrections_archived_080;
    alter index core.hire_log_corrections_pkey rename to hire_log_corrections_archived_080_pkey;
    alter index core.one_open_hire_correction rename to one_open_hire_correction_archived_080;
  end if;
  if to_regclass('core.hire_log_history') is not null then
    if to_regclass('core.hire_log_history_archived_080') is not null then raise exception 'archive_exists: core.hire_log_history_archived_080 already exists; export and drop it first'; end if;
    alter table core.hire_log_history rename to hire_log_history_archived_080;
    alter index core.hire_log_history_pkey rename to hire_log_history_archived_080_pkey;
  end if;
end $arch$;
revoke all on table core.hire_log_corrections_archived_080, core.hire_log_history_archived_080 from oasward_app;
drop function if exists core.hire_log_guard();
drop function if exists core.hire_log_record_history();
drop function if exists core.hire_history_guard();
reset role;

-- Rollback of 080. Removes the guards, the three functions and BOTH new tables (the correction and history rows are lost: export them first if any exist).
set role oasward_core;
set search_path = core, pg_temp;
drop trigger if exists hire_log_guard on core.hire_logs;
drop trigger if exists hire_log_history on core.hire_logs;
drop function if exists core.request_hire_day_correction(uuid, uuid, bigint, numeric, text, text);
drop function if exists core.verify_hire_day_correction(uuid, uuid, uuid, text, text);
drop function if exists core.decide_hire_day_correction(uuid, uuid, uuid, text, text, text);
drop table if exists core.hire_log_corrections;
drop table if exists core.hire_log_history;
drop function if exists core.hire_log_guard();
drop function if exists core.hire_log_record_history();
drop function if exists core.hire_history_guard();
reset role;

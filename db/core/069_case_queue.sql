-- Oasward core, step 69: one place for investigations to be assigned, dated and chased. (Phase 4, central investigations workflow.)
-- Cases already exist (020): notes cannot be edited, the opener cannot close, closing needs two notes by others. What was missing:
--  * where a case came from (a finding, a tip, a spot check, a hold, or by hand) and which record it points at;
--  * who is assigned and by when. Assigning is an owner or director decision; the assignee must be someone allowed to investigate;
--  * a queue that shows open cases, who has them, which are overdue and which have nobody after three days;
--  * the findings added in 066 can be opened as cases (subjects trip, hire_agreement, driver, tip, spot_check, hold).
-- Nothing here decides guilt. A case outcome is still a person's written decision. No money moves. NOT approved for production.

set role oasward_core;
set search_path = core, pg_temp;

alter table cases drop constraint cases_subject_type_check;
alter table cases add constraint cases_subject_type_check check (subject_type in ('worker', 'supplier', 'payment', 'stock_item', 'asset', 'project', 'trip', 'hire_agreement', 'driver', 'tip', 'spot_check', 'hold'));
alter table cases add column source text not null default 'finding' check (source in ('finding', 'tip', 'spot_check', 'hold', 'manual'));
alter table cases add column source_ref text;
alter table cases add column assigned_to uuid references identities(id);
alter table cases add column assigned_by uuid references identities(id);
alter table cases add column due_on date;
alter table cases add column priority text not null default 'normal' check (priority in ('normal', 'high'));

-- open a case and say where it came from
create function core.open_case_from(p_tenant uuid, p_actor uuid, p_source text, p_source_ref text, p_priority text, p_rule text, p_subject_type text, p_subject uuid, p_title text, p_note text, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare c uuid;
begin
  if p_source not in ('finding', 'tip', 'spot_check', 'hold', 'manual') then raise exception 'bad_source'; end if;
  if p_priority not in ('normal', 'high') then raise exception 'bad_priority'; end if;
  c := core.open_case(p_tenant, p_actor, p_rule, p_subject_type, p_subject, p_title, p_note, p_correlation);
  update cases set source = p_source, source_ref = left(btrim(coalesce(p_source_ref, '')), 120), priority = p_priority where id = c and tenant_id = p_tenant;
  return c;
end $$;

create function core.assign_case(p_tenant uuid, p_actor uuid, p_case uuid, p_assignee uuid, p_due_on date, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare c cases;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'case.close') then raise exception 'permission_denied: case.close'; end if;
  select * into c from cases where id = p_case and tenant_id = p_tenant for update;
  if not found then raise exception 'case_not_found'; end if;
  if c.state <> 'OPEN' then raise exception 'case_closed: a closed case cannot be assigned'; end if;
  if not core.has_permission(p_tenant, p_assignee, 'case.open') then raise exception 'assignee_not_allowed: this person is not allowed to investigate'; end if;
  if p_due_on is null or p_due_on <= current_date or p_due_on > current_date + 90 then raise exception 'due_date_invalid: choose a date within the next 90 days'; end if;
  update cases set assigned_to = p_assignee, assigned_by = p_actor, due_on = p_due_on where id = p_case;
  perform core.log(p_tenant, p_actor, 'case.assigned', 'case', p_case::text, jsonb_build_object('assignee', p_assignee, 'due_on', p_due_on), p_correlation);
end $$;

create function core.case_queue(p_tenant uuid, p_actor uuid) returns table (case_id uuid, title text, rule text, source text, priority text, assigned_to uuid, due_on date, age_days int, overdue boolean, unassigned_too_long boolean, notes int)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'case.open') then raise exception 'permission_denied: case.open'; end if;
  return query
    select c.id, c.title, c.rule, c.source, c.priority, c.assigned_to, c.due_on, extract(day from now() - c.opened_at)::int,
           coalesce(c.due_on < current_date, false), (c.assigned_to is null and c.opened_at < now() - interval '3 days'),
           (select count(*)::int from case_notes n where n.case_id = c.id and n.tenant_id = c.tenant_id)
      from cases c where c.tenant_id = p_tenant and c.state = 'OPEN'
     order by coalesce(c.due_on < current_date, false) desc, (c.assigned_to is null) desc, c.priority desc, c.opened_at;
end $$;

reset role;
revoke all on function core.open_case_from(uuid, uuid, text, text, text, text, text, uuid, text, text, text), core.assign_case(uuid, uuid, uuid, uuid, date, text), core.case_queue(uuid, uuid) from public;
grant execute on function core.open_case_from(uuid, uuid, text, text, text, text, text, uuid, text, text, text), core.assign_case(uuid, uuid, uuid, uuid, date, text), core.case_queue(uuid, uuid) to oasward_app;

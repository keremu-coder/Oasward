-- Oasward core, step 22: say which project stock is for.
--  * the person who requests stock may name an ACTIVE project while the request is still waiting, so the approver sees it before deciding;
--  * it can be set once and never changed afterwards;
--  * no money value yet: stock has no cost, so nothing is charged to the project's budget. This records where materials went.

set role oasward_core;
set search_path = core, pg_temp;

alter table stock_issues add column project_id uuid;
alter table stock_issues add constraint stock_issues_project_fk foreign key (project_id, tenant_id) references projects (id, tenant_id);
create index stock_issues_by_project on stock_issues (project_id) where project_id is not null;

create function core.tag_issue_project(p_tenant uuid, p_actor uuid, p_issue uuid, p_project uuid, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare s stock_issues; p projects;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'stock.request') then raise exception 'permission_denied: stock.request'; end if;
  select * into s from stock_issues where id = p_issue and tenant_id = p_tenant for update;
  if not found then raise exception 'issue_not_found'; end if;
  if s.requested_by <> p_actor then raise exception 'not_your_request: only the person who asked for the stock can name its project'; end if;
  if s.state <> 'REQUESTED' then raise exception 'issue_out_of_order: the project can only be named while the request is waiting'; end if;
  if s.project_id is not null then raise exception 'already_tagged: this request already names a project'; end if;
  select * into p from projects where id = p_project and tenant_id = p_tenant;
  if not found then raise exception 'project_not_found'; end if;
  if p.state <> 'ACTIVE' then raise exception 'project_not_active: this project is %', p.state; end if;
  update stock_issues set project_id = p_project where id = p_issue;
  perform core.log(p_tenant, p_actor, 'stock.issue_project_named', 'stock_issue', p_issue::text, jsonb_build_object('project', p_project), p_correlation);
end $$;

reset role;
revoke all on function core.tag_issue_project(uuid, uuid, uuid, uuid, text) from public;
grant execute on function core.tag_issue_project(uuid, uuid, uuid, uuid, text) to oasward_app;

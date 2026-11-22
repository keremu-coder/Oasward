-- Oasward core, step 27: phases inside a project, and the project manager's own view. (Pitch track P4 and P5.)
-- A project is split into phases (engineering, procurement, fabrication, installation...) whose budgets together never exceed the project budget.
--  * a phase is proposed by the project manager or a person who may propose projects, and approved by an owner or director who is neither the proposer
--    nor the project manager;
--  * a cost already charged to a project can be tagged to one approved phase of that project, once, by the project manager or a person who may charge
--    costs, never by the person who charged it, and never beyond the phase budget;
--  * `my_projects` lists the projects a person manages. It is a convenience view, not a wall: seats that may watch projects still see them all.

set role oasward_core;
set search_path = core, pg_temp;

create table project_phases (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  project_id uuid not null,
  code text not null check (length(btrim(code)) >= 2),
  name text not null check (length(btrim(name)) >= 3),
  budget_minor bigint not null check (budget_minor > 0),
  state text not null default 'PROPOSED' check (state in ('PROPOSED', 'APPROVED', 'REJECTED')),
  proposed_by uuid not null references identities(id),
  decided_by uuid references identities(id),
  decision_reason text,
  created_at timestamptz not null default now(),
  unique (id, tenant_id),
  foreign key (project_id, tenant_id) references projects (id, tenant_id)
);
create unique index project_phase_code on project_phases (project_id, lower(btrim(code)));

create table cost_phase_tags (
  cost_id bigint primary key references project_costs(id),
  tenant_id uuid not null references organizations(id),
  phase_id uuid not null,
  tagged_by uuid not null references identities(id),
  tagged_at timestamptz not null default now(),
  foreign key (phase_id, tenant_id) references project_phases (id, tenant_id)
);
create trigger cost_phase_tags_no_change before update or delete on cost_phase_tags for each row execute function core.refuse_change();
alter table project_phases enable row level security; alter table project_phases force row level security;
alter table cost_phase_tags enable row level security; alter table cost_phase_tags force row level security;
create policy tenant_isolation on project_phases using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
create policy tenant_isolation on cost_phase_tags using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
grant select on project_phases, cost_phase_tags to oasward_app;

create function core.propose_phase(p_tenant uuid, p_actor uuid, p_project uuid, p_code text, p_name text, p_budget bigint, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare p projects; f uuid; others bigint;
begin
  perform core.need_context(p_tenant);
  select * into p from projects where id = p_project and tenant_id = p_tenant for update;
  if not found then raise exception 'project_not_found'; end if;
  if not (core.has_permission(p_tenant, p_actor, 'project.propose') or p.manager = p_actor) then raise exception 'permission_denied: project.propose'; end if;
  if p.state <> 'ACTIVE' then raise exception 'project_not_active: this project is %', p.state; end if;
  if p_budget is null or p_budget < 1 then raise exception 'amount_invalid'; end if;
  select coalesce(sum(budget_minor), 0) into others from project_phases where tenant_id = p_tenant and project_id = p_project and state <> 'REJECTED';
  if others + p_budget > p.budget_minor then raise exception 'phases_exceed_budget: only % of the project budget is not yet given to a phase', p.budget_minor - others; end if;
  begin
    insert into project_phases (tenant_id, project_id, code, name, budget_minor, proposed_by) values (p_tenant, p_project, btrim(p_code), btrim(p_name), p_budget, p_actor) returning id into f;
  exception when unique_violation then
    raise exception 'code_used: that phase code is already used in this project';
  end;
  perform core.log(p_tenant, p_actor, 'project.phase_proposed', 'project', p_project::text, jsonb_build_object('phase', f, 'code', btrim(p_code), 'budget', p_budget), p_correlation);
  return f;
end $$;

create function core.decide_phase(p_tenant uuid, p_actor uuid, p_phase uuid, p_decision text, p_reason text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare f project_phases; p projects;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'project.decide') then raise exception 'permission_denied: project.decide'; end if;
  if p_decision not in ('approve', 'reject') then raise exception 'bad_decision'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'reason_required: write why, at least 10 characters'; end if;
  select * into f from project_phases where id = p_phase and tenant_id = p_tenant for update;
  if not found then raise exception 'phase_not_found'; end if;
  if f.state <> 'PROPOSED' then raise exception 'phase_out_of_order: this phase is %', f.state; end if;
  select * into p from projects where id = f.project_id and tenant_id = p_tenant;
  if p_actor in (f.proposed_by, p.manager) then raise exception 'separation_of_duties: the proposer and the project manager cannot approve a phase'; end if;
  update project_phases set state = case p_decision when 'approve' then 'APPROVED' else 'REJECTED' end, decided_by = p_actor, decision_reason = btrim(p_reason) where id = p_phase;
  perform core.log(p_tenant, p_actor, 'project.phase_' || p_decision || 'd', 'project', f.project_id::text, jsonb_build_object('phase', p_phase, 'budget', f.budget_minor), p_correlation);
end $$;

create function core.tag_cost_phase(p_tenant uuid, p_actor uuid, p_cost bigint, p_phase uuid, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare k project_costs; f project_phases; p projects; used bigint;
begin
  perform core.need_context(p_tenant);
  select * into k from project_costs where id = p_cost and tenant_id = p_tenant;
  if not found then raise exception 'cost_not_found'; end if;
  select * into p from projects where id = k.project_id and tenant_id = p_tenant;
  if not (core.has_permission(p_tenant, p_actor, 'project.charge') or p.manager = p_actor) then raise exception 'permission_denied: project.charge'; end if;
  if p_actor = k.posted_by then raise exception 'separation_of_duties: the person who charged a cost cannot choose its phase'; end if;
  select * into f from project_phases where id = p_phase and tenant_id = p_tenant for update;
  if not found then raise exception 'phase_not_found'; end if;
  if f.project_id <> k.project_id then raise exception 'wrong_project: that phase belongs to a different project'; end if;
  if f.state <> 'APPROVED' then raise exception 'phase_not_approved: this phase is %', f.state; end if;
  if exists (select 1 from cost_phase_tags where cost_id = p_cost) then raise exception 'already_tagged: this cost already has a phase'; end if;
  select coalesce(sum(c.amount_minor), 0) into used from cost_phase_tags t join project_costs c on c.id = t.cost_id where t.phase_id = p_phase and t.tenant_id = p_tenant;
  if used + k.amount_minor > f.budget_minor then raise exception 'phase_over_budget: this would take the phase % above its budget', used + k.amount_minor - f.budget_minor; end if;
  insert into cost_phase_tags (cost_id, tenant_id, phase_id, tagged_by) values (p_cost, p_tenant, p_phase, p_actor);
  perform core.log(p_tenant, p_actor, 'project.cost_phased', 'project', k.project_id::text, jsonb_build_object('cost', p_cost, 'phase', p_phase, 'amount', k.amount_minor), p_correlation);
end $$;

create function core.my_projects(p_tenant uuid, p_actor uuid) returns table (id uuid, code text, name text, state text, budget_minor bigint, spent_minor bigint)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if core.role_of(p_tenant, p_actor) is null then raise exception 'permission_denied: not an active member'; end if;
  return query select p.id, p.code, p.name, p.state, p.budget_minor, core.project_spent(p_tenant, p.id) from projects p where p.tenant_id = p_tenant and p.manager = p_actor order by lower(p.code);
end $$;

reset role;
revoke all on function core.propose_phase(uuid, uuid, uuid, text, text, bigint, text), core.decide_phase(uuid, uuid, uuid, text, text, text), core.tag_cost_phase(uuid, uuid, bigint, uuid, text), core.my_projects(uuid, uuid) from public;
grant execute on function core.propose_phase(uuid, uuid, uuid, text, text, bigint, text), core.decide_phase(uuid, uuid, uuid, text, text, text), core.tag_cost_phase(uuid, uuid, bigint, uuid, text), core.my_projects(uuid, uuid) to oasward_app;

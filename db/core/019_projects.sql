-- Oasward core, step 19 (Phase 4, slice B): projects whose money cannot be quietly moved around.
--  * a project and its budget are proposed by one person and approved by an owner or director who is neither the proposer nor the project manager;
--  * a budget change needs the same independent approval and can never go below what is already spent;
--  * costs enter a project only from real records: a payment that the bank confirmed, or a share of an approved payroll run;
--    a payment can be charged to one project once; a payroll run cannot be allocated for more than its total;
--  * the person who charges a cost is not the one who requested the payment, or prepared the payroll;
--  * nothing can be charged beyond the budget (raise the budget first, with approval);
--  * a read-only watch lists projects close to their budget, projects with no cost for 90 days, and confirmed payments that no project claims.

set role oasward_core;
set search_path = core, pg_temp;

insert into role_permissions (role, permission) values
  ('owner', 'project.propose'), ('finance', 'project.propose'), ('procurement', 'project.propose'),
  ('owner', 'project.decide'), ('director', 'project.decide'),
  ('owner', 'project.charge'), ('finance', 'project.charge'),
  ('owner', 'project.watch'), ('director', 'project.watch'), ('finance', 'project.watch'), ('auditor', 'project.watch');

create table projects (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  code text not null check (length(btrim(code)) >= 2),
  name text not null check (length(btrim(name)) >= 3),
  budget_minor bigint not null check (budget_minor > 0),
  manager uuid not null references identities(id),
  state text not null default 'PROPOSED' check (state in ('PROPOSED', 'ACTIVE', 'REJECTED', 'CLOSED')),
  proposed_by uuid not null references identities(id),
  decided_by uuid references identities(id),
  decision_reason text,
  created_at timestamptz not null default now(),
  unique (id, tenant_id)
);
create unique index projects_code on projects (tenant_id, lower(btrim(code)));

create table project_budget_changes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  project_id uuid not null,
  new_budget_minor bigint not null check (new_budget_minor > 0),
  reason text not null,
  requested_by uuid not null references identities(id),
  state text not null default 'REQUESTED' check (state in ('REQUESTED', 'APPROVED', 'REJECTED')),
  decided_by uuid references identities(id),
  decision_reason text,
  created_at timestamptz not null default now(),
  foreign key (project_id, tenant_id) references projects (id, tenant_id)
);
create unique index one_open_budget_change on project_budget_changes (project_id) where state = 'REQUESTED';

create table project_costs (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references organizations(id),
  project_id uuid not null,
  source text not null check (source in ('payment', 'payroll')),
  source_id uuid not null,
  amount_minor bigint not null check (amount_minor > 0),
  posted_by uuid not null references identities(id),
  posted_at timestamptz not null default now(),
  foreign key (project_id, tenant_id) references projects (id, tenant_id)
);
create unique index one_project_per_payment on project_costs (tenant_id, source_id) where source = 'payment';
create trigger project_costs_no_change before update or delete on project_costs for each row execute function core.refuse_change();

alter table projects enable row level security; alter table projects force row level security;
create policy tenant_isolation on projects using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
alter table project_budget_changes enable row level security; alter table project_budget_changes force row level security;
create policy tenant_isolation on project_budget_changes using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
alter table project_costs enable row level security; alter table project_costs force row level security;
create policy tenant_isolation on project_costs using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());

create function core.project_spent(p_tenant uuid, p_project uuid) returns bigint
language sql stable security definer set search_path = core, pg_temp
as $$ select coalesce(sum(amount_minor), 0)::bigint from project_costs where tenant_id = p_tenant and project_id = p_project $$;

create function core.propose_project(p_tenant uuid, p_actor uuid, p_code text, p_name text, p_budget bigint, p_manager uuid, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare p uuid;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'project.propose') then raise exception 'permission_denied: project.propose'; end if;
  if p_budget is null or p_budget < 1 then raise exception 'amount_invalid'; end if;
  if core.role_of(p_tenant, p_manager) is null then raise exception 'manager_invalid: the manager must be an active person in this company'; end if;
  begin
    insert into projects (tenant_id, code, name, budget_minor, manager, proposed_by) values (p_tenant, btrim(p_code), btrim(p_name), p_budget, p_manager, p_actor) returning id into p;
  exception when unique_violation then
    raise exception 'code_used: that project code is already used';
  end;
  perform core.log(p_tenant, p_actor, 'project.proposed', 'project', p::text, jsonb_build_object('code', btrim(p_code), 'budget', p_budget, 'manager', p_manager), p_correlation);
  return p;
end $$;

create function core.decide_project(p_tenant uuid, p_actor uuid, p_project uuid, p_decision text, p_reason text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare p projects;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'project.decide') then raise exception 'permission_denied: project.decide'; end if;
  if p_decision not in ('approve', 'reject') then raise exception 'bad_decision'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'reason_required: write why, at least 10 characters'; end if;
  select * into p from projects where id = p_project and tenant_id = p_tenant for update;
  if not found then raise exception 'project_not_found'; end if;
  if p.state <> 'PROPOSED' then raise exception 'project_out_of_order: this project is %', p.state; end if;
  if p_actor in (p.proposed_by, p.manager) then raise exception 'separation_of_duties: the proposer and the project manager cannot approve the budget'; end if;
  update projects set state = case p_decision when 'approve' then 'ACTIVE' else 'REJECTED' end, decided_by = p_actor, decision_reason = btrim(p_reason) where id = p_project;
  perform core.log(p_tenant, p_actor, 'project.' || p_decision || 'd', 'project', p_project::text, jsonb_build_object('budget', p.budget_minor), p_correlation);
end $$;

create function core.request_budget_change(p_tenant uuid, p_actor uuid, p_project uuid, p_new_budget bigint, p_reason text, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare p projects; c uuid;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'project.propose') then raise exception 'permission_denied: project.propose'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'reason_required: write why, at least 10 characters'; end if;
  select * into p from projects where id = p_project and tenant_id = p_tenant for update;
  if not found then raise exception 'project_not_found'; end if;
  if p.state <> 'ACTIVE' then raise exception 'project_not_active: this project is %', p.state; end if;
  if p_new_budget is null or p_new_budget < 1 or p_new_budget = p.budget_minor then raise exception 'amount_invalid'; end if;
  if p_new_budget < core.project_spent(p_tenant, p_project) then raise exception 'below_spent: the budget cannot be lower than what is already spent'; end if;
  begin
    insert into project_budget_changes (tenant_id, project_id, new_budget_minor, reason, requested_by) values (p_tenant, p_project, p_new_budget, btrim(p_reason), p_actor) returning id into c;
  exception when unique_violation then
    raise exception 'change_open: a budget change for this project is already waiting';
  end;
  perform core.log(p_tenant, p_actor, 'project.budget_change_requested', 'project', p_project::text, jsonb_build_object('from', p.budget_minor, 'to', p_new_budget), p_correlation);
  return c;
end $$;

create function core.decide_budget_change(p_tenant uuid, p_actor uuid, p_change uuid, p_decision text, p_reason text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare c project_budget_changes; p projects;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'project.decide') then raise exception 'permission_denied: project.decide'; end if;
  if p_decision not in ('approve', 'reject') then raise exception 'bad_decision'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'reason_required: write why, at least 10 characters'; end if;
  select * into c from project_budget_changes where id = p_change and tenant_id = p_tenant for update;
  if not found then raise exception 'change_not_found'; end if;
  if c.state <> 'REQUESTED' then raise exception 'change_out_of_order: this change is %', c.state; end if;
  select * into p from projects where id = c.project_id and tenant_id = p_tenant for update;
  if p_actor in (c.requested_by, p.manager) then raise exception 'separation_of_duties: the requester and the project manager cannot decide a budget change'; end if;
  if p_decision = 'approve' and p.state <> 'ACTIVE' then raise exception 'project_not_active: this project is %', p.state; end if;
  if p_decision = 'approve' and c.new_budget_minor < core.project_spent(p_tenant, c.project_id) then raise exception 'below_spent: the budget cannot be lower than what is already spent'; end if;
  update project_budget_changes set state = case p_decision when 'approve' then 'APPROVED' else 'REJECTED' end, decided_by = p_actor, decision_reason = btrim(p_reason) where id = p_change;
  if p_decision = 'approve' then update projects set budget_minor = c.new_budget_minor where id = c.project_id; end if;
  perform core.log(p_tenant, p_actor, 'project.budget_change_' || p_decision || 'd', 'project', c.project_id::text, jsonb_build_object('to', c.new_budget_minor), p_correlation);
end $$;

create function core.charge_payment(p_tenant uuid, p_actor uuid, p_project uuid, p_payment uuid, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare p projects; pay payments; spent bigint;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'project.charge') then raise exception 'permission_denied: project.charge'; end if;
  select * into p from projects where id = p_project and tenant_id = p_tenant for update;
  if not found then raise exception 'project_not_found'; end if;
  if p.state <> 'ACTIVE' then raise exception 'project_not_active: this project is %', p.state; end if;
  select * into pay from payments where id = p_payment and tenant_id = p_tenant;
  if not found then raise exception 'payment_not_found'; end if;
  if pay.state not in ('CONFIRMED', 'RECONCILED') then raise exception 'payment_not_confirmed: only a payment the bank has confirmed can be charged'; end if;
  if pay.currency <> 'NGN' then raise exception 'currency_not_supported: only naira payments can be charged to a project'; end if;
  if p_actor = pay.requested_by then raise exception 'separation_of_duties: the person who requested the payment cannot choose its project'; end if;
  if exists (select 1 from project_costs where tenant_id = p_tenant and source = 'payment' and source_id = p_payment) then raise exception 'already_charged: this payment is already charged to a project'; end if;
  spent := core.project_spent(p_tenant, p_project);
  if spent + pay.amount_minor > p.budget_minor then raise exception 'over_budget: this would take the project % above its budget', spent + pay.amount_minor - p.budget_minor; end if;
  begin
    insert into project_costs (tenant_id, project_id, source, source_id, amount_minor, posted_by) values (p_tenant, p_project, 'payment', p_payment, pay.amount_minor, p_actor);
  exception when unique_violation then
    raise exception 'already_charged: this payment is already charged to a project';
  end;
  perform core.log(p_tenant, p_actor, 'project.payment_charged', 'project', p_project::text, jsonb_build_object('payment', p_payment, 'amount', pay.amount_minor), p_correlation);
end $$;

create function core.charge_payroll(p_tenant uuid, p_actor uuid, p_project uuid, p_run uuid, p_amount bigint, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare p projects; r payroll_runs; spent bigint; allocated bigint;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'project.charge') then raise exception 'permission_denied: project.charge'; end if;
  if p_amount is null or p_amount < 1 then raise exception 'amount_invalid'; end if;
  select * into p from projects where id = p_project and tenant_id = p_tenant for update;
  if not found then raise exception 'project_not_found'; end if;
  if p.state <> 'ACTIVE' then raise exception 'project_not_active: this project is %', p.state; end if;
  select * into r from payroll_runs where id = p_run and tenant_id = p_tenant for update;
  if not found then raise exception 'run_not_found'; end if;
  if r.state <> 'APPROVED' then raise exception 'run_not_approved: only an approved payroll run can be charged'; end if;
  if p_actor = r.prepared_by then raise exception 'separation_of_duties: the person who prepared the payroll cannot choose where it is charged'; end if;
  select coalesce(sum(amount_minor), 0) into allocated from project_costs where tenant_id = p_tenant and source = 'payroll' and source_id = p_run;
  if allocated + p_amount > r.total_minor then raise exception 'run_overallocated: only % of this payroll run is left to charge', r.total_minor - allocated; end if;
  spent := core.project_spent(p_tenant, p_project);
  if spent + p_amount > p.budget_minor then raise exception 'over_budget: this would take the project % above its budget', spent + p_amount - p.budget_minor; end if;
  insert into project_costs (tenant_id, project_id, source, source_id, amount_minor, posted_by) values (p_tenant, p_project, 'payroll', p_run, p_amount, p_actor);
  perform core.log(p_tenant, p_actor, 'project.payroll_charged', 'project', p_project::text, jsonb_build_object('run', p_run, 'amount', p_amount), p_correlation);
end $$;

create function core.close_project(p_tenant uuid, p_actor uuid, p_project uuid, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare p projects;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'project.decide') then raise exception 'permission_denied: project.decide'; end if;
  select * into p from projects where id = p_project and tenant_id = p_tenant for update;
  if not found then raise exception 'project_not_found'; end if;
  if p.state <> 'ACTIVE' then raise exception 'project_not_active: this project is %', p.state; end if;
  update projects set state = 'CLOSED' where id = p_project;
  update project_budget_changes set state = 'REJECTED', decided_by = p_actor, decision_reason = 'project closed' where project_id = p_project and state = 'REQUESTED';
  perform core.log(p_tenant, p_actor, 'project.closed', 'project', p_project::text, jsonb_build_object('spent', core.project_spent(p_tenant, p_project)), p_correlation);
end $$;

create function core.project_flags(p_tenant uuid, p_actor uuid) returns table (kind text, project_id uuid, ref uuid, detail text)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'project.watch') then raise exception 'permission_denied: project.watch'; end if;
  return query
    select 'near_budget'::text, p.id, null::uuid, 'spent ' || round(100.0 * core.project_spent(p_tenant, p.id) / p.budget_minor) || ' percent of the budget'
      from projects p where p.tenant_id = p_tenant and p.state = 'ACTIVE' and core.project_spent(p_tenant, p.id) * 10 >= p.budget_minor * 9
    union all
    select 'idle'::text, p.id, null::uuid, 'no cost charged for more than 90 days'
      from projects p where p.tenant_id = p_tenant and p.state = 'ACTIVE' and p.created_at < now() - interval '90 days'
       and not exists (select 1 from project_costs c where c.project_id = p.id and c.posted_at > now() - interval '90 days')
    union all
    select 'unclaimed'::text, null::uuid, y.id, 'confirmed more than 30 days ago and charged to no project'
      from payments y where y.tenant_id = p_tenant and y.state in ('CONFIRMED', 'RECONCILED') and y.currency = 'NGN' and y.created_at < now() - interval '30 days'
       and not exists (select 1 from project_costs c where c.tenant_id = p_tenant and c.source = 'payment' and c.source_id = y.id);
end $$;

reset role;
revoke all on function core.project_spent(uuid, uuid), core.propose_project(uuid, uuid, text, text, bigint, uuid, text), core.decide_project(uuid, uuid, uuid, text, text, text),
  core.request_budget_change(uuid, uuid, uuid, bigint, text, text), core.decide_budget_change(uuid, uuid, uuid, text, text, text),
  core.charge_payment(uuid, uuid, uuid, uuid, text), core.charge_payroll(uuid, uuid, uuid, uuid, bigint, text),
  core.close_project(uuid, uuid, uuid, text), core.project_flags(uuid, uuid) from public;
grant execute on function core.project_spent(uuid, uuid), core.propose_project(uuid, uuid, text, text, bigint, uuid, text), core.decide_project(uuid, uuid, uuid, text, text, text),
  core.request_budget_change(uuid, uuid, uuid, bigint, text, text), core.decide_budget_change(uuid, uuid, uuid, text, text, text),
  core.charge_payment(uuid, uuid, uuid, uuid, text), core.charge_payroll(uuid, uuid, uuid, uuid, bigint, text),
  core.close_project(uuid, uuid, uuid, text), core.project_flags(uuid, uuid) to oasward_app;
grant select on core.projects, core.project_budget_changes, core.project_costs to oasward_app;

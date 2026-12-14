-- Oasward core, step 68: sites and departments inside a company, and where a project sits. (Phase 4, enterprise structure.)
-- A company (tenant) can now name its sites (a yard, a depot, a plant) and departments, and say which site and department a project belongs to.
--  * everything stays inside ONE company: tables carry tenant_id, row-level security is forced, and a project can only be placed on a site or department of its own company (composite keys);
--  * naming sites and departments and placing projects is an owner or director decision, logged with who and why; nothing is deleted, a site is closed instead;
--  * a read-only roll-up by site: projects, budget and spent, using the same spent figure the project watch uses.
-- The GROUP above companies is NOT part of this step. A group owner still switches between companies; a roll-up across companies must never read two tenants in one query. Design in docs/OASWARD_ENTERPRISE_STRUCTURE.md.
-- No money moves. NOT approved for production.

set role oasward_core;
set search_path = core, pg_temp;

insert into role_permissions (role, permission) values
  ('owner', 'site.manage'), ('director', 'site.manage'),
  ('owner', 'site.watch'), ('director', 'site.watch'), ('finance', 'site.watch'), ('auditor', 'site.watch')
on conflict do nothing;

create table sites (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  name text not null check (length(btrim(name)) >= 2),
  location text check (location is null or length(btrim(location)) >= 2),
  state text not null default 'OPEN' check (state in ('OPEN', 'CLOSED')),
  created_by uuid not null references identities(id),
  created_at timestamptz not null default now(),
  unique (id, tenant_id)
);
create unique index sites_name on sites (tenant_id, lower(btrim(name)));

create table departments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  name text not null check (length(btrim(name)) >= 2),
  state text not null default 'OPEN' check (state in ('OPEN', 'CLOSED')),
  created_by uuid not null references identities(id),
  created_at timestamptz not null default now(),
  unique (id, tenant_id)
);
create unique index departments_name on departments (tenant_id, lower(btrim(name)));

alter table projects add column site_id uuid, add column department_id uuid;
alter table projects add constraint projects_site_fk foreign key (site_id, tenant_id) references sites (id, tenant_id);
alter table projects add constraint projects_department_fk foreign key (department_id, tenant_id) references departments (id, tenant_id);

alter table sites enable row level security; alter table sites force row level security;
alter table departments enable row level security; alter table departments force row level security;
create policy tenant_isolation on sites using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
create policy tenant_isolation on departments using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());

create function core.create_site(p_tenant uuid, p_actor uuid, p_name text, p_location text, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare s uuid;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'site.manage') then raise exception 'permission_denied: site.manage'; end if;
  if length(btrim(coalesce(p_name, ''))) < 2 then raise exception 'name_required'; end if;
  if exists (select 1 from sites where tenant_id = p_tenant and lower(btrim(name)) = lower(btrim(p_name))) then raise exception 'site_exists: a site with this name already exists'; end if;
  insert into sites (tenant_id, name, location, created_by) values (p_tenant, btrim(p_name), nullif(btrim(coalesce(p_location, '')), ''), p_actor) returning id into s;
  perform core.log(p_tenant, p_actor, 'site.created', 'site', s::text, jsonb_build_object('name', btrim(p_name)), p_correlation);
  return s;
end $$;

create function core.create_department(p_tenant uuid, p_actor uuid, p_name text, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare d uuid;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'site.manage') then raise exception 'permission_denied: site.manage'; end if;
  if length(btrim(coalesce(p_name, ''))) < 2 then raise exception 'name_required'; end if;
  if exists (select 1 from departments where tenant_id = p_tenant and lower(btrim(name)) = lower(btrim(p_name))) then raise exception 'department_exists: a department with this name already exists'; end if;
  insert into departments (tenant_id, name, created_by) values (p_tenant, btrim(p_name), p_actor) returning id into d;
  perform core.log(p_tenant, p_actor, 'department.created', 'department', d::text, jsonb_build_object('name', btrim(p_name)), p_correlation);
  return d;
end $$;

create function core.close_site(p_tenant uuid, p_actor uuid, p_site uuid, p_reason text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'site.manage') then raise exception 'permission_denied: site.manage'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'reason_required'; end if;
  if exists (select 1 from projects where tenant_id = p_tenant and site_id = p_site and state in ('PROPOSED', 'ACTIVE')) then raise exception 'site_in_use: projects still open on this site'; end if;
  update sites set state = 'CLOSED' where id = p_site and tenant_id = p_tenant and state = 'OPEN';
  if not found then raise exception 'site_not_found_or_closed'; end if;
  perform core.log(p_tenant, p_actor, 'site.closed', 'site', p_site::text, jsonb_build_object('reason', btrim(p_reason)), p_correlation);
end $$;

create function core.place_project(p_tenant uuid, p_actor uuid, p_project uuid, p_site uuid, p_department uuid, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'site.manage') then raise exception 'permission_denied: site.manage'; end if;
  if p_site is not null and not exists (select 1 from sites where id = p_site and tenant_id = p_tenant and state = 'OPEN') then raise exception 'site_not_found_or_closed'; end if;
  if p_department is not null and not exists (select 1 from departments where id = p_department and tenant_id = p_tenant and state = 'OPEN') then raise exception 'department_not_found_or_closed'; end if;
  update projects set site_id = p_site, department_id = p_department where id = p_project and tenant_id = p_tenant;
  if not found then raise exception 'project_not_found'; end if;
  perform core.log(p_tenant, p_actor, 'project.placed', 'project', p_project::text, jsonb_build_object('site', p_site, 'department', p_department), p_correlation);
end $$;

-- projects, budget and spent for each site (projects with no site are listed under a null site)
create function core.site_rollup(p_tenant uuid, p_actor uuid) returns table (site_id uuid, site text, projects int, budget_minor bigint, spent_minor bigint)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'site.watch') then raise exception 'permission_denied: site.watch'; end if;
  return query
    select s.id, coalesce(s.name, 'No site yet'), count(p.id)::int, coalesce(sum(p.budget_minor), 0)::bigint, coalesce(sum(core.project_spent(p_tenant, p.id)), 0)::bigint
      from projects p left join sites s on s.id = p.site_id and s.tenant_id = p.tenant_id
     where p.tenant_id = p_tenant and p.state in ('ACTIVE', 'PROPOSED')
     group by s.id, s.name order by 2;
end $$;

reset role;
revoke all on function core.create_site(uuid, uuid, text, text, text), core.create_department(uuid, uuid, text, text), core.close_site(uuid, uuid, uuid, text, text),
  core.place_project(uuid, uuid, uuid, uuid, uuid, text), core.site_rollup(uuid, uuid) from public;
grant execute on function core.create_site(uuid, uuid, text, text, text), core.create_department(uuid, uuid, text, text), core.close_site(uuid, uuid, uuid, text, text),
  core.place_project(uuid, uuid, uuid, uuid, uuid, text), core.site_rollup(uuid, uuid) to oasward_app;
grant select on core.sites, core.departments to oasward_app;

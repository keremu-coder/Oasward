-- Oasward core, step 59: unannounced counts of high-value stock.
-- The owner marks which items matter and who may count them. A storekeeper is never on that list.
-- Once a week (Lagos week), run_surprise_week hands each watched item to one counter. The assigned
-- person records the count through the ordinary stock-count path; only they can close that assignment.
-- Open assignments older than three days appear on the morning red list.
-- Applied to production only with the founder's approval.

set role oasward_core;
set search_path = core, pg_temp;

insert into role_permissions (role, permission) values
  ('owner', 'stock.surprise'),
  ('director', 'stock.surprise'),
  ('auditor', 'stock.surprise')
on conflict do nothing;

create table surprise_watch (
  tenant_id uuid not null references organizations(id),
  item_id uuid not null,
  marked_by uuid not null references identities(id),
  marked_at timestamptz not null default now(),
  primary key (tenant_id, item_id),
  foreign key (item_id, tenant_id) references stock_items (id, tenant_id)
);
create trigger surprise_watch_no_change before update or delete on surprise_watch for each row execute function core.refuse_change();
-- Soft remove: a separate unmark function deletes only through the API function, not raw SQL for app role.

create table surprise_counters (
  tenant_id uuid not null references organizations(id),
  identity_id uuid not null references identities(id),
  added_by uuid not null references identities(id),
  added_at timestamptz not null default now(),
  primary key (tenant_id, identity_id)
);

create table surprise_assignments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  item_id uuid not null,
  assigned_to uuid not null references identities(id),
  week_start date not null,
  state text not null default 'OPEN' check (state in ('OPEN', 'DONE', 'CANCELLED')),
  count_id uuid references stock_counts(id),
  assigned_by uuid not null references identities(id),
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  foreign key (item_id, tenant_id) references stock_items (id, tenant_id),
  unique (tenant_id, item_id, week_start)
);

alter table surprise_watch enable row level security; alter table surprise_watch force row level security;
create policy tenant_isolation on surprise_watch using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
alter table surprise_counters enable row level security; alter table surprise_counters force row level security;
create policy tenant_isolation on surprise_counters using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
alter table surprise_assignments enable row level security; alter table surprise_assignments force row level security;
create policy tenant_isolation on surprise_assignments using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());

create function core.lagos_week_start(p_at timestamptz default now()) returns date
language sql immutable set search_path = core, pg_temp
as $$
  select date_trunc('week', p_at at time zone 'Africa/Lagos')::date
$$;

-- Owner (or director/auditor with the permission) marks or clears a high-value item.
create function core.mark_surprise_item(p_tenant uuid, p_actor uuid, p_item uuid, p_on boolean, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'stock.surprise') then raise exception 'permission_denied: stock.surprise'; end if;
  perform 1 from stock_items where id = p_item and tenant_id = p_tenant;
  if not found then raise exception 'item_not_found'; end if;
  if coalesce(p_on, false) then
    insert into surprise_watch (tenant_id, item_id, marked_by) values (p_tenant, p_item, p_actor)
    on conflict (tenant_id, item_id) do nothing;
    perform core.log(p_tenant, p_actor, 'stock.surprise_marked', 'stock_item', p_item::text, jsonb_build_object('on', true), p_correlation);
  else
    delete from surprise_watch where tenant_id = p_tenant and item_id = p_item;
    perform core.log(p_tenant, p_actor, 'stock.surprise_marked', 'stock_item', p_item::text, jsonb_build_object('on', false), p_correlation);
  end if;
end $$;

-- Put a person on the counter list. A storekeeper is refused: they keep the shelf, they do not audit it alone.
create function core.add_surprise_counter(p_tenant uuid, p_actor uuid, p_counter uuid, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'stock.surprise') then raise exception 'permission_denied: stock.surprise'; end if;
  if not exists (select 1 from memberships where tenant_id = p_tenant and identity_id = p_counter and status = 'active') then
    raise exception 'counter_not_member: that person is not on this company';
  end if;
  if exists (select 1 from memberships where tenant_id = p_tenant and identity_id = p_counter and status = 'active' and role = 'storekeeper') then
    raise exception 'storekeeper_not_counter: the storekeeper does not sit on the surprise-count list';
  end if;
  insert into surprise_counters (tenant_id, identity_id, added_by) values (p_tenant, p_counter, p_actor)
  on conflict (tenant_id, identity_id) do nothing;
  perform core.log(p_tenant, p_actor, 'stock.surprise_counter_added', 'identity', p_counter::text, '{}'::jsonb, p_correlation);
end $$;

create function core.remove_surprise_counter(p_tenant uuid, p_actor uuid, p_counter uuid, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'stock.surprise') then raise exception 'permission_denied: stock.surprise'; end if;
  delete from surprise_counters where tenant_id = p_tenant and identity_id = p_counter;
  perform core.log(p_tenant, p_actor, 'stock.surprise_counter_removed', 'identity', p_counter::text, '{}'::jsonb, p_correlation);
end $$;

-- Assign every watched item for this Lagos week to a counter on the list. Stable pick: hash of item + week + counter id.
create function core.run_surprise_week(p_tenant uuid, p_actor uuid, p_correlation text) returns int
language plpgsql security definer set search_path = core, pg_temp
as $$
declare week date := core.lagos_week_start();
  n int := 0; item uuid; pick uuid; i int;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'stock.surprise') then raise exception 'permission_denied: stock.surprise'; end if;
  if not exists (select 1 from surprise_counters where tenant_id = p_tenant) then
    raise exception 'no_counters: put at least one person who is not the storekeeper on the count list';
  end if;
  for item in
    select w.item_id from surprise_watch w
     where w.tenant_id = p_tenant
       and not exists (
         select 1 from surprise_assignments a
          where a.tenant_id = p_tenant and a.item_id = w.item_id and a.week_start = week and a.state <> 'CANCELLED'
       )
  loop
    select c.identity_id into pick
      from surprise_counters c
      join memberships m on m.tenant_id = c.tenant_id and m.identity_id = c.identity_id and m.status = 'active'
     where c.tenant_id = p_tenant and m.role <> 'storekeeper'
     order by md5(item::text || week::text || c.identity_id::text)
     limit 1;
    if pick is null then raise exception 'no_counters: put at least one person who is not the storekeeper on the count list'; end if;
    insert into surprise_assignments (tenant_id, item_id, assigned_to, week_start, assigned_by)
    values (p_tenant, item, pick, week, p_actor);
    n := n + 1;
    perform core.log(p_tenant, p_actor, 'stock.surprise_assigned', 'stock_item', item::text,
      jsonb_build_object('assigned_to', pick, 'week_start', week), p_correlation);
  end loop;
  return n;
end $$;

-- Record a count that closes an open surprise assignment. Same evidence rules as an ordinary count.
create function core.record_surprise_count(p_tenant uuid, p_actor uuid, p_assignment uuid, p_counted int, p_evidence uuid, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare a surprise_assignments; c uuid;
begin
  perform core.need_context(p_tenant);
  select * into a from surprise_assignments where id = p_assignment and tenant_id = p_tenant for update;
  if not found then raise exception 'assignment_not_found'; end if;
  if a.state <> 'OPEN' then raise exception 'assignment_out_of_order: this assignment is %', a.state; end if;
  if a.assigned_to <> p_actor then raise exception 'separation_of_duties: only the assigned counter records this count'; end if;
  c := core.record_stock_count(p_tenant, p_actor, a.item_id, p_counted, p_evidence, p_correlation);
  update surprise_assignments set state = 'DONE', count_id = c, closed_at = now() where id = p_assignment;
  perform core.log(p_tenant, p_actor, 'stock.surprise_done', 'surprise_assignment', p_assignment::text,
    jsonb_build_object('count', c, 'item', a.item_id, 'counted', p_counted), p_correlation, array[p_evidence]);
  return c;
end $$;

-- Open assignments older than three days, for the morning red list and for a seat that may watch surprises.
create function core.surprise_open(p_tenant uuid, p_actor uuid)
returns table (assignment_id uuid, item_id uuid, item_name text, assigned_to uuid, who text, week_start date, age_days int)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not (core.has_permission(p_tenant, p_actor, 'stock.surprise') or core.has_permission(p_tenant, p_actor, 'morning.view')) then
    raise exception 'permission_denied: stock.surprise';
  end if;
  return query
    select a.id, a.item_id, coalesce(si.name, a.item_id::text), a.assigned_to,
           coalesce(i.display_name, ''), a.week_start,
           greatest(0, extract(day from now() - a.created_at)::int)
      from surprise_assignments a
      left join stock_items si on si.id = a.item_id and si.tenant_id = a.tenant_id
      left join identities i on i.id = a.assigned_to
     where a.tenant_id = p_tenant and a.state = 'OPEN'
     order by a.created_at;
end $$;

-- Morning red list now includes surprise assignments open more than three days.
create or replace function core.morning_view(p_tenant uuid, p_actor uuid) returns jsonb
language plpgsql stable security definer set search_path = core, pg_temp
as $$
declare day_start timestamptz := date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos';
  out_today bigint; out_count int; approved bigint; approved_count int; foreign_today int; waiting jsonb; findings jsonb := null; projects_json jsonb; red jsonb;
  fuel_red jsonb := '[]'::jsonb;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'morning.view') then raise exception 'permission_denied: morning.view'; end if;

  select coalesce(sum(amount_minor) filter (where currency = 'NGN'), 0), count(*) filter (where currency = 'NGN'), count(*) filter (where currency <> 'NGN')
    into out_today, out_count, foreign_today
    from payments where tenant_id = p_tenant and state in ('INSTRUCTED', 'SUBMITTED', 'CONFIRMED', 'RECONCILED') and instructed_at >= day_start;
  select coalesce(sum(amount_minor), 0), count(*) into approved, approved_count from payments where tenant_id = p_tenant and state = 'APPROVED' and currency = 'NGN';

  select coalesce(jsonb_agg(jsonb_build_object('kind', k, 'count', n, 'oldest_days', d) order by n desc, k), '[]'::jsonb) into waiting from (
    select 'payments_to_approve' as k, count(*) as n, coalesce(extract(day from now() - min(created_at))::int, 0) as d from payments where tenant_id = p_tenant and state = 'PENDING_APPROVAL'
    union all select 'payments_on_hold', count(*), coalesce(extract(day from now() - min(created_at))::int, 0) from critical_holds where tenant_id = p_tenant and state in ('ACTIVE', 'UNDER_REVIEW', 'OWNER_REVIEW_REQUIRED')
    union all select 'orders_to_approve', count(*), coalesce(extract(day from now() - min(created_at))::int, 0) from purchase_orders where tenant_id = p_tenant and state = 'PENDING_APPROVAL'
    union all select 'payroll_runs', count(*), coalesce(extract(day from now() - min(created_at))::int, 0) from payroll_runs where tenant_id = p_tenant and state = 'PREPARED'
    union all select 'pay_changes', count(*), coalesce(extract(day from now() - min(created_at))::int, 0) from worker_pay_changes where tenant_id = p_tenant and state = 'REQUESTED'
    union all select 'projects_to_approve', count(*), coalesce(extract(day from now() - min(created_at))::int, 0) from projects where tenant_id = p_tenant and state = 'PROPOSED'
    union all select 'budget_changes', count(*), coalesce(extract(day from now() - min(created_at))::int, 0) from project_budget_changes where tenant_id = p_tenant and state = 'REQUESTED'
    union all select 'phases_to_approve', count(*), coalesce(extract(day from now() - min(created_at))::int, 0) from project_phases where tenant_id = p_tenant and state = 'PROPOSED'
    union all select 'hires_to_approve', count(*), coalesce(extract(day from now() - min(created_at))::int, 0) from hire_agreements where tenant_id = p_tenant and state = 'PROPOSED'
    union all select 'hire_days_to_confirm', count(*), coalesce(extract(day from now() - min(created_at))::int, 0) from hire_logs where tenant_id = p_tenant and state = 'LOGGED'
    union all select 'hire_claims_to_certify', count(*), coalesce(extract(day from now() - min(created_at))::int, 0) from hire_claims where tenant_id = p_tenant and state = 'SUBMITTED'
    union all select 'crew_sheets_to_approve', count(*), coalesce(extract(day from now() - min(created_at))::int, 0) from crew_sheets where tenant_id = p_tenant and state = 'SUBMITTED'
  ) w where n > 0;

  if core.has_permission(p_tenant, p_actor, 'audit.read') then
    select jsonb_build_object('high', count(*) filter (where severity = 'high'), 'medium', count(*) filter (where severity = 'medium'), 'low', count(*) filter (where severity not in ('high', 'medium')))
      into findings from core.insider_flags(p_tenant, p_actor);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('code', code, 'name', name, 'budget', budget_minor, 'spent', spent, 'held_back', held, 'used_pct', pct) order by pct desc, code), '[]'::jsonb) into projects_json from (
    select p.code, p.name, p.budget_minor, core.project_spent(p_tenant, p.id) as spent, core.hire_committed(p_tenant, p.id) as held,
           round((core.project_spent(p_tenant, p.id) + core.hire_committed(p_tenant, p.id))::numeric * 100 / p.budget_minor)::int as pct
      from projects p where p.tenant_id = p_tenant and p.state = 'ACTIVE' order by 6 desc nulls last limit 8) q;

  if core.has_permission(p_tenant, p_actor, 'fuel.watch') then
    select coalesce(jsonb_agg(jsonb_build_object('domain', 'diesel', 'detail', f.detail, 'amount_minor', 0, 'who', '', 'at', now()) order by f.detail), '[]'::jsonb)
      into fuel_red from core.fuel_flags(p_tenant, p_actor) f;
  end if;

  select coalesce(jsonb_agg(row_to_json(r)::jsonb order by r.at desc), '[]'::jsonb) into red from (
    select 'payment'::text as domain,
           h.reason as detail,
           case when h.currency = 'NGN' then h.amount_minor else 0 end as amount_minor,
           coalesce((select display_name from identities where id = h.raised_by), '') as who,
           h.created_at as at
      from critical_holds h
     where h.tenant_id = p_tenant and h.state in ('ACTIVE', 'UNDER_REVIEW', 'OWNER_REVIEW_REQUIRED')
    union all
    select 'invoice',
           'Invoice ' || i.invoice_no || ' does not match the order and the goods: ' || array_to_string(m.reasons, ', '),
           case when i.currency = 'NGN' then i.amount_minor else 0 end,
           coalesce((select display_name from identities where id = i.submitted_by), ''),
           i.created_at
      from invoices i
      join invoice_matches m on m.invoice_id = i.id and m.tenant_id = i.tenant_id
     where i.tenant_id = p_tenant and i.state = 'EXCEPTION'
    union all
    select 'stock',
           'Count differs from the book by ' || (c.counted_qty - c.system_qty) || ' on item ' || coalesce(si.name, c.item_id::text),
           0,
           coalesce((select display_name from identities where id = c.counted_by), ''),
           c.created_at
      from stock_counts c
      left join stock_items si on si.id = c.item_id and si.tenant_id = c.tenant_id
     where c.tenant_id = p_tenant and c.state = 'COUNTED'
    union all
    select 'stock',
           'Surprise count still open for ' || coalesce(si.name, a.item_id::text) || ' (' || greatest(0, extract(day from now() - a.created_at)::int) || ' days)',
           0,
           coalesce((select display_name from identities where id = a.assigned_to), ''),
           a.created_at
      from surprise_assignments a
      left join stock_items si on si.id = a.item_id and si.tenant_id = a.tenant_id
     where a.tenant_id = p_tenant and a.state = 'OPEN' and a.created_at < now() - interval '3 days'
    union all
    select e->>'domain', e->>'detail', coalesce((e->>'amount_minor')::bigint, 0), coalesce(e->>'who', ''), coalesce((e->>'at')::timestamptz, now())
      from jsonb_array_elements(fuel_red) e
  ) r;

  return jsonb_build_object(
    'as_of', now(),
    'out_today_minor', out_today,
    'out_today_count', out_count,
    'foreign_out_today', foreign_today,
    'approved_not_sent_minor', approved,
    'approved_not_sent_count', approved_count,
    'waiting', waiting,
    'findings', findings,
    'projects', projects_json,
    'red', red
  );
end $$;

revoke all on function core.lagos_week_start(timestamptz), core.mark_surprise_item(uuid, uuid, uuid, boolean, text),
  core.add_surprise_counter(uuid, uuid, uuid, text), core.remove_surprise_counter(uuid, uuid, uuid, text),
  core.run_surprise_week(uuid, uuid, text), core.record_surprise_count(uuid, uuid, uuid, int, uuid, text),
  core.surprise_open(uuid, uuid) from public;
grant execute on function core.lagos_week_start(timestamptz), core.mark_surprise_item(uuid, uuid, uuid, boolean, text),
  core.add_surprise_counter(uuid, uuid, uuid, text), core.remove_surprise_counter(uuid, uuid, uuid, text),
  core.run_surprise_week(uuid, uuid, text), core.record_surprise_count(uuid, uuid, uuid, int, uuid, text),
  core.surprise_open(uuid, uuid) to oasward_app;
grant select on core.surprise_watch, core.surprise_counters, core.surprise_assignments to oasward_app;

reset role;

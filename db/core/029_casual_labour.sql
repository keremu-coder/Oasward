-- Oasward core, step 29: casual and daily-paid labour, the crew sheet. (Pitch track P6.)
-- A yard pays many people by the day. The classic thefts are people who do not exist, days that were not worked, and the same day paid twice.
--  * a casual worker is proposed by one person and becomes payable only when a DIFFERENT person confirms in person, with accepted physical evidence
--    from a third person, that the worker exists; the confirmation lasts 90 days. A casual worker's bank account cannot be that of a monthly worker or a supplier;
--  * a crew sheet (project, working day, each worker with a full or a half day) is submitted by the site and decided by an owner, director or finance person
--    who did not submit it. The day must be within the last 14 days and not in the future;
--  * a worker can be on one live sheet per day, and only while verified, in date and not left (checked again when the sheet is approved);
--  * approving a sheet puts its total on the project as a cost, once, and never beyond the project budget;
--  * two findings: a casual account that matches a staff or supplier account, and a sheet far larger than the project's usual.
-- No money moves here. Paying out is the bank connector (C11).

set role oasward_core;
set search_path = core, pg_temp;

insert into role_permissions (role, permission) values
  ('owner', 'crew.submit'), ('storekeeper', 'crew.submit'), ('procurement', 'crew.submit'), ('employee', 'crew.submit'),
  ('owner', 'crew.approve'), ('director', 'crew.approve'), ('finance', 'crew.approve');

create table casual_workers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  name text not null check (length(btrim(name)) >= 3),
  trade text not null check (length(btrim(trade)) >= 2),
  daily_rate_minor bigint not null check (daily_rate_minor > 0),
  bank_name text not null check (length(btrim(bank_name)) >= 2),
  account_number text not null check (account_number ~ '^[0-9]{10}$'),
  state text not null default 'PROPOSED' check (state in ('PROPOSED', 'VERIFIED', 'LEFT')),
  proposed_by uuid not null references identities(id),
  verified_by uuid references identities(id),
  verified_at timestamptz,
  left_at timestamptz,
  created_at timestamptz not null default now(),
  unique (id, tenant_id)
);
create unique index one_live_casual_per_account on casual_workers (tenant_id, account_number) where state <> 'LEFT';

create table crew_sheets (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  project_id uuid not null,
  work_date date not null,
  line_count int not null check (line_count > 0),
  total_minor bigint not null check (total_minor > 0),
  state text not null default 'SUBMITTED' check (state in ('SUBMITTED', 'APPROVED', 'REJECTED')),
  submitted_by uuid not null references identities(id),
  decided_by uuid references identities(id),
  decision_reason text,
  created_at timestamptz not null default now(),
  unique (id, tenant_id),
  foreign key (project_id, tenant_id) references projects (id, tenant_id)
);

create table crew_lines (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references organizations(id),
  sheet_id uuid not null,
  worker_id uuid not null,
  work_date date not null,
  days numeric(2, 1) not null check (days in (0.5, 1.0)),
  rate_minor bigint not null check (rate_minor > 0),
  amount_minor bigint not null check (amount_minor > 0),
  state text not null default 'SUBMITTED' check (state in ('SUBMITTED', 'APPROVED', 'REJECTED')),
  foreign key (sheet_id, tenant_id) references crew_sheets (id, tenant_id),
  foreign key (worker_id, tenant_id) references casual_workers (id, tenant_id)
);
create unique index one_live_day_per_worker on crew_lines (tenant_id, worker_id, work_date) where state <> 'REJECTED';

alter table project_costs drop constraint project_costs_source_check;
alter table project_costs add constraint project_costs_source_check check (source in ('payment', 'payroll', 'stock', 'casual'));
create unique index one_project_per_crew_sheet on project_costs (tenant_id, source_id) where source = 'casual';

alter table casual_workers enable row level security; alter table casual_workers force row level security;
alter table crew_sheets enable row level security; alter table crew_sheets force row level security;
alter table crew_lines enable row level security; alter table crew_lines force row level security;
create policy tenant_isolation on casual_workers using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
create policy tenant_isolation on crew_sheets using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
create policy tenant_isolation on crew_lines using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
grant select on casual_workers, crew_sheets, crew_lines to oasward_app;

create function core.propose_casual_worker(p_tenant uuid, p_actor uuid, p_name text, p_trade text, p_rate bigint, p_bank text, p_account text, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare w uuid;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'worker.propose') then raise exception 'permission_denied: worker.propose'; end if;
  if p_rate is null or p_rate < 1 then raise exception 'amount_invalid'; end if;
  if exists (select 1 from workers where tenant_id = p_tenant and account_number = btrim(p_account) and state <> 'LEFT') then
    raise exception 'account_shared: a monthly worker who has not left already uses this bank account';
  end if;
  if exists (select 1 from supplier_bank_accounts where tenant_id = p_tenant and account_no = btrim(p_account) and status <> 'superseded') then
    raise exception 'account_belongs_to_supplier: this bank account belongs to a supplier';
  end if;
  begin
    insert into casual_workers (tenant_id, name, trade, daily_rate_minor, bank_name, account_number, proposed_by)
    values (p_tenant, btrim(p_name), btrim(p_trade), p_rate, btrim(p_bank), btrim(p_account), p_actor) returning id into w;
  exception when unique_violation then
    raise exception 'account_shared: another casual worker who has not left already uses this bank account';
  end;
  perform core.log(p_tenant, p_actor, 'casual.proposed', 'casual_worker', w::text, jsonb_build_object('trade', btrim(p_trade), 'rate', p_rate), p_correlation);
  return w;
end $$;

create function core.verify_casual_worker(p_tenant uuid, p_actor uuid, p_worker uuid, p_evidence uuid, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare w casual_workers; e evidence_objects;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'worker.verify') then raise exception 'permission_denied: worker.verify'; end if;
  select * into w from casual_workers where id = p_worker and tenant_id = p_tenant for update;
  if not found then raise exception 'worker_not_found'; end if;
  if w.state = 'LEFT' then raise exception 'worker_left: this worker has left'; end if;
  select * into e from evidence_objects where id = p_evidence and tenant_id = p_tenant;
  if not found or e.state <> 'ACCEPTED' or e.evidence_type not in ('inspection', 'physical_measurement')
     or e.subject_type <> 'casual_worker' or e.subject_ref <> p_worker::text then
    raise exception 'worker_evidence_required: attach accepted evidence that you met this worker in person';
  end if;
  if w.verified_at is not null and e.event_at <= w.verified_at then raise exception 'worker_evidence_old: this evidence is not newer than the last confirmation'; end if;
  if p_actor in (w.proposed_by, e.submitted_by) then raise exception 'separation_of_duties: the person who added the worker or supplied the evidence cannot confirm'; end if;
  update casual_workers set state = 'VERIFIED', verified_by = p_actor, verified_at = now() where id = p_worker;
  perform core.log(p_tenant, p_actor, 'casual.verified', 'casual_worker', p_worker::text, '{}'::jsonb, p_correlation, array[p_evidence]);
end $$;

create function core.end_casual_worker(p_tenant uuid, p_actor uuid, p_worker uuid, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare w casual_workers;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'worker.end') then raise exception 'permission_denied: worker.end'; end if;
  select * into w from casual_workers where id = p_worker and tenant_id = p_tenant for update;
  if not found then raise exception 'worker_not_found'; end if;
  if w.state = 'LEFT' then raise exception 'worker_left: already ended'; end if;
  update casual_workers set state = 'LEFT', left_at = now() where id = p_worker;
  perform core.log(p_tenant, p_actor, 'casual.ended', 'casual_worker', p_worker::text, '{}'::jsonb, p_correlation);
end $$;

create function core.submit_crew_sheet(p_tenant uuid, p_actor uuid, p_project uuid, p_date date, p_lines jsonb, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare p projects; sh uuid := gen_random_uuid(); l jsonb; w casual_workers; d numeric; amt bigint; total bigint := 0; n int := 0; seen uuid[] := '{}';
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'crew.submit') then raise exception 'permission_denied: crew.submit'; end if;
  select * into p from projects where id = p_project and tenant_id = p_tenant for update;
  if not found then raise exception 'project_not_found'; end if;
  if p.state <> 'ACTIVE' then raise exception 'project_not_active: this project is %', p.state; end if;
  if p_date is null or p_date > current_date or p_date < current_date - 14 then raise exception 'date_out_of_range: a crew sheet is for a day within the last 14 days, not the future'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) < 1 or jsonb_array_length(p_lines) > 200 then raise exception 'lines_invalid: list between 1 and 200 workers'; end if;
  insert into crew_sheets (id, tenant_id, project_id, work_date, line_count, total_minor, submitted_by) values (sh, p_tenant, p_project, p_date, 1, 1, p_actor);
  for l in select * from jsonb_array_elements(p_lines) loop
    d := (l->>'days')::numeric;
    if d is null or d not in (0.5, 1.0) then raise exception 'days_invalid: each worker is a full day (1) or a half day (0.5)'; end if;
    select * into w from casual_workers where id = (l->>'worker')::uuid and tenant_id = p_tenant for share;
    if not found then raise exception 'worker_not_found'; end if;
    if w.id = any(seen) then raise exception 'worker_twice: a worker is listed twice on this sheet'; end if;
    seen := seen || w.id;
    if w.state <> 'VERIFIED' or w.verified_at < now() - interval '90 days' then raise exception 'worker_not_payable: % is not confirmed in person, or the confirmation is older than 90 days', w.name; end if;
    amt := round(w.daily_rate_minor * d)::bigint;
    begin
      insert into crew_lines (tenant_id, sheet_id, worker_id, work_date, days, rate_minor, amount_minor) values (p_tenant, sh, w.id, p_date, d, w.daily_rate_minor, amt);
    exception when unique_violation then
      raise exception 'worker_already_on_a_sheet: % is already on a sheet for that day', w.name;
    end;
    total := total + amt; n := n + 1;
  end loop;
  update crew_sheets set line_count = n, total_minor = total where id = sh;
  perform core.log(p_tenant, p_actor, 'crew.submitted', 'project', p_project::text, jsonb_build_object('sheet', sh, 'date', p_date, 'workers', n, 'total', total), p_correlation);
  return sh;
end $$;

create function core.decide_crew_sheet(p_tenant uuid, p_actor uuid, p_sheet uuid, p_decision text, p_reason text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare sh crew_sheets; p projects; w record; spent bigint;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'crew.approve') then raise exception 'permission_denied: crew.approve'; end if;
  if p_decision not in ('approve', 'reject') then raise exception 'bad_decision'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'reason_required: write why, at least 10 characters'; end if;
  select * into sh from crew_sheets where id = p_sheet and tenant_id = p_tenant for update;
  if not found then raise exception 'sheet_not_found'; end if;
  if sh.state <> 'SUBMITTED' then raise exception 'sheet_out_of_order: this sheet is %', sh.state; end if;
  if sh.submitted_by = p_actor then raise exception 'separation_of_duties: nobody approves the sheet they submitted'; end if;
  if p_decision = 'approve' then
    select * into p from projects where id = sh.project_id and tenant_id = p_tenant for update;
    if p.state <> 'ACTIVE' then raise exception 'project_not_active: this project is %', p.state; end if;
    for w in select c.name, c.state, c.verified_at from crew_lines l join casual_workers c on c.id = l.worker_id and c.tenant_id = l.tenant_id where l.sheet_id = p_sheet and l.tenant_id = p_tenant loop
      if w.state <> 'VERIFIED' or w.verified_at < now() - interval '90 days' then raise exception 'worker_not_payable: % is no longer confirmed in person', w.name; end if;
    end loop;
    spent := core.project_spent(p_tenant, sh.project_id);
    if spent + sh.total_minor > p.budget_minor then raise exception 'over_budget: this would take the project % above its budget', spent + sh.total_minor - p.budget_minor; end if;
    insert into project_costs (tenant_id, project_id, source, source_id, amount_minor, posted_by) values (p_tenant, sh.project_id, 'casual', p_sheet, sh.total_minor, p_actor);
    update crew_lines set state = 'APPROVED' where sheet_id = p_sheet and tenant_id = p_tenant;
  else
    update crew_lines set state = 'REJECTED' where sheet_id = p_sheet and tenant_id = p_tenant;
  end if;
  update crew_sheets set state = case p_decision when 'approve' then 'APPROVED' else 'REJECTED' end, decided_by = p_actor, decision_reason = btrim(p_reason) where id = p_sheet;
  perform core.log(p_tenant, p_actor, 'crew.' || p_decision || 'd', 'project', sh.project_id::text, jsonb_build_object('sheet', p_sheet, 'total', sh.total_minor), p_correlation);
end $$;

create or replace function core.insider_flags(p_tenant uuid, p_actor uuid) returns table (rule text, severity text, subject_type text, subject_id uuid, detail text)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'audit.read') then raise exception 'permission_denied: audit.read'; end if;
  return query
  select 'worker_paid_to_supplier_account'::text, 'high'::text, 'worker'::text, w.id, w.name || ' is paid into the same bank account (ending ' || right(w.account_number, 4) || ') as supplier ' || s.name
    from workers w join supplier_bank_accounts a on a.tenant_id = w.tenant_id and a.account_no = w.account_number and a.status <> 'superseded'
    join suppliers s on s.id = a.supplier_id where w.tenant_id = p_tenant and w.state <> 'LEFT'
  union all
  select 'paid_after_leaving', 'high', 'worker', w.id, w.name || ' left on ' || to_char(w.left_at, 'YYYY-MM-DD') || ' but is in the ' || r.month || ' payroll'
    from workers w join payroll_lines l on l.worker_id = w.id and l.tenant_id = w.tenant_id
    join payroll_runs r on r.id = l.run_id and r.tenant_id = l.tenant_id and r.state <> 'REJECTED'
   where w.tenant_id = p_tenant and w.state = 'LEFT' and w.left_at is not null and r.month > to_char(w.left_at, 'YYYY-MM')
  union all
  select 'leaver_account_reused', 'medium', 'worker', n.id, n.name || ' is paid into the account (ending ' || right(n.account_number, 4) || ') of ' || o.name || ', who left'
    from workers n join workers o on o.tenant_id = n.tenant_id and o.account_number = n.account_number and o.id <> n.id and o.state = 'LEFT'
   where n.tenant_id = p_tenant and n.state <> 'LEFT'
  union all
  select 'declared_link_paid', 'high', 'supplier', s.id, s.name || ' has a declared ' || d.relationship || ' link to staff and was paid NGN ' || (sum(p.amount_minor) / 100) || ' in the last 90 days'
    from suppliers s join interest_declarations d on d.supplier_id = s.id and d.relationship <> 'none'
    join payments p on p.supplier_id = s.id and p.tenant_id = s.tenant_id and p.state in ('CONFIRMED', 'RECONCILED') and p.currency = 'NGN' and p.created_at > now() - interval '90 days'
   where s.tenant_id = p_tenant group by s.id, s.name, d.relationship
  union all
  select 'paid_to_new_account', 'medium', 'payment', p.id, p.currency || ' ' || (p.amount_minor / 100) || ' was sent to an account verified only ' || greatest(0, extract(day from p.created_at - a.verified_at)::int) || ' days before'
    from payments p join supplier_bank_accounts a on a.id = p.bank_account_id
   where p.tenant_id = p_tenant and p.state in ('CONFIRMED', 'RECONCILED', 'APPROVED') and a.verified_at is not null
     and p.created_at >= a.verified_at and p.created_at < a.verified_at + interval '14 days' and core.naira_value(p_tenant, p.amount_minor, p.currency) >= 50000000
  union all
  select 'count_came_up_short', 'medium', 'stock_item', i.id, i.name || ': counted ' || c.counted_qty || ' but the books said ' || c.system_qty
    from stock_counts c join stock_items i on i.id = c.item_id
   where c.tenant_id = p_tenant and c.state <> 'MATCHED' and c.system_qty > 0 and c.counted_qty < c.system_qty
     and (c.system_qty - c.counted_qty) * 10 >= c.system_qty and c.created_at > now() - interval '90 days'
  union all
  select 'asset_without_invoice', 'medium', 'asset', x.id, x.tag || ' (' || x.description || ') of NGN ' || (x.cost_minor / 100) || ' was registered with no invoice behind it'
    from assets x
   where x.tenant_id = p_tenant and x.invoice_id is null and x.state <> 'DISPOSED' and x.cost_minor >= 100000000
  union all
  select 'heat_number_reused', 'high', 'stock_item', min(c.item_id::text)::uuid, 'Heat number ' || min(c.heat_no) || ' appears on certificates for deliveries from ' || count(distinct po.supplier_id) || ' different suppliers'
    from material_certificates c join deliveries d on d.id = c.delivery_id and d.tenant_id = c.tenant_id
    join purchase_orders po on po.id = d.order_id and po.tenant_id = d.tenant_id
   where c.tenant_id = p_tenant group by lower(btrim(c.heat_no)) having count(distinct po.supplier_id) > 1
  union all
  select 'stock_short_on_delivery', 'high', 'stock_item', s.item_id, i.name || ': ' || t.loaded_qty || ' left on trip to ' || t.destination || ' but ' || t.received_qty || ' arrived' || coalesce(' (project ' || pr.code || ')', '')
    from trips t join stock_issues s on s.id = t.stock_issue_id and s.tenant_id = t.tenant_id join stock_items i on i.id = s.item_id and i.tenant_id = s.tenant_id
    left join projects pr on pr.id = s.project_id
   where t.tenant_id = p_tenant and t.state = 'DELIVERED' and t.received_qty < t.loaded_qty
  union all
  select 'casual_account_matches', 'high', 'casual_worker', c.id, c.name || ' (casual) is paid into the account (ending ' || right(c.account_number, 4) || ') of ' || x.who
    from casual_workers c
    join lateral (select w.name as who from workers w where w.tenant_id = c.tenant_id and w.account_number = c.account_number and w.state <> 'LEFT'
                  union all select 'supplier ' || s.name from supplier_bank_accounts b join suppliers s on s.id = b.supplier_id where b.tenant_id = c.tenant_id and b.account_no = c.account_number and b.status <> 'superseded') x on true
   where c.tenant_id = p_tenant and c.state <> 'LEFT'
  union all
  select 'casual_sheet_spike', 'medium', 'project', sh.project_id, 'The crew sheet of ' || to_char(sh.work_date, 'YYYY-MM-DD') || ' has ' || sh.line_count || ' workers, well above the usual ' || round(h.avg_lines) || ' for project ' || pr.code
    from crew_sheets sh join projects pr on pr.id = sh.project_id and pr.tenant_id = sh.tenant_id
    join lateral (select avg(o.line_count) as avg_lines, count(*) as n from (select line_count from crew_sheets o2 where o2.tenant_id = sh.tenant_id and o2.project_id = sh.project_id and o2.id <> sh.id and o2.state <> 'REJECTED' and o2.work_date < sh.work_date order by o2.work_date desc limit 10) o) h on h.n >= 3
   where sh.tenant_id = p_tenant and sh.state <> 'REJECTED' and sh.line_count > h.avg_lines * 2 and sh.line_count >= 6;
end $$;

reset role;
revoke all on function core.propose_casual_worker(uuid, uuid, text, text, bigint, text, text, text), core.verify_casual_worker(uuid, uuid, uuid, uuid, text), core.end_casual_worker(uuid, uuid, uuid, text),
  core.submit_crew_sheet(uuid, uuid, uuid, date, jsonb, text), core.decide_crew_sheet(uuid, uuid, uuid, text, text, text) from public;
grant execute on function core.propose_casual_worker(uuid, uuid, text, text, bigint, text, text, text), core.verify_casual_worker(uuid, uuid, uuid, uuid, text), core.end_casual_worker(uuid, uuid, uuid, text),
  core.submit_crew_sheet(uuid, uuid, uuid, date, jsonb, text), core.decide_crew_sheet(uuid, uuid, uuid, text, text, text) to oasward_app;

-- Oasward core, step 30: hired equipment and subcontractors against a project, with a rate and a days check. (Pitch track P7.)
-- A yard hires cranes, trucks, welding sets and gangs by the day, and the classic leaks are days billed that the machine never worked, a rate above the agreed one,
-- and a hire that quietly outgrows the project budget.
--  * an agreement (project, verified supplier, what, unit such as day, rate per unit, agreed number of units) is proposed by one person and approved by an owner or director who
--    did not propose it. The ceiling (rate x units) plus what is already committed on the project and what it has spent cannot pass the project budget;
--  * the site logs the units worked each day; a DIFFERENT person confirms each entry. One entry per day; a day unit cannot exceed 1; confirmed units never pass the agreed units;
--  * the supplier's claim is for confirmed units not yet claimed, at the agreed rate only. A person who did not file it certifies it; certifying charges the project once and never beyond the budget;
--  * an order that is a hire agreement cannot also be charged as a payment (no double count);
--  * finding: payments on the agreement's order above what was certified.
-- No money moves here.

set role oasward_core;
set search_path = core, pg_temp;

insert into role_permissions (role, permission) values
  ('owner', 'hire.propose'), ('procurement', 'hire.propose'), ('finance', 'hire.propose'),
  ('owner', 'hire.decide'), ('director', 'hire.decide'),
  ('owner', 'hire.log'), ('storekeeper', 'hire.log'), ('employee', 'hire.log'), ('procurement', 'hire.log'),
  ('owner', 'hire.confirm'), ('director', 'hire.confirm'), ('auditor', 'hire.confirm'), ('finance', 'hire.confirm'),
  ('owner', 'hire.claim'), ('finance', 'hire.claim'), ('procurement', 'hire.claim'),
  ('owner', 'hire.certify'), ('director', 'hire.certify'), ('finance', 'hire.certify');

create table hire_agreements (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  project_id uuid not null,
  supplier_id uuid not null,
  order_id uuid,
  kind text not null check (kind in ('EQUIPMENT', 'SUBCONTRACT')),
  description text not null check (length(btrim(description)) >= 3),
  unit text not null check (length(btrim(unit)) >= 2),
  rate_minor bigint not null check (rate_minor > 0),
  agreed_units numeric(8, 1) not null check (agreed_units > 0),
  ceiling_minor bigint not null check (ceiling_minor > 0),
  state text not null default 'PROPOSED' check (state in ('PROPOSED', 'ACTIVE', 'REJECTED', 'CLOSED')),
  proposed_by uuid not null references identities(id),
  decided_by uuid references identities(id),
  decision_reason text,
  created_at timestamptz not null default now(),
  unique (id, tenant_id),
  foreign key (project_id, tenant_id) references projects (id, tenant_id),
  foreign key (supplier_id, tenant_id) references suppliers (id, tenant_id),
  foreign key (order_id, tenant_id) references purchase_orders (id, tenant_id)
);

create table hire_logs (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references organizations(id),
  agreement_id uuid not null,
  work_date date not null,
  units numeric(5, 1) not null check (units > 0),
  note text,
  state text not null default 'LOGGED' check (state in ('LOGGED', 'CONFIRMED', 'REJECTED')),
  logged_by uuid not null references identities(id),
  confirmed_by uuid references identities(id),
  created_at timestamptz not null default now(),
  foreign key (agreement_id, tenant_id) references hire_agreements (id, tenant_id)
);
create unique index one_hire_log_per_day on hire_logs (agreement_id, work_date) where state <> 'REJECTED';

create table hire_claims (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  agreement_id uuid not null,
  units numeric(8, 1) not null check (units > 0),
  rate_minor bigint not null check (rate_minor > 0),
  amount_minor bigint not null check (amount_minor > 0),
  invoice_ref text not null check (length(btrim(invoice_ref)) >= 1),
  state text not null default 'SUBMITTED' check (state in ('SUBMITTED', 'APPROVED', 'REJECTED')),
  claimed_by uuid not null references identities(id),
  decided_by uuid references identities(id),
  decision_reason text,
  created_at timestamptz not null default now(),
  unique (id, tenant_id),
  foreign key (agreement_id, tenant_id) references hire_agreements (id, tenant_id)
);

alter table project_costs drop constraint project_costs_source_check;
alter table project_costs add constraint project_costs_source_check check (source in ('payment', 'payroll', 'stock', 'casual', 'hire'));
create unique index one_project_per_hire_claim on project_costs (tenant_id, source_id) where source = 'hire';

alter table hire_agreements enable row level security; alter table hire_agreements force row level security;
alter table hire_logs enable row level security; alter table hire_logs force row level security;
alter table hire_claims enable row level security; alter table hire_claims force row level security;
create policy tenant_isolation on hire_agreements using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
create policy tenant_isolation on hire_logs using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
create policy tenant_isolation on hire_claims using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
grant select on hire_agreements, hire_logs, hire_claims to oasward_app;

-- what an active agreement still holds back from the project budget: its ceiling less what was certified
create function core.hire_committed(p_tenant uuid, p_project uuid) returns bigint
language sql stable security definer set search_path = core, pg_temp
as $$ select coalesce(sum(a.ceiling_minor - coalesce((select sum(c.amount_minor) from hire_claims c where c.agreement_id = a.id and c.tenant_id = a.tenant_id and c.state = 'APPROVED'), 0)), 0)::bigint
        from hire_agreements a where a.tenant_id = p_tenant and a.project_id = p_project and a.state = 'ACTIVE' $$;

create function core.propose_hire(p_tenant uuid, p_actor uuid, p_project uuid, p_supplier uuid, p_order uuid, p_kind text, p_description text, p_unit text, p_rate bigint, p_units numeric, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare p projects; s suppliers; h uuid; ceil bigint;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'hire.propose') then raise exception 'permission_denied: hire.propose'; end if;
  if p_kind not in ('EQUIPMENT', 'SUBCONTRACT') then raise exception 'kind_invalid'; end if;
  if p_rate is null or p_rate < 1 or p_units is null or p_units <= 0 then raise exception 'amount_invalid'; end if;
  select * into p from projects where id = p_project and tenant_id = p_tenant;
  if not found then raise exception 'project_not_found'; end if;
  if p.state <> 'ACTIVE' then raise exception 'project_not_active: this project is %', p.state; end if;
  select * into s from suppliers where id = p_supplier and tenant_id = p_tenant;
  if not found then raise exception 'supplier_not_found'; end if;
  if s.status <> 'verified' then raise exception 'supplier_not_verified: only a verified supplier can be hired'; end if;
  if p_order is not null and not exists (select 1 from purchase_orders where id = p_order and tenant_id = p_tenant and supplier_id = p_supplier) then raise exception 'order_mismatch: that order is not with this supplier'; end if;
  ceil := round(p_rate * p_units)::bigint;
  if ceil < 1 then raise exception 'amount_invalid'; end if;
  insert into hire_agreements (tenant_id, project_id, supplier_id, order_id, kind, description, unit, rate_minor, agreed_units, ceiling_minor, proposed_by)
  values (p_tenant, p_project, p_supplier, p_order, p_kind, btrim(p_description), lower(btrim(p_unit)), p_rate, p_units, ceil, p_actor) returning id into h;
  perform core.log(p_tenant, p_actor, 'hire.proposed', 'project', p_project::text, jsonb_build_object('agreement', h, 'supplier', p_supplier, 'rate', p_rate, 'units', p_units, 'ceiling', ceil), p_correlation);
  return h;
end $$;

create function core.decide_hire(p_tenant uuid, p_actor uuid, p_agreement uuid, p_decision text, p_reason text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare a hire_agreements; p projects;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'hire.decide') then raise exception 'permission_denied: hire.decide'; end if;
  if p_decision not in ('approve', 'reject') then raise exception 'bad_decision'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'reason_required: write why, at least 10 characters'; end if;
  select * into a from hire_agreements where id = p_agreement and tenant_id = p_tenant for update;
  if not found then raise exception 'agreement_not_found'; end if;
  if a.state <> 'PROPOSED' then raise exception 'agreement_out_of_order: this agreement is %', a.state; end if;
  if a.proposed_by = p_actor then raise exception 'separation_of_duties: nobody approves the hire they proposed'; end if;
  if p_decision = 'approve' then
    select * into p from projects where id = a.project_id and tenant_id = p_tenant for update;
    if p.state <> 'ACTIVE' then raise exception 'project_not_active: this project is %', p.state; end if;
    if core.project_spent(p_tenant, a.project_id) + core.hire_committed(p_tenant, a.project_id) + a.ceiling_minor > p.budget_minor then
      raise exception 'over_budget: this hire, with what is already spent and committed, would pass the project budget';
    end if;
  end if;
  update hire_agreements set state = case p_decision when 'approve' then 'ACTIVE' else 'REJECTED' end, decided_by = p_actor, decision_reason = btrim(p_reason) where id = p_agreement;
  perform core.log(p_tenant, p_actor, 'hire.' || p_decision || 'd', 'project', a.project_id::text, jsonb_build_object('agreement', p_agreement, 'ceiling', a.ceiling_minor), p_correlation);
end $$;

create function core.close_hire(p_tenant uuid, p_actor uuid, p_agreement uuid, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare a hire_agreements;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'hire.decide') then raise exception 'permission_denied: hire.decide'; end if;
  select * into a from hire_agreements where id = p_agreement and tenant_id = p_tenant for update;
  if not found then raise exception 'agreement_not_found'; end if;
  if a.state <> 'ACTIVE' then raise exception 'agreement_out_of_order: this agreement is %', a.state; end if;
  if exists (select 1 from hire_claims where agreement_id = p_agreement and tenant_id = p_tenant and state = 'SUBMITTED') then raise exception 'claim_waiting: decide the waiting claim first'; end if;
  update hire_agreements set state = 'CLOSED' where id = p_agreement;
  perform core.log(p_tenant, p_actor, 'hire.closed', 'project', a.project_id::text, jsonb_build_object('agreement', p_agreement), p_correlation);
end $$;

create function core.log_hire_days(p_tenant uuid, p_actor uuid, p_agreement uuid, p_date date, p_units numeric, p_note text, p_correlation text) returns bigint
language plpgsql security definer set search_path = core, pg_temp
as $$
declare a hire_agreements; l bigint;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'hire.log') then raise exception 'permission_denied: hire.log'; end if;
  select * into a from hire_agreements where id = p_agreement and tenant_id = p_tenant for update;
  if not found then raise exception 'agreement_not_found'; end if;
  if a.state <> 'ACTIVE' then raise exception 'agreement_not_active: this agreement is %', a.state; end if;
  if p_date is null or p_date > current_date or p_date < current_date - 30 then raise exception 'date_out_of_range: log a day within the last 30 days, not the future'; end if;
  if p_units is null or p_units <= 0 or (a.unit = 'day' and p_units > 1) then raise exception 'units_invalid: a day is at most 1'; end if;
  begin
    insert into hire_logs (tenant_id, agreement_id, work_date, units, note, logged_by) values (p_tenant, p_agreement, p_date, p_units, nullif(btrim(coalesce(p_note, '')), ''), p_actor) returning id into l;
  exception when unique_violation then
    raise exception 'day_already_logged: that day is already logged for this hire';
  end;
  perform core.log(p_tenant, p_actor, 'hire.days_logged', 'project', a.project_id::text, jsonb_build_object('agreement', p_agreement, 'date', p_date, 'units', p_units), p_correlation);
  return l;
end $$;

create function core.confirm_hire_days(p_tenant uuid, p_actor uuid, p_log bigint, p_decision text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare g hire_logs; a hire_agreements; done numeric;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'hire.confirm') then raise exception 'permission_denied: hire.confirm'; end if;
  if p_decision not in ('confirm', 'reject') then raise exception 'bad_decision'; end if;
  select * into g from hire_logs where id = p_log and tenant_id = p_tenant for update;
  if not found then raise exception 'log_not_found'; end if;
  if g.state <> 'LOGGED' then raise exception 'log_out_of_order: this entry is %', g.state; end if;
  if g.logged_by = p_actor then raise exception 'separation_of_duties: nobody confirms the days they logged'; end if;
  select * into a from hire_agreements where id = g.agreement_id and tenant_id = p_tenant for update;
  if p_decision = 'confirm' then
    select coalesce(sum(units), 0) into done from hire_logs where agreement_id = g.agreement_id and tenant_id = p_tenant and state = 'CONFIRMED';
    if done + g.units > a.agreed_units then raise exception 'beyond_agreed: confirmed units would pass the % agreed', a.agreed_units; end if;
  end if;
  update hire_logs set state = case p_decision when 'confirm' then 'CONFIRMED' else 'REJECTED' end, confirmed_by = p_actor where id = p_log;
  perform core.log(p_tenant, p_actor, 'hire.days_' || p_decision || 'ed', 'project', a.project_id::text, jsonb_build_object('agreement', a.id, 'log', p_log, 'units', g.units), p_correlation);
end $$;

create function core.submit_hire_claim(p_tenant uuid, p_actor uuid, p_agreement uuid, p_units numeric, p_invoice_ref text, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare a hire_agreements; confirmed numeric; claimed numeric; c uuid;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'hire.claim') then raise exception 'permission_denied: hire.claim'; end if;
  select * into a from hire_agreements where id = p_agreement and tenant_id = p_tenant for update;
  if not found then raise exception 'agreement_not_found'; end if;
  if a.state <> 'ACTIVE' then raise exception 'agreement_not_active: this agreement is %', a.state; end if;
  if p_units is null or p_units <= 0 then raise exception 'units_invalid'; end if;
  if length(btrim(coalesce(p_invoice_ref, ''))) < 1 then raise exception 'invoice_ref_required'; end if;
  select coalesce(sum(units), 0) into confirmed from hire_logs where agreement_id = p_agreement and tenant_id = p_tenant and state = 'CONFIRMED';
  select coalesce(sum(units), 0) into claimed from hire_claims where agreement_id = p_agreement and tenant_id = p_tenant and state <> 'REJECTED';
  if p_units > confirmed - claimed then raise exception 'claim_exceeds_confirmed: only % confirmed units are left to claim', confirmed - claimed; end if;
  insert into hire_claims (tenant_id, agreement_id, units, rate_minor, amount_minor, invoice_ref, claimed_by)
  values (p_tenant, p_agreement, p_units, a.rate_minor, round(a.rate_minor * p_units)::bigint, btrim(p_invoice_ref), p_actor) returning id into c;
  perform core.log(p_tenant, p_actor, 'hire.claimed', 'project', a.project_id::text, jsonb_build_object('agreement', a.id, 'claim', c, 'units', p_units), p_correlation);
  return c;
end $$;

create function core.decide_hire_claim(p_tenant uuid, p_actor uuid, p_claim uuid, p_decision text, p_reason text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare c hire_claims; a hire_agreements; p projects;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'hire.certify') then raise exception 'permission_denied: hire.certify'; end if;
  if p_decision not in ('approve', 'reject') then raise exception 'bad_decision'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'reason_required: write why, at least 10 characters'; end if;
  select * into c from hire_claims where id = p_claim and tenant_id = p_tenant for update;
  if not found then raise exception 'claim_not_found'; end if;
  if c.state <> 'SUBMITTED' then raise exception 'claim_out_of_order: this claim is %', c.state; end if;
  if c.claimed_by = p_actor then raise exception 'separation_of_duties: nobody certifies the claim they filed'; end if;
  select * into a from hire_agreements where id = c.agreement_id and tenant_id = p_tenant;
  if p_decision = 'approve' then
    select * into p from projects where id = a.project_id and tenant_id = p_tenant for update;
    if p.state <> 'ACTIVE' then raise exception 'project_not_active: this project is %', p.state; end if;
    if core.project_spent(p_tenant, a.project_id) + c.amount_minor > p.budget_minor then raise exception 'over_budget: this would take the project above its budget'; end if;
    insert into project_costs (tenant_id, project_id, source, source_id, amount_minor, posted_by) values (p_tenant, a.project_id, 'hire', p_claim, c.amount_minor, p_actor);
  end if;
  update hire_claims set state = case p_decision when 'approve' then 'APPROVED' else 'REJECTED' end, decided_by = p_actor, decision_reason = btrim(p_reason) where id = p_claim;
  perform core.log(p_tenant, p_actor, 'hire.claim_' || p_decision || 'd', 'project', a.project_id::text, jsonb_build_object('agreement', a.id, 'claim', p_claim, 'amount', c.amount_minor), p_correlation);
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
   where sh.tenant_id = p_tenant and sh.state <> 'REJECTED' and sh.line_count > h.avg_lines * 2 and sh.line_count >= 6
  union all
  select 'hire_paid_over_certified', 'high', 'hire_agreement', a.id, 'Hire of ' || a.description || ' (' || s.name || '): paid NGN ' || (paid.total / 100) || ' but only NGN ' || (coalesce(cert.total, 0) / 100) || ' of days were confirmed on site and certified'
    from hire_agreements a join suppliers s on s.id = a.supplier_id and s.tenant_id = a.tenant_id
    join lateral (select coalesce(sum(y.amount_minor), 0) as total from payments y where y.tenant_id = a.tenant_id and y.order_id = a.order_id and y.currency = 'NGN' and y.state in ('APPROVED', 'INSTRUCTED', 'SUBMITTED', 'CONFIRMED', 'RECONCILED')) paid on true
    left join lateral (select sum(c.amount_minor) as total from hire_claims c where c.agreement_id = a.id and c.tenant_id = a.tenant_id and c.state = 'APPROVED') cert on true
   where a.tenant_id = p_tenant and a.order_id is not null and paid.total > coalesce(cert.total, 0);
end $$;

create or replace function core.charge_payment(p_tenant uuid, p_actor uuid, p_project uuid, p_payment uuid, p_correlation text) returns void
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
  if exists (select 1 from hire_agreements where tenant_id = p_tenant and order_id = pay.order_id) then raise exception 'hire_covered: this order is a hire agreement; the cost is charged through its certified claims, so it is not counted twice'; end if;
  if core.payment_went_to_stock(p_tenant, p_payment) then raise exception 'goods_in_stock: these goods went on the shelf record; charge the stock requests to the project instead, so the cost is not counted twice'; end if;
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

reset role;
revoke all on function core.hire_committed(uuid, uuid), core.propose_hire(uuid, uuid, uuid, uuid, uuid, text, text, text, bigint, numeric, text), core.decide_hire(uuid, uuid, uuid, text, text, text),
  core.close_hire(uuid, uuid, uuid, text), core.log_hire_days(uuid, uuid, uuid, date, numeric, text, text), core.confirm_hire_days(uuid, uuid, bigint, text, text),
  core.submit_hire_claim(uuid, uuid, uuid, numeric, text, text), core.decide_hire_claim(uuid, uuid, uuid, text, text, text) from public;
grant execute on function core.hire_committed(uuid, uuid), core.propose_hire(uuid, uuid, uuid, uuid, uuid, text, text, text, bigint, numeric, text), core.decide_hire(uuid, uuid, uuid, text, text, text),
  core.close_hire(uuid, uuid, uuid, text), core.log_hire_days(uuid, uuid, uuid, date, numeric, text, text), core.confirm_hire_days(uuid, uuid, bigint, text, text),
  core.submit_hire_claim(uuid, uuid, uuid, numeric, text, text), core.decide_hire_claim(uuid, uuid, uuid, text, text, text) to oasward_app;

-- Oasward core, step 58: the morning view lists every red item in one place.
-- Holds, exception invoices, stock counts that disagree with the book, and fuel that was never confirmed or burns far above the machine's own average.
-- Newest first. Naira at risk when the row has an amount. Read only. Applied to production only with the founder's approval.

set role oasward_core;
set search_path = core, pg_temp;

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

  -- One red list. Newest first. Amount is naira minor units when the row has money; otherwise zero.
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

reset role;

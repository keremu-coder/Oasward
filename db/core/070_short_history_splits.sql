-- Oasward core, step 70: the two harder invoice evasions the measurement still missed, without asking a busy supplier about an ordinary week.
-- A supplier with more than 8 invoices in 180 days is an ongoing account. Three invoices in one week, or two amounts 1 percent apart, is normal there.
-- A supplier with 8 or fewer is not. Two uneven pieces in one day that together reach the approval limit, and two large invoices 1 to 2 percent apart
-- within a week, are questions. This is still a question, not a finding of fraud, and a split hidden inside a long invoice history is still not seen.

set role oasward_core;
set search_path = core, pg_temp;

create or replace function core.supplier_flags(p_tenant uuid, p_actor uuid) returns table (supplier_id uuid, supplier text, flag text, detail text)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
declare lim bigint; lim_txt text;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'audit.read') then raise exception 'permission_denied: audit.read'; end if;
  lim := core.senior_limit(p_tenant);
  lim_txt := to_char(lim / 100, 'FM999,999,999,999,999');
  return query
  select b.supplier_id, b.supplier, b.flag, b.detail from core.supplier_flags_base(p_tenant, p_actor) b
   where b.flag not in ('invoices_split_under_limit', 'near_duplicate_invoice')
      or (select count(*) from invoices i where i.tenant_id = p_tenant and i.supplier_id = b.supplier_id and i.created_at > now() - interval '180 days') <= 8
  union all
  select * from core.supplier_flags_extra(p_tenant, p_actor)
  union all
  select s.id, s.name, 'invoices_split_under_limit'::text,
         '2 invoices within a day, of different sizes, each under NGN ' || lim_txt || ', together NGN ' || ((a.v + b.v) / 100)::bigint
    from suppliers s
    join invoices ia on ia.supplier_id = s.id and ia.tenant_id = s.tenant_id
    join invoices ib on ib.supplier_id = s.id and ib.tenant_id = s.tenant_id and ib.id > ia.id
     and abs(extract(epoch from ib.created_at - ia.created_at)) <= 86400
    cross join lateral (select core.detect_value(p_tenant, ia.amount_minor, ia.currency) as v) a
    cross join lateral (select core.detect_value(p_tenant, ib.amount_minor, ib.currency) as v) b
   where s.tenant_id = p_tenant
     and a.v >= lim * 2 / 5 and a.v < lim and b.v >= lim * 2 / 5 and b.v < lim and a.v + b.v >= lim
     and greatest(a.v, b.v) * 10 >= least(a.v, b.v) * 14
     and (select count(*) from invoices i where i.tenant_id = s.tenant_id and i.supplier_id = s.id and i.created_at > now() - interval '180 days') <= 8
  union all
  select s.id, s.name, 'near_duplicate_invoice'::text, count(*) || ' pair(s) of large invoices within 7 days that differ by 1 to 2 percent'
    from suppliers s
    join invoices a on a.supplier_id = s.id and a.tenant_id = s.tenant_id
    join invoices b on b.supplier_id = s.id and b.tenant_id = s.tenant_id and b.id > a.id and b.currency = a.currency and b.amount_minor <> a.amount_minor
     and abs(b.amount_minor - a.amount_minor) * 100 >= greatest(a.amount_minor, b.amount_minor)
     and abs(b.amount_minor - a.amount_minor) * 50 <= greatest(a.amount_minor, b.amount_minor)
     and abs(extract(epoch from b.created_at - a.created_at)) <= 604800
   where s.tenant_id = p_tenant
     and core.detect_value(p_tenant, a.amount_minor, a.currency) >= lim / 2
     and core.detect_value(p_tenant, b.amount_minor, b.currency) >= lim / 2
     and (select count(*) from invoices i where i.tenant_id = s.tenant_id and i.supplier_id = s.id and i.created_at > now() - interval '180 days') <= 8
   group by s.id, s.name;
end $$;

reset role;

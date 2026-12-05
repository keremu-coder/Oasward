-- Oasward core, step 51: the evasions the measurement harness (db/measure) found are now seen. Same flag names, so nothing else changes.
--   * Sizes are judged by value in the company's currency using the latest confirmed exchange rate (any age; the rate lapses for payments after 14 days,
--     but an old rate is better than ignoring an invoice). An invoice in a foreign currency with no confirmed rate at all still cannot be judged.
--   * invoices_just_under_limit: the band is 80 percent up to the limit (was 90), and the invoices must be within 90 days of each other (a regular big
--     supplier with two invoices months apart is no longer flagged).
--   * invoices_split_under_limit, four shapes: (A) 3 or more within 3 days, each at least a quarter of the limit [as before]; (B) 2 within a day, each at
--     least half the limit and within 5 percent of each other in size; (C) 3 or more within 7 days, each at least a quarter of the limit, sizes within
--     10 percent of each other; (D) 5 or more within 3 days, each at least a tenth of the limit, sizes within 10 percent of each other.
--   * near_duplicate_invoice: less than 0.1 percent apart within 45 days (was 14) for invoices of at least a twentieth of the limit, or less than 1 percent
--     apart within 7 days for invoices of at least a tenth of the limit. Small invoices are left alone: a person's time is better spent where more money is at stake.
-- Still not seen on purpose (see docs/security/fraud-detection-measurement.md): pieces of very different sizes, differences of 1 percent or more,
-- invoices below 80 percent of the limit, and foreign-currency invoices with no confirmed rate. These are questions to a person, not accusations.

set role oasward_core;
set search_path = core, pg_temp;

-- The value of an amount in the company's currency for detection: the latest CONFIRMED rate of any age. Null when there is none.
create function core.detect_value(p_tenant uuid, p_amount bigint, p_currency text) returns bigint
language plpgsql stable security definer set search_path = core, pg_temp
as $$
declare base text; k bigint;
begin
  select base_currency into base from organizations where id = p_tenant;
  if p_currency = base then return p_amount; end if;
  select r.kobo_per_unit into k from fx_rates r join fx_confirmations c on c.rate_id = r.id
   where r.tenant_id = p_tenant and r.currency = p_currency order by r.recorded_at desc, r.id limit 1;
  if k is null then return null; end if;
  return ceil((p_amount::numeric * k) / 100)::bigint;
end $$;
revoke all on function core.detect_value(uuid, bigint, text) from public;

create or replace function core.supplier_flags(p_tenant uuid, p_actor uuid) returns table (supplier_id uuid, supplier text, flag text, detail text)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
declare lim bigint; lim_txt text; lo_txt text;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'audit.read') then raise exception 'permission_denied: audit.read'; end if;
  lim := core.senior_limit(p_tenant);
  lim_txt := to_char(lim / 100, 'FM999,999,999,999,999');
  lo_txt := to_char((lim * 8 / 10) / 100, 'FM999,999,999,999,999');
  return query
  with iv as (select i.id, i.supplier_id, i.created_at, i.amount_minor, i.currency, core.detect_value(p_tenant, i.amount_minor, i.currency) as v from invoices i where i.tenant_id = p_tenant)
  select s.id, s.name, 'account_recently_verified', 'account ending ' || right(a.account_no, 4) || ' verified ' || greatest(0, extract(day from now() - a.verified_at)::int) || ' days ago'
    from suppliers s join supplier_bank_accounts a on a.supplier_id = s.id and a.status = 'verified' where s.tenant_id = p_tenant and a.verified_at > now() - interval '30 days'
  union all
  select s.id, s.name, 'account_changed_before', 'the bank account was replaced ' || count(*) || ' time(s)'
    from suppliers s join supplier_bank_accounts a on a.supplier_id = s.id and a.status = 'superseded' where s.tenant_id = p_tenant group by s.id, s.name
  union all
  select s.id, s.name, 'shared_bank_account', 'account ending ' || right(a.account_no, 4) || ' is also used by ' || o.name
    from suppliers s join supplier_bank_accounts a on a.supplier_id = s.id and a.status <> 'superseded'
    join supplier_bank_accounts b on b.tenant_id = a.tenant_id and b.account_no = a.account_no and b.supplier_id <> a.supplier_id and b.status <> 'superseded'
    join suppliers o on o.id = b.supplier_id where s.tenant_id = p_tenant
  union all
  select s.id, s.name, 'shared_bank_account', 'account ending ' || right(a.account_no, 4) || ' was earlier the account of ' || o.name || ', which has since changed its account'
    from suppliers s join supplier_bank_accounts a on a.supplier_id = s.id and a.status <> 'superseded'
    join supplier_bank_accounts b on b.tenant_id = a.tenant_id and b.account_no = a.account_no and b.supplier_id <> a.supplier_id and b.status = 'superseded'
    join suppliers o on o.id = b.supplier_id where s.tenant_id = p_tenant
      and not exists (select 1 from supplier_bank_accounts c where c.tenant_id = a.tenant_id and c.account_no = a.account_no and c.supplier_id <> a.supplier_id and c.status <> 'superseded')
  union all
  select s.id, s.name, 'declared_link', 'a staff member declared a ' || d.relationship || ' link'
    from suppliers s join interest_declarations d on d.supplier_id = s.id where s.tenant_id = p_tenant and d.relationship <> 'none' and d.declared_at > now() - interval '365 days'
  union all
  select s.id, s.name, 'invoices_just_under_limit', n.c || ' invoices between NGN ' || lo_txt || ' and just under NGN ' || lim_txt || ', the owner-approval limit, within 90 days of each other'
    from suppliers s cross join lateral (select count(*) as c from iv a where a.supplier_id = s.id and a.v >= lim * 8 / 10 and a.v < lim
       and exists (select 1 from iv b where b.supplier_id = a.supplier_id and b.id <> a.id and b.v >= lim * 8 / 10 and b.v < lim and abs(extract(epoch from b.created_at - a.created_at)) <= 7776000)) n
   where s.tenant_id = p_tenant and n.c >= 2
  union all
  select s.id, s.name, 'repeated_invoice_amount', count(*) || ' invoices for exactly NGN ' || (i.amount_minor / 100) || ' (' || to_char((i.amount_minor % 100), 'FM00') || ' kobo)'
    from suppliers s join invoices i on i.supplier_id = s.id where s.tenant_id = p_tenant group by s.id, s.name, i.amount_minor having count(*) >= 2
  union all
  select s.id, s.name, 'orders_without_competition', count(*) || ' orders placed without three quotations'
    from suppliers s join purchase_orders p on p.supplier_id = s.id where s.tenant_id = p_tenant and p.sole_source_reason is not null and p.state <> 'REJECTED' group by s.id, s.name having count(*) >= 2
  union all
  (select distinct on (s.id) s.id, s.name, 'invoices_split_under_limit'::text,
      case when a.n >= 3 and a.total >= lim then a.n || ' invoices within 3 days, each under NGN ' || lim_txt || ', together NGN ' || (a.total / 100)::bigint
           when b.n >= 2 and b.total >= lim and b.hi <= b.lo * 1.05 then b.n || ' invoices within a day, each between half and the whole of NGN ' || lim_txt || ' and close in size, together NGN ' || (b.total / 100)::bigint
           when c.n >= 3 and c.total >= lim and c.hi <= c.lo * 1.1 then c.n || ' invoices within 7 days, each under NGN ' || lim_txt || ' and close in size, together NGN ' || (c.total / 100)::bigint
           else d.n || ' small invoices within 3 days, each under NGN ' || lim_txt || ' and close in size, together NGN ' || (d.total / 100)::bigint end
    from suppliers s join iv i0 on i0.supplier_id = s.id
    cross join lateral (select count(*) as n, sum(j.v) as total from iv j where j.supplier_id = s.id and j.v >= lim / 4 and j.v < lim and j.created_at >= i0.created_at and j.created_at < i0.created_at + interval '3 days') a
    cross join lateral (select count(*) as n, sum(j.v) as total, min(j.v) as lo, max(j.v) as hi from iv j where j.supplier_id = s.id and j.v >= lim / 2 and j.v < lim and j.created_at >= i0.created_at and j.created_at < i0.created_at + interval '1 day') b
    cross join lateral (select count(*) as n, sum(j.v) as total, min(j.v) as lo, max(j.v) as hi from iv j where j.supplier_id = s.id and j.v >= lim / 4 and j.v < lim and j.created_at >= i0.created_at and j.created_at < i0.created_at + interval '7 days') c
    cross join lateral (select count(*) as n, sum(j.v) as total, min(j.v) as lo, max(j.v) as hi from iv j where j.supplier_id = s.id and j.v >= lim / 10 and j.v < lim and j.created_at >= i0.created_at and j.created_at < i0.created_at + interval '3 days') d
   where s.tenant_id = p_tenant and i0.v is not null
     and ((a.n >= 3 and a.total >= lim) or (b.n >= 2 and b.total >= lim and b.hi <= b.lo * 1.05) or (c.n >= 3 and c.total >= lim and c.hi <= c.lo * 1.1) or (d.n >= 5 and d.total >= lim and d.hi <= d.lo * 1.1))
   order by s.id, i0.created_at)
  union all
  select s.id, s.name, 'near_duplicate_invoice'::text, count(*) || ' pair(s) of invoices within 45 days that differ by less than 0.1 percent but are not equal'
    from suppliers s join iv a on a.supplier_id = s.id join iv b on b.supplier_id = a.supplier_id and b.id > a.id and b.currency = a.currency and b.amount_minor <> a.amount_minor
     and abs(b.amount_minor - a.amount_minor) * 1000 < greatest(a.amount_minor, b.amount_minor) and abs(extract(epoch from b.created_at - a.created_at)) <= 3888000
   where s.tenant_id = p_tenant and a.v >= lim / 20 and b.v >= lim / 20 group by s.id, s.name
  union all
  select s.id, s.name, 'near_duplicate_invoice'::text, count(*) || ' pair(s) of invoices within 7 days that differ by less than 1 percent'
    from suppliers s join iv a on a.supplier_id = s.id join iv b on b.supplier_id = a.supplier_id and b.id > a.id and b.currency = a.currency and b.amount_minor <> a.amount_minor
     and abs(b.amount_minor - a.amount_minor) * 1000 >= greatest(a.amount_minor, b.amount_minor) and abs(b.amount_minor - a.amount_minor) * 100 < greatest(a.amount_minor, b.amount_minor)
     and abs(extract(epoch from b.created_at - a.created_at)) <= 604800
   where s.tenant_id = p_tenant and a.v >= lim / 10 and b.v >= lim / 10 group by s.id, s.name;
end $$;

reset role;

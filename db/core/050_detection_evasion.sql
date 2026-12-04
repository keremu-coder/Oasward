-- Oasward core, step 50: one evasion found by the measurement harness (db/measure) is now seen. Same flag name, so nothing else changes.
--   * shared_bank_account: a supplier whose current account was earlier another supplier's account (that supplier has since changed account)
--     is flagged. Before, only two suppliers holding the same account at the same time were seen, so replacing one account hid the link.
--   Tried and NOT shipped: flagging two large invoices inside one day. It caught the two-piece split but more than doubled false alarms on the mid-size
--   background profile (5 to 11 of 60 suppliers), so it waits for real invoice-size data. The numbers are in docs/security/fraud-detection-measurement.md.
-- These are questions to a person, not accusations. db/measure/run.sh shows what each change does to missed fraud and to false alarms.

set role oasward_core;
set search_path = core, pg_temp;

create or replace function core.supplier_flags(p_tenant uuid, p_actor uuid) returns table (supplier_id uuid, supplier text, flag text, detail text)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
declare lim bigint; lim_txt text; lo_txt text;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'audit.read') then raise exception 'permission_denied: audit.read'; end if;
  lim := core.senior_limit(p_tenant);
  lim_txt := to_char(lim / 100, 'FM999,999,999,999,999');
  lo_txt := to_char((lim * 9 / 10) / 100, 'FM999,999,999,999,999');
  return query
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
  select s.id, s.name, 'invoices_just_under_limit', count(*) || ' invoices between NGN ' || lo_txt || ' and just under NGN ' || lim_txt || ', the owner-approval limit'
    from suppliers s join invoices i on i.supplier_id = s.id where s.tenant_id = p_tenant and i.amount_minor >= lim * 9 / 10 and i.amount_minor < lim and i.currency = (select base_currency from organizations where id = p_tenant) group by s.id, s.name having count(*) >= 2
  union all
  select s.id, s.name, 'repeated_invoice_amount', count(*) || ' invoices for exactly NGN ' || (i.amount_minor / 100) || ' (' || to_char((i.amount_minor % 100), 'FM00') || ' kobo)'
    from suppliers s join invoices i on i.supplier_id = s.id where s.tenant_id = p_tenant group by s.id, s.name, i.amount_minor having count(*) >= 2
  union all
  select s.id, s.name, 'orders_without_competition', count(*) || ' orders placed without three quotations'
    from suppliers s join purchase_orders p on p.supplier_id = s.id where s.tenant_id = p_tenant and p.sole_source_reason is not null and p.state <> 'REJECTED' group by s.id, s.name having count(*) >= 2
  union all
  (select distinct on (s.id) s.id, s.name, 'invoices_split_under_limit'::text, w.n || ' invoices within 3 days, each under NGN ' || lim_txt || ', together NGN ' || (w.total / 100)
    from suppliers s join invoices i0 on i0.supplier_id = s.id and i0.tenant_id = s.tenant_id
    cross join lateral (select count(*) as n, sum(j.amount_minor) as total from invoices j
       where j.tenant_id = s.tenant_id and j.supplier_id = s.id and j.currency = (select base_currency from organizations where id = p_tenant)
         and j.amount_minor >= lim / 4 and j.amount_minor < lim and j.created_at >= i0.created_at and j.created_at < i0.created_at + interval '3 days') w
   where s.tenant_id = p_tenant and w.n >= 3 and w.total >= lim order by s.id, w.total desc)
  union all
  select s.id, s.name, 'near_duplicate_invoice'::text, count(*) || ' pair(s) of invoices within 14 days that differ by less than 0.1 percent but are not equal'
    from suppliers s join invoices a on a.supplier_id = s.id and a.tenant_id = s.tenant_id
    join invoices b on b.tenant_id = a.tenant_id and b.supplier_id = a.supplier_id and b.id > a.id and b.currency = a.currency and b.amount_minor <> a.amount_minor
     and abs(b.amount_minor - a.amount_minor) * 1000 < greatest(a.amount_minor, b.amount_minor) and abs(extract(epoch from b.created_at - a.created_at)) <= 1209600
   where s.tenant_id = p_tenant group by s.id, s.name;
end $$;

reset role;

-- 064: wider fraud detection. Measured by db/measure/fraud_eval_wide.sql (see docs/security/fraud-detection-measurement.md).
-- The existing rule sets are kept exactly as they were (renamed to *_base). Two new functions add the rules below, and the public names
-- core.insider_flags and core.supplier_flags now return both sets, with the same columns, so no screen or caller changes.
-- New rules are questions to a person, never verdicts. Every branch that widens an older rule emits only what the older rule did not, so nothing is listed twice.
set role oasward_core;
set search_path = core, pg_temp;

-- Comparable forms: a name with its words sorted, and an identifier with only letters and digits, both lower case.
create function core.name_key(p text) returns text
language sql immutable set search_path = core, pg_temp
as $$ select coalesce(string_agg(t, ' ' order by t), '') from regexp_split_to_table(lower(regexp_replace(coalesce(p, ''), '[^[:alpha:]]+', ' ', 'g')), '\s+') as t where t <> '' $$;

create function core.id_key(p text) returns text
language sql immutable set search_path = core, pg_temp
as $$ select lower(regexp_replace(regexp_replace(coalesce(p, ''), '(^|[^0-9])0+([0-9])', '\1\2', 'g'), '[^[:alnum:]]', '', 'g')) $$;

-- Two names that are probably one person: the same words in any order, one name's words all inside the other (at least two words), or one letter added, dropped or changed inside a word.
create function core.names_close(a text, b text) returns boolean
language plpgsql immutable set search_path = core, pg_temp
as $$
declare ka text := core.name_key(a); kb text := core.name_key(b); ta text[]; tb text[]; la int; lb int; i int := 1;
begin
  if ka = '' or kb = '' then return false; end if;
  if ka = kb then return true; end if;
  ta := string_to_array(ka, ' '); tb := string_to_array(kb, ' ');
  if (array_length(ta, 1) >= 2 and ta <@ tb) or (array_length(tb, 1) >= 2 and tb <@ ta) then return true; end if;
  la := length(ka); lb := length(kb);
  if least(la, lb) < 8 or abs(la - lb) > 1 then return false; end if;
  while i <= least(la, lb) and substr(ka, i, 1) = substr(kb, i, 1) loop i := i + 1; end loop;
  -- A different first letter of a word (Bola and Sola) is usually a different person, not a typing slip.
  if i = 1 or substr(ka, i - 1, 1) = ' ' then return false; end if;
  if la = lb then return substr(ka, i + 1) = substr(kb, i + 1); end if;
  if la > lb then return substr(ka, i + 1) = substr(kb, i); end if;
  return substr(ka, i) = substr(kb, i + 1);
end $$;

alter function core.insider_flags(uuid, uuid) rename to insider_flags_base;
alter function core.supplier_flags(uuid, uuid) rename to supplier_flags_base;

create function core.insider_flags_extra(p_tenant uuid, p_actor uuid) returns table (rule text, severity text, subject_type text, subject_id uuid, detail text)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'audit.read') then raise exception 'permission_denied: audit.read'; end if;
  return query
  -- The same person listed twice: words in any order, a middle name added, or one letter off. Two real people can share a name, so this is a question.
  -- Only names that share at least one word are compared, so a long staff list stays cheap.
  select 'duplicate_worker_name'::text, 'medium'::text, 'worker'::text, w.id, w.name || ' is probably on the staff list twice (also as ' || o.name || ', paid into a different account)'
    from workers w join workers o on o.tenant_id = w.tenant_id and o.id <> w.id and o.state <> 'LEFT'
     and string_to_array(core.name_key(o.name), ' ') && string_to_array(core.name_key(w.name), ' ') and core.names_close(o.name, w.name)
   where w.tenant_id = p_tenant and w.state <> 'LEFT'
  union all
  -- A casual worker paid into the account of someone who left (the older rule covers staff who are still here).
  select 'casual_account_matches', 'high', 'casual_worker', c.id, c.name || ' (casual) is paid into the account (ending ' || core.acct_last4(c.account_number) || ') of ' || w.name || ', who left'
    from casual_workers c join workers w on w.tenant_id = c.tenant_id and w.account_number = c.account_number and w.state = 'LEFT'
   where c.tenant_id = p_tenant and c.state <> 'LEFT'
  union all
  -- A worker paid into the supplier's earlier account, since replaced (the older rule looks only at current accounts).
  select 'worker_paid_to_supplier_account', 'high', 'worker', w.id, w.name || ' is paid into the same bank account (ending ' || core.acct_last4(w.account_number) || ') as supplier ' || sp.name || ', which has since changed its account'
    from workers w join supplier_bank_accounts a on a.tenant_id = w.tenant_id and a.account_no = w.account_number and a.status = 'superseded'
    join suppliers sp on sp.id = a.supplier_id
   where w.tenant_id = p_tenant and w.state <> 'LEFT'
     and not exists (select 1 from supplier_bank_accounts c where c.tenant_id = w.tenant_id and c.account_no = w.account_number and c.status <> 'superseded')
  union all
  -- A crew sheet between one and a half and two times the usual (the older rule starts above two times).
  select 'casual_sheet_spike', 'medium', 'project', sh.project_id, 'The crew sheet of ' || to_char(sh.work_date, 'YYYY-MM-DD') || ' has ' || sh.line_count || ' workers, above the usual ' || round(h.avg_lines) || ' for project ' || pr.code
    from crew_sheets sh join projects pr on pr.id = sh.project_id and pr.tenant_id = sh.tenant_id
    join lateral (select avg(o.line_count) as avg_lines, count(*) as n from (select line_count from crew_sheets o2 where o2.tenant_id = sh.tenant_id and o2.project_id = sh.project_id and o2.id <> sh.id and o2.state <> 'REJECTED' and o2.work_date < sh.work_date order by o2.work_date desc limit 10) o) h on h.n >= 3
   where sh.tenant_id = p_tenant and sh.state <> 'REJECTED' and sh.line_count > h.avg_lines * 1.5 and sh.line_count <= h.avg_lines * 2 and sh.line_count >= 6
  union all
  -- Several payments to a brand-new account, each under the single-payment bar, that together pass it (an account that already had one payment over the bar is covered by the older rule).
  select 'paid_to_new_account', 'medium', 'payment', x.id, x.cur || ' ' || (x.amt / 100) || ' was one of ' || x.cnt || ' payments, together NGN ' || (x.tot / 100) || ', sent within 14 days of the account being verified'
    from (select p.id, p.currency as cur, p.amount_minor as amt, core.naira_value(p_tenant, p.amount_minor, p.currency) as v,
                 sum(core.naira_value(p_tenant, p.amount_minor, p.currency)) over (partition by a.id) as tot, count(*) over (partition by a.id) as cnt,
                 max(core.naira_value(p_tenant, p.amount_minor, p.currency)) over (partition by a.id) as mx
            from payments p join supplier_bank_accounts a on a.id = p.bank_account_id
           where p.tenant_id = p_tenant and p.state in ('CONFIRMED', 'RECONCILED', 'APPROVED') and a.verified_at is not null
             and p.created_at >= a.verified_at and p.created_at < a.verified_at + interval '14 days') x
   where x.cnt >= 2 and x.tot >= 50000000 and coalesce(x.mx, 0) < 50000000
  union all
  -- A declared relative paid in a foreign currency only (the older rule counts naira payments).
  select 'declared_link_paid', 'high', 'supplier', s.id, s.name || ' has a declared ' || d.relationship || ' link to staff and was paid ' || count(*) || ' payment(s) in a foreign currency in the last 90 days'
    from suppliers s join interest_declarations d on d.supplier_id = s.id and d.relationship <> 'none'
    join payments p on p.supplier_id = s.id and p.tenant_id = s.tenant_id and p.state in ('CONFIRMED', 'RECONCILED') and p.currency <> 'NGN' and p.created_at > now() - interval '90 days'
   where s.tenant_id = p_tenant
     and not exists (select 1 from payments n where n.supplier_id = s.id and n.tenant_id = s.tenant_id and n.state in ('CONFIRMED', 'RECONCILED') and n.currency = 'NGN' and n.created_at > now() - interval '90 days')
   group by s.id, s.name, d.relationship
  union all
  -- The same stock item coming up short again and again, each time by a small amount (the older rule needs one count 10 percent short).
  select 'count_short_repeatedly', 'medium', 'stock_item', i.id, i.name || ': ' || count(*) || ' counts in 120 days each at least 4 percent below the books'
    from stock_counts c join stock_items i on i.id = c.item_id and i.tenant_id = c.tenant_id
   where c.tenant_id = p_tenant and c.state <> 'MATCHED' and c.system_qty > 0 and c.counted_qty < c.system_qty and (c.system_qty - c.counted_qty) * 25 >= c.system_qty and c.created_at > now() - interval '120 days'
   group by i.id, i.name having count(*) >= 3
  union all
  -- Goods delivered in full but the seal was broken.
  select 'trip_seal_broken', 'high', 'stock_item', s.item_id, i.name || ': the seal was broken on the trip to ' || t.destination || ' (' || t.received_qty || ' of ' || t.loaded_qty || ' arrived)'
    from trips t join stock_issues s on s.id = t.stock_issue_id and s.tenant_id = t.tenant_id join stock_items i on i.id = s.item_id and i.tenant_id = s.tenant_id
   where t.tenant_id = p_tenant and t.state = 'DELIVERED' and t.seal_intact is false and t.received_qty >= t.loaded_qty
  union all
  -- Several assets with no invoice, each under the single-asset bar, that together pass it, registered by one person within 30 days.
  select 'assets_without_invoice_many', 'medium', 'asset', x.id, x.tag || ' (' || x.description || ') was one of ' || x.cnt || ' assets with no invoice registered by the same person in 30 days, together NGN ' || (x.tot / 100)
    from (select a.id, a.tag, a.description, a.cost_minor, sum(a.cost_minor) over (partition by a.created_by) as tot, count(*) over (partition by a.created_by) as cnt
            from assets a where a.tenant_id = p_tenant and a.invoice_id is null and a.state <> 'DISPOSED' and a.cost_minor is not null and a.created_at > now() - interval '30 days') x
   where x.cnt >= 3 and x.tot >= 100000000 and x.cost_minor < 100000000
  union all
  -- The same heat number on certificates from different suppliers, when it is written differently (the older rule compares it only by case and outer spaces).
  select 'heat_number_reused', 'high', 'stock_item', min(c.item_id::text)::uuid, 'Heat number ' || min(c.heat_no) || ' (written in different ways) appears on certificates for deliveries from ' || count(distinct po.supplier_id) || ' different suppliers'
    from material_certificates c join deliveries d on d.id = c.delivery_id and d.tenant_id = c.tenant_id join purchase_orders po on po.id = d.order_id and po.tenant_id = d.tenant_id
   where c.tenant_id = p_tenant and core.id_key(c.heat_no) <> ''
   group by core.id_key(c.heat_no) having count(distinct po.supplier_id) > 1 and count(distinct lower(btrim(c.heat_no))) > 1;
end $$;

create function core.supplier_flags_extra(p_tenant uuid, p_actor uuid) returns table (supplier_id uuid, supplier text, flag text, detail text)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
declare lim bigint;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'audit.read') then raise exception 'permission_denied: audit.read'; end if;
  lim := core.senior_limit(p_tenant);
  return query
  -- Two suppliers that give the same company registration number or tax number (spelling, spaces and punctuation ignored): one business behind two names.
  (select distinct on (s.id) s.id, s.name, 'supplier_shared_identity'::text, 'gives the same registration or tax number as supplier ' || o.name
    from suppliers s join suppliers o on o.tenant_id = s.tenant_id and o.id <> s.id and o.status <> 'blocked'
     and ((core.id_key(s.registration_no) <> '' and core.id_key(s.registration_no) = core.id_key(o.registration_no)) or (core.id_key(s.tax_id) <> '' and core.id_key(s.tax_id) = core.id_key(o.tax_id)))
   where s.tenant_id = p_tenant and s.status <> 'blocked' order by s.id, o.name)
  union all
  -- Three or more large invoices in 90 days, all within 3 percent of each other, below the band the older just-under-the-limit rule watches (80 to 100 percent of the limit).
  -- Ordinary invoices of this size rarely land this close together (measured on random synthetic suppliers only).
  (select distinct on (s.id) s.id, s.name, 'invoices_clustered_large'::text, g.n || ' invoices within 90 days, each between 60 and 80 percent of the approval limit and within 2 percent of each other'
    from suppliers s
    join lateral (select i0.id as anchor from invoices i0 where i0.supplier_id = s.id and i0.tenant_id = s.tenant_id) a on true
    join invoices ia on ia.id = a.anchor
    cross join lateral (select count(*) as n, min(core.detect_value(p_tenant, j.amount_minor, j.currency)) as lo, max(core.detect_value(p_tenant, j.amount_minor, j.currency)) as hi
                          from invoices j where j.supplier_id = s.id and j.tenant_id = s.tenant_id and j.created_at >= ia.created_at and j.created_at < ia.created_at + interval '90 days'
                           and core.detect_value(p_tenant, j.amount_minor, j.currency) >= lim * 6 / 10 and core.detect_value(p_tenant, j.amount_minor, j.currency) < lim * 8 / 10) g
   where s.tenant_id = p_tenant and g.n >= 3 and g.hi <= g.lo * 1.03 order by s.id)
  union all
  -- The same invoice number sent again with spaces or punctuation changed, to get around the check that refuses an identical number.
  select s.id, s.name, 'duplicate_invoice_number'::text, count(*) || ' pair(s) of invoices whose numbers are the same once spaces and punctuation are ignored'
    from suppliers s join invoices a on a.supplier_id = s.id and a.tenant_id = s.tenant_id join invoices b on b.supplier_id = a.supplier_id and b.tenant_id = a.tenant_id and b.id > a.id and core.id_key(a.invoice_no) = core.id_key(b.invoice_no)
   where s.tenant_id = p_tenant group by s.id, s.name;
end $$;

create function core.insider_flags(p_tenant uuid, p_actor uuid) returns table (rule text, severity text, subject_type text, subject_id uuid, detail text)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  return query select * from core.insider_flags_base(p_tenant, p_actor) union all select * from core.insider_flags_extra(p_tenant, p_actor);
end $$;

create function core.supplier_flags(p_tenant uuid, p_actor uuid) returns table (supplier_id uuid, supplier text, flag text, detail text)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  return query select * from core.supplier_flags_base(p_tenant, p_actor) union all select * from core.supplier_flags_extra(p_tenant, p_actor);
end $$;

reset role;
revoke all on function core.name_key(text), core.id_key(text), core.names_close(text, text), core.insider_flags(uuid, uuid), core.supplier_flags(uuid, uuid), core.insider_flags_base(uuid, uuid), core.supplier_flags_base(uuid, uuid),
  core.insider_flags_extra(uuid, uuid), core.supplier_flags_extra(uuid, uuid) from public;
revoke all on function core.insider_flags_base(uuid, uuid), core.supplier_flags_base(uuid, uuid), core.insider_flags_extra(uuid, uuid), core.supplier_flags_extra(uuid, uuid) from oasward_app;
grant execute on function core.insider_flags(uuid, uuid), core.supplier_flags(uuid, uuid) to oasward_app;

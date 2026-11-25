-- Oasward core, step 34: bank account numbers can be stored encrypted.
-- The app seals each account number with a key held outside the database (OASWARD_ACCOUNT_KEY), separately for each company.
-- The sealed value is the same every time for the same number inside one company, so the database can still see that two people
-- share an account, but it cannot read the number. The last four digits stay readable so screens and flags can say "ending 1234".
-- Old plain 10-digit numbers stay valid until a backfill seals them (db/seal_accounts.mjs). Nothing here changes existing rows.

create or replace function core.acct_last4(a text) returns text language sql immutable set search_path = core, pg_temp as
$$ select case when a like 'v1.%' then split_part(a, '.', 2) else right(a, 4) end $$;

create or replace function core.acct_ok(a text) returns boolean language sql immutable set search_path = core, pg_temp as
$$ select a ~ '^[0-9]{10}$' or a ~ '^v1\.[0-9]{4}\.[A-Za-z0-9_-]{40,80}$' $$;

grant execute on function core.acct_last4(text), core.acct_ok(text) to oasward_app;

alter table core.supplier_bank_accounts drop constraint supplier_bank_accounts_account_no_check, add constraint supplier_bank_accounts_account_no_check check (core.acct_ok(account_no));
alter table core.invoices drop constraint invoices_account_no_check, add constraint invoices_account_no_check check (core.acct_ok(account_no));
alter table core.workers drop constraint workers_account_number_check, add constraint workers_account_number_check check (core.acct_ok(account_number));
alter table core.casual_workers drop constraint casual_workers_account_number_check, add constraint casual_workers_account_number_check check (core.acct_ok(account_number));

CREATE OR REPLACE FUNCTION core.propose_bank_account(p_tenant uuid, p_actor uuid, p_supplier uuid, p_bank text, p_account_no text, p_account_name text, p_correlation text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'core', 'pg_temp'
AS $function$
declare a uuid;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'supplier.propose') then raise exception 'permission_denied: supplier.propose'; end if;
  if not exists (select 1 from suppliers where id = p_supplier and tenant_id = p_tenant and status <> 'blocked') then raise exception 'supplier_not_found'; end if;
  insert into supplier_bank_accounts (tenant_id, supplier_id, bank_name, account_no, account_name, proposed_by) values (p_tenant, p_supplier, p_bank, p_account_no, p_account_name, p_actor) returning id into a;
  perform core.log(p_tenant, p_actor, 'bank_account.proposed', 'bank_account', a::text, jsonb_build_object('supplier', p_supplier, 'last4', core.acct_last4(p_account_no)), p_correlation);
  return a;
end $function$;

CREATE OR REPLACE FUNCTION core.verify_bank_account(p_tenant uuid, p_actor uuid, p_account uuid, p_evidence uuid, p_correlation text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'core', 'pg_temp'
AS $function$
declare a supplier_bank_accounts; e evidence_objects;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'supplier.verify') then raise exception 'permission_denied: supplier.verify'; end if;
  select * into a from supplier_bank_accounts where id = p_account and tenant_id = p_tenant for update;
  if not found then raise exception 'account_not_found'; end if;
  if a.status <> 'proposed' then raise exception 'account_not_proposed: this account is %', a.status; end if;
  if a.proposed_by = p_actor then raise exception 'separation_of_duties: the person who proposed a bank account cannot verify it'; end if;
  select * into e from evidence_objects where id = p_evidence and tenant_id = p_tenant;
  if not found or e.state <> 'ACCEPTED' or e.evidence_type not in ('bank_confirmation', 'independent_confirmation')
     or e.subject_type <> 'supplier_bank_account' or e.subject_ref <> p_account::text then
    raise exception 'independent_evidence_required: accepted bank confirmation for this account is needed';
  end if;
  if e.submitted_by = a.proposed_by then raise exception 'independent_evidence_required: the evidence cannot come from the person who proposed the account'; end if;
  update supplier_bank_accounts set status = 'superseded' where supplier_id = a.supplier_id and status = 'verified';
  update supplier_bank_accounts set status = 'verified', verified_by = p_actor, verification_evidence = p_evidence, verified_at = now() where id = p_account;
  perform core.log(p_tenant, p_actor, 'bank_account.verified', 'bank_account', p_account::text, jsonb_build_object('supplier', a.supplier_id, 'last4', core.acct_last4(a.account_no)), p_correlation, array[p_evidence]);
  perform core.emit(p_tenant, 'bank_account.changed', 'bank-account-' || p_account::text, jsonb_build_object('supplier', a.supplier_id));
end $function$;

CREATE OR REPLACE FUNCTION core.instruct_payment(p_tenant uuid, p_actor uuid, p_payment uuid, p_correlation text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'core', 'pg_temp'
AS $function$
declare p payments; a supplier_bank_accounts;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'payment.instruct') then raise exception 'permission_denied: payment.instruct'; end if;
  select * into p from payments where id = p_payment and tenant_id = p_tenant for update;
  if not found then raise exception 'payment_not_found'; end if;
  if p.state <> 'APPROVED' then raise exception 'payment_out_of_order: this payment is %', p.state; end if;
  if p_actor in (p.requested_by, p.approved_by) then raise exception 'separation_of_duties: the requester and the approver cannot instruct the payment'; end if;
  select * into a from supplier_bank_accounts where id = p.bank_account_id and tenant_id = p_tenant;
  if a.status <> 'verified' then raise exception 'account_changed_since_order: the supplier account is no longer the verified one'; end if;
  update payments set state = 'INSTRUCTED', instructed_by = p_actor, instructed_at = now(), bank_name = a.bank_name, account_no = a.account_no, account_name = a.account_name where id = p_payment;
  perform core.log(p_tenant, p_actor, 'payment.instructed', 'payment', p_payment::text, jsonb_build_object('amount_minor', p.amount_minor, 'last4', core.acct_last4(a.account_no)), p_correlation);
end $function$;

CREATE OR REPLACE FUNCTION core.confirm_payment(p_tenant uuid, p_actor uuid, p_payment uuid, p_amount bigint, p_account_no text, p_correlation text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'core', 'pg_temp'
AS $function$
declare p payments; result text;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'payment.confirm') then raise exception 'permission_denied: payment.confirm'; end if;
  select * into p from payments where id = p_payment and tenant_id = p_tenant for update;
  if not found then raise exception 'payment_not_found'; end if;
  if p.state <> 'SUBMITTED' then raise exception 'payment_out_of_order: this payment is %', p.state; end if;
  if p_actor in (p.requested_by, p.approved_by, p.instructed_by) then raise exception 'separation_of_duties: the requester, approver and instructor cannot confirm the payment'; end if;
  result := case when p_amount = p.amount_minor and p_account_no = p.account_no then 'CONFIRMED' else 'CONFIRMATION_MISMATCH' end;
  update payments set state = result, confirmed_by = p_actor, confirmed_amount_minor = p_amount, confirmed_account_no = p_account_no where id = p_payment;
  perform core.log(p_tenant, p_actor, case when result = 'CONFIRMED' then 'payment.confirmed' else 'payment.confirmation_mismatch' end, 'payment', p_payment::text,
    jsonb_build_object('instructed_minor', p.amount_minor, 'confirmed_minor', p_amount, 'last4_instructed', core.acct_last4(p.account_no), 'last4_confirmed', core.acct_last4(p_account_no)), p_correlation);
  if result = 'CONFIRMATION_MISMATCH' then
    perform core.emit(p_tenant, 'payment.mismatch', 'payment-mismatch-' || p_payment::text, jsonb_build_object('payment', p_payment));
  end if;
  return result;
end $function$;

CREATE OR REPLACE FUNCTION core.supplier_flags(p_tenant uuid, p_actor uuid)
 RETURNS TABLE(supplier_id uuid, supplier text, flag text, detail text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'core', 'pg_temp'
AS $function$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'audit.read') then raise exception 'permission_denied: audit.read'; end if;
  return query
  select s.id, s.name, 'account_recently_verified', 'account ending ' || core.acct_last4(a.account_no) || ' verified ' || greatest(0, extract(day from now() - a.verified_at)::int) || ' days ago'
    from suppliers s join supplier_bank_accounts a on a.supplier_id = s.id and a.status = 'verified' where s.tenant_id = p_tenant and a.verified_at > now() - interval '30 days'
  union all
  select s.id, s.name, 'account_changed_before', 'the bank account was replaced ' || count(*) || ' time(s)'
    from suppliers s join supplier_bank_accounts a on a.supplier_id = s.id and a.status = 'superseded' where s.tenant_id = p_tenant group by s.id, s.name
  union all
  select s.id, s.name, 'shared_bank_account', 'account ending ' || core.acct_last4(a.account_no) || ' is also used by ' || o.name
    from suppliers s join supplier_bank_accounts a on a.supplier_id = s.id and a.status <> 'superseded'
    join supplier_bank_accounts b on b.tenant_id = a.tenant_id and b.account_no = a.account_no and b.supplier_id <> a.supplier_id and b.status <> 'superseded'
    join suppliers o on o.id = b.supplier_id where s.tenant_id = p_tenant
  union all
  select s.id, s.name, 'declared_link', 'a staff member declared a ' || d.relationship || ' link'
    from suppliers s join interest_declarations d on d.supplier_id = s.id where s.tenant_id = p_tenant and d.relationship <> 'none' and d.declared_at > now() - interval '365 days'
  union all
  select s.id, s.name, 'invoices_just_under_limit', count(*) || ' invoices between NGN 900,000 and NGN 999,999.99, just under the owner-approval limit'
    from suppliers s join invoices i on i.supplier_id = s.id where s.tenant_id = p_tenant and i.amount_minor between 90000000 and 99999999 and i.currency = (select base_currency from organizations where id = p_tenant) group by s.id, s.name having count(*) >= 2
  union all
  select s.id, s.name, 'repeated_invoice_amount', count(*) || ' invoices for exactly NGN ' || (i.amount_minor / 100) || ' (' || to_char((i.amount_minor % 100), 'FM00') || ' kobo)'
    from suppliers s join invoices i on i.supplier_id = s.id where s.tenant_id = p_tenant group by s.id, s.name, i.amount_minor having count(*) >= 2
  union all
  select s.id, s.name, 'orders_without_competition', count(*) || ' orders placed without three quotations'
    from suppliers s join purchase_orders p on p.supplier_id = s.id where s.tenant_id = p_tenant and p.sole_source_reason is not null and p.state <> 'REJECTED' group by s.id, s.name having count(*) >= 2;
end $function$;

CREATE OR REPLACE FUNCTION core.insider_flags(p_tenant uuid, p_actor uuid)
 RETURNS TABLE(rule text, severity text, subject_type text, subject_id uuid, detail text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'core', 'pg_temp'
AS $function$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'audit.read') then raise exception 'permission_denied: audit.read'; end if;
  return query
  select 'worker_paid_to_supplier_account'::text, 'high'::text, 'worker'::text, w.id, w.name || ' is paid into the same bank account (ending ' || core.acct_last4(w.account_number) || ') as supplier ' || s.name
    from workers w join supplier_bank_accounts a on a.tenant_id = w.tenant_id and a.account_no = w.account_number and a.status <> 'superseded'
    join suppliers s on s.id = a.supplier_id where w.tenant_id = p_tenant and w.state <> 'LEFT'
  union all
  select 'paid_after_leaving', 'high', 'worker', w.id, w.name || ' left on ' || to_char(w.left_at, 'YYYY-MM-DD') || ' but is in the ' || r.month || ' payroll'
    from workers w join payroll_lines l on l.worker_id = w.id and l.tenant_id = w.tenant_id
    join payroll_runs r on r.id = l.run_id and r.tenant_id = l.tenant_id and r.state <> 'REJECTED'
   where w.tenant_id = p_tenant and w.state = 'LEFT' and w.left_at is not null and r.month > to_char(w.left_at, 'YYYY-MM')
  union all
  select 'leaver_account_reused', 'medium', 'worker', n.id, n.name || ' is paid into the account (ending ' || core.acct_last4(n.account_number) || ') of ' || o.name || ', who left'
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
  select 'casual_account_matches', 'high', 'casual_worker', c.id, c.name || ' (casual) is paid into the account (ending ' || core.acct_last4(c.account_number) || ') of ' || x.who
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
end $function$;

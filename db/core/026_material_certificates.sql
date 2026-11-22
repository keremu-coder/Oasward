-- Oasward core, step 26: material certificates for steel and pipe. (Pitch track P3.)
-- A mill certificate (heat or batch number) is recorded against a delivery that is already on the shelf record, with accepted evidence of the document
-- from someone other than the recorder. Stock items can be marked "certificate required"; then no issue is handed out until certificates covering its
-- full quantity are attached, and one certificate can never back more material than it covered. Where material went is then traceable from the
-- certificate to the issue to the job. One finding: the same heat number on certificates from different suppliers.

set role oasward_core;
set search_path = core, pg_temp;

insert into role_permissions (role, permission) values ('owner', 'stock.certificate'), ('storekeeper', 'stock.certificate'), ('procurement', 'stock.certificate');

alter table stock_items add column certificate_required boolean not null default false;

create table material_certificates (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  item_id uuid not null,
  delivery_id uuid not null,
  cert_no text not null check (length(btrim(cert_no)) >= 2),
  heat_no text not null check (length(btrim(heat_no)) >= 2),
  mill text not null default '',
  quantity int not null check (quantity > 0),
  evidence_id uuid not null,
  recorded_by uuid not null references identities(id),
  recorded_at timestamptz not null default now(),
  unique (id, tenant_id),
  foreign key (item_id, tenant_id) references stock_items (id, tenant_id),
  foreign key (delivery_id, tenant_id) references deliveries (id, tenant_id)
);
create unique index material_certificates_no on material_certificates (tenant_id, lower(btrim(cert_no)));
create table issue_certificates (
  tenant_id uuid not null references organizations(id),
  issue_id uuid not null,
  certificate_id uuid not null,
  quantity int not null check (quantity > 0),
  attached_by uuid not null references identities(id),
  attached_at timestamptz not null default now(),
  primary key (issue_id, certificate_id),
  foreign key (certificate_id, tenant_id) references material_certificates (id, tenant_id)
);
create trigger material_certificates_no_change before update or delete on material_certificates for each row execute function core.refuse_change();
create trigger issue_certificates_no_change before update or delete on issue_certificates for each row execute function core.refuse_change();
alter table material_certificates enable row level security; alter table material_certificates force row level security;
alter table issue_certificates enable row level security; alter table issue_certificates force row level security;
create policy tenant_isolation on material_certificates using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
create policy tenant_isolation on issue_certificates using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
grant select on material_certificates, issue_certificates to oasward_app;

create function core.set_certificate_required(p_tenant uuid, p_actor uuid, p_item uuid, p_required boolean, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'stock.item') then raise exception 'permission_denied: stock.item'; end if;
  update stock_items set certificate_required = coalesce(p_required, false) where id = p_item and tenant_id = p_tenant;
  if not found then raise exception 'item_not_found'; end if;
  perform core.log(p_tenant, p_actor, 'stock.certificate_required', 'stock_item', p_item::text, jsonb_build_object('required', coalesce(p_required, false)), p_correlation);
end $$;

create function core.record_material_certificate(p_tenant uuid, p_actor uuid, p_item uuid, p_delivery uuid, p_cert_no text, p_heat_no text, p_mill text, p_qty int, p_evidence uuid, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare e evidence_objects; rcv int; have int; c uuid;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'stock.certificate') then raise exception 'permission_denied: stock.certificate'; end if;
  if length(btrim(coalesce(p_cert_no, ''))) < 2 or length(btrim(coalesce(p_heat_no, ''))) < 2 then raise exception 'certificate_details_required: write the certificate and heat numbers'; end if;
  if p_qty is null or p_qty < 1 then raise exception 'quantity_invalid'; end if;
  perform 1 from stock_items where id = p_item and tenant_id = p_tenant for update;
  if not found then raise exception 'item_not_found'; end if;
  select quantity into rcv from stock_moves where tenant_id = p_tenant and item_id = p_item and kind = 'receipt' and ref = 'delivery:' || p_delivery::text;
  if not found then raise exception 'not_on_shelf: this delivery is not on the shelf record for this item'; end if;
  select * into e from evidence_objects where id = p_evidence and tenant_id = p_tenant;
  if not found or e.state <> 'ACCEPTED' or e.evidence_type <> 'external_document' or e.subject_type <> 'delivery' or e.subject_ref <> p_delivery::text then
    raise exception 'certificate_evidence_required: attach the accepted document for this delivery';
  end if;
  if e.submitted_by = p_actor then raise exception 'separation_of_duties: the person who records the certificate cannot also be the one who supplied the document'; end if;
  select coalesce(sum(quantity), 0) into have from material_certificates where tenant_id = p_tenant and delivery_id = p_delivery;
  if have + p_qty > rcv then raise exception 'certificates_exceed_delivery: only % of % received is not yet covered', rcv - have, rcv; end if;
  begin
    insert into material_certificates (tenant_id, item_id, delivery_id, cert_no, heat_no, mill, quantity, evidence_id, recorded_by)
    values (p_tenant, p_item, p_delivery, btrim(p_cert_no), btrim(p_heat_no), btrim(coalesce(p_mill, '')), p_qty, p_evidence, p_actor) returning id into c;
  exception when unique_violation then
    raise exception 'certificate_already_recorded: this certificate number is already on record';
  end;
  perform core.log(p_tenant, p_actor, 'stock.certificate_recorded', 'stock_item', p_item::text, jsonb_build_object('certificate', c, 'cert_no', btrim(p_cert_no), 'heat_no', btrim(p_heat_no), 'quantity', p_qty, 'delivery', p_delivery), p_correlation, array[p_evidence]);
  return c;
end $$;

create function core.attach_issue_certificate(p_tenant uuid, p_actor uuid, p_issue uuid, p_cert uuid, p_qty int, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare s stock_issues; c material_certificates; used int; mine int;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'stock.issue') then raise exception 'permission_denied: stock.issue'; end if;
  if p_qty is null or p_qty < 1 then raise exception 'quantity_invalid'; end if;
  select * into s from stock_issues where id = p_issue and tenant_id = p_tenant for update;
  if not found then raise exception 'issue_not_found'; end if;
  if s.state <> 'APPROVED' then raise exception 'issue_out_of_order: certificates are attached while the request is approved and not yet handed out; this one is %', s.state; end if;
  if p_actor in (s.requested_by, s.approved_by) then raise exception 'separation_of_duties: the person who hands out stock is not the one who asked for it or approved it'; end if;
  select * into c from material_certificates where id = p_cert and tenant_id = p_tenant for update;
  if not found then raise exception 'certificate_not_found'; end if;
  if c.item_id <> s.item_id then raise exception 'wrong_material: this certificate is for a different item'; end if;
  select coalesce(sum(quantity), 0) into mine from issue_certificates where tenant_id = p_tenant and issue_id = p_issue;
  if mine + p_qty > s.quantity then raise exception 'more_than_issued: this request is only for % and % is already covered', s.quantity, mine; end if;
  select coalesce(sum(quantity), 0) into used from issue_certificates where tenant_id = p_tenant and certificate_id = p_cert;
  if used + p_qty > c.quantity then raise exception 'certificate_exceeded: only % is left on this certificate', c.quantity - used; end if;
  begin
    insert into issue_certificates (tenant_id, issue_id, certificate_id, quantity, attached_by) values (p_tenant, p_issue, p_cert, p_qty, p_actor);
  exception when unique_violation then
    raise exception 'already_attached: this certificate is already attached to this request';
  end;
  perform core.log(p_tenant, p_actor, 'stock.certificate_attached', 'stock_issue', p_issue::text, jsonb_build_object('certificate', p_cert, 'quantity', p_qty), p_correlation);
end $$;

create or replace function core.issue_stock(p_tenant uuid, p_actor uuid, p_issue uuid, p_correlation text) returns int
language plpgsql security definer set search_path = core, pg_temp
as $$
declare s stock_issues; bal int; need boolean; got bigint;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'stock.issue') then raise exception 'permission_denied: stock.issue'; end if;
  select * into s from stock_issues where id = p_issue and tenant_id = p_tenant for update;
  if not found then raise exception 'issue_not_found'; end if;
  if s.state <> 'APPROVED' then raise exception 'issue_out_of_order: this request is %', s.state; end if;
  if p_actor in (s.requested_by, s.approved_by) then raise exception 'separation_of_duties: the person who hands out stock is not the one who asked for it or approved it'; end if;
  select certificate_required into need from stock_items where id = s.item_id and tenant_id = p_tenant for update;
  if need then
    select coalesce(sum(quantity), 0) into got from issue_certificates where issue_id = p_issue and tenant_id = p_tenant;
    if got <> s.quantity then raise exception 'certificate_required: attach mill certificates covering the full quantity (% of % attached)', got, s.quantity; end if;
  end if;
  bal := core.stock_balance(p_tenant, s.item_id);
  if bal < s.quantity then raise exception 'insufficient_stock: only % in stock', bal; end if;
  insert into stock_moves (tenant_id, item_id, quantity, kind, ref, posted_by) values (p_tenant, s.item_id, -s.quantity, 'issue', 'issue:' || p_issue::text, p_actor);
  update stock_issues set state = 'ISSUED', issued_by = p_actor where id = p_issue;
  perform core.log(p_tenant, p_actor, 'stock.issued', 'stock_issue', p_issue::text, jsonb_build_object('item', s.item_id, 'quantity', s.quantity), p_correlation);
  return bal - s.quantity;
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
   where c.tenant_id = p_tenant group by lower(btrim(c.heat_no)) having count(distinct po.supplier_id) > 1;
end $$;

reset role;
revoke all on function core.set_certificate_required(uuid, uuid, uuid, boolean, text), core.record_material_certificate(uuid, uuid, uuid, uuid, text, text, text, int, uuid, text), core.attach_issue_certificate(uuid, uuid, uuid, uuid, int, text) from public;
grant execute on function core.set_certificate_required(uuid, uuid, uuid, boolean, text), core.record_material_certificate(uuid, uuid, uuid, uuid, text, text, text, int, uuid, text), core.attach_issue_certificate(uuid, uuid, uuid, uuid, int, text) to oasward_app;

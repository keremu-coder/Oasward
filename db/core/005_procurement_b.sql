-- Oasward core, step 5 (Phase 2, part B): the middle of procurement.
-- Delivery authorization, gate entry, independent quantity verification, goods receipt with inventory posting,
-- invoice submission and the three-way match (order, goods actually received, invoice).
-- One delivery per order for now (partial deliveries are a later step). Every step is a different person.

set role oasward_core;
set search_path = core, pg_temp;

insert into role_permissions (role, permission) values
  ('procurement', 'delivery.authorize'), ('director', 'delivery.authorize'), ('owner', 'delivery.authorize'),
  ('storekeeper', 'gate.record'), ('employee', 'gate.record'),
  ('auditor', 'quantity.verify'), ('director', 'quantity.verify'), ('finance', 'quantity.verify'),
  ('storekeeper', 'goods.receive'),
  ('finance', 'invoice.submit'), ('procurement', 'invoice.submit'),
  ('finance', 'invoice.match'), ('auditor', 'invoice.match'), ('system', 'invoice.match');

create table deliveries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  order_id uuid not null,
  expected_qty int not null check (expected_qty > 0),
  expected_on date not null,
  carrier text not null default '',
  authorized_by uuid not null references identities(id),
  state text not null default 'AUTHORIZED' check (state in ('AUTHORIZED', 'ARRIVED', 'VERIFIED', 'RECEIVED')),
  gate_recorded_by uuid references identities(id),
  gate_at timestamptz,
  gate_vehicle text,
  verified_by uuid references identities(id),
  verified_qty int check (verified_qty >= 0),
  verification_evidence uuid references evidence_objects(id),
  received_by uuid references identities(id),
  received_qty int check (received_qty >= 0),
  discrepancy_reason text,
  created_at timestamptz not null default now(),
  foreign key (order_id, tenant_id) references purchase_orders (id, tenant_id),
  unique (order_id),
  unique (id, tenant_id)
);

create table inventory_movements (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references organizations(id),
  delivery_id uuid not null,
  order_id uuid not null,
  quantity int not null check (quantity >= 0),
  posted_by uuid not null references identities(id),
  posted_at timestamptz not null default now(),
  foreign key (delivery_id, tenant_id) references deliveries (id, tenant_id),
  unique (delivery_id)
);

create table invoices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  order_id uuid not null,
  supplier_id uuid not null,
  invoice_no text not null check (length(btrim(invoice_no)) >= 1),
  quantity int not null check (quantity > 0),
  amount_minor bigint not null check (amount_minor > 0),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  account_no text not null check (account_no ~ '^[0-9]{10}$'),
  evidence_id uuid not null references evidence_objects(id),
  submitted_by uuid not null references identities(id),
  state text not null default 'SUBMITTED' check (state in ('SUBMITTED', 'MATCHED', 'EXCEPTION')),
  created_at timestamptz not null default now(),
  foreign key (order_id, tenant_id) references purchase_orders (id, tenant_id),
  foreign key (supplier_id, tenant_id) references suppliers (id, tenant_id),
  unique (tenant_id, supplier_id, invoice_no),
  unique (id, tenant_id)
);

create table invoice_matches (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references organizations(id),
  invoice_id uuid not null,
  matched boolean not null,
  reasons text[] not null default '{}',
  run_by uuid not null references identities(id),
  run_at timestamptz not null default now(),
  foreign key (invoice_id, tenant_id) references invoices (id, tenant_id),
  unique (invoice_id)
);

create trigger deliveries_no_delete before delete on deliveries for each row execute function core.refuse_change();
create trigger inventory_no_change before update or delete on inventory_movements for each row execute function core.refuse_change();
create trigger invoices_no_delete before delete on invoices for each row execute function core.refuse_change();
create trigger matches_no_change before update or delete on invoice_matches for each row execute function core.refuse_change();

-- Delivery facts never change, and the steps only move forward, in order.
create function core.delivery_guard() returns trigger language plpgsql as $$
begin
  if (new.id, new.tenant_id, new.order_id, new.expected_qty, new.expected_on, new.authorized_by, new.created_at)
     is distinct from (old.id, old.tenant_id, old.order_id, old.expected_qty, old.expected_on, old.authorized_by, old.created_at) then
    raise exception 'delivery_immutable: the facts of a delivery cannot be changed';
  end if;
  if new.state is distinct from old.state and not
     ((old.state = 'AUTHORIZED' and new.state = 'ARRIVED') or (old.state = 'ARRIVED' and new.state = 'VERIFIED') or (old.state = 'VERIFIED' and new.state = 'RECEIVED')) then
    raise exception 'delivery_out_of_order: % cannot become %', old.state, new.state;
  end if;
  if old.state <> 'AUTHORIZED' and new.gate_recorded_by is distinct from old.gate_recorded_by then raise exception 'delivery_immutable: gate entry is fixed'; end if;
  if old.state in ('VERIFIED', 'RECEIVED') and (new.verified_by, new.verified_qty) is distinct from (old.verified_by, old.verified_qty) then raise exception 'delivery_immutable: verification is fixed'; end if;
  return new;
end $$;
create trigger delivery_facts_guard before update on deliveries for each row execute function core.delivery_guard();

create function core.authorize_delivery(p_tenant uuid, p_actor uuid, p_order uuid, p_qty int, p_expected_on date, p_carrier text, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare d uuid; po purchase_orders;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'delivery.authorize') then raise exception 'permission_denied: delivery.authorize'; end if;
  select * into po from purchase_orders where id = p_order and tenant_id = p_tenant for update;
  if not found or po.state <> 'APPROVED' then raise exception 'order_not_approved: only an approved order can be delivered'; end if;
  if po.created_by = p_actor then raise exception 'separation_of_duties: the person who created the order cannot authorize its delivery'; end if;
  insert into deliveries (tenant_id, order_id, expected_qty, expected_on, carrier, authorized_by) values (p_tenant, p_order, p_qty, p_expected_on, coalesce(p_carrier, ''), p_actor) returning id into d;
  perform core.log(p_tenant, p_actor, 'delivery.authorized', 'delivery', d::text, jsonb_build_object('order', p_order, 'qty', p_qty), p_correlation);
  return d;
end $$;

create function core.record_gate_entry(p_tenant uuid, p_actor uuid, p_delivery uuid, p_vehicle text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare d deliveries;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'gate.record') then raise exception 'permission_denied: gate.record'; end if;
  select * into d from deliveries where id = p_delivery and tenant_id = p_tenant for update;
  if not found then raise exception 'delivery_not_found'; end if;
  if d.state <> 'AUTHORIZED' then raise exception 'delivery_out_of_order: this delivery is %', d.state; end if;
  if d.authorized_by = p_actor then raise exception 'separation_of_duties: the person who authorized a delivery cannot record its arrival'; end if;
  if length(btrim(coalesce(p_vehicle, ''))) < 3 then raise exception 'vehicle_required: record the vehicle or waybill'; end if;
  update deliveries set state = 'ARRIVED', gate_recorded_by = p_actor, gate_at = now(), gate_vehicle = p_vehicle where id = p_delivery;
  perform core.log(p_tenant, p_actor, 'delivery.arrived', 'delivery', p_delivery::text, jsonb_build_object('vehicle', p_vehicle), p_correlation);
end $$;

-- The count that matters is made by someone who did not record the arrival, backed by accepted evidence from someone else.
create function core.verify_quantity(p_tenant uuid, p_actor uuid, p_delivery uuid, p_qty int, p_evidence uuid, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare d deliveries; e evidence_objects;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'quantity.verify') then raise exception 'permission_denied: quantity.verify'; end if;
  select * into d from deliveries where id = p_delivery and tenant_id = p_tenant for update;
  if not found then raise exception 'delivery_not_found'; end if;
  if d.state <> 'ARRIVED' then raise exception 'delivery_out_of_order: this delivery is %', d.state; end if;
  if d.gate_recorded_by = p_actor then raise exception 'separation_of_duties: the person who recorded the arrival cannot verify the quantity'; end if;
  if d.authorized_by = p_actor then raise exception 'separation_of_duties: the person who authorized the delivery cannot verify the quantity'; end if;
  select * into e from evidence_objects where id = p_evidence and tenant_id = p_tenant;
  if not found or e.state <> 'ACCEPTED' or e.evidence_type not in ('physical_measurement', 'inspection') or e.subject_type <> 'delivery' or e.subject_ref <> p_delivery::text then
    raise exception 'independent_evidence_required: accepted count or inspection evidence for this delivery is needed';
  end if;
  if e.submitted_by in (d.gate_recorded_by, d.authorized_by) then raise exception 'independent_evidence_required: the evidence cannot come from the gate or the authorizer'; end if;
  update deliveries set state = 'VERIFIED', verified_by = p_actor, verified_qty = p_qty, verification_evidence = p_evidence where id = p_delivery;
  perform core.log(p_tenant, p_actor, 'delivery.quantity_verified', 'delivery', p_delivery::text, jsonb_build_object('qty', p_qty, 'expected', d.expected_qty), p_correlation, array[p_evidence]);
end $$;

-- The store receives what it counted. A difference from the independent count needs a written reason; stock is posted at the independent count.
create function core.receive_goods(p_tenant uuid, p_actor uuid, p_delivery uuid, p_qty int, p_reason text, p_correlation text) returns int
language plpgsql security definer set search_path = core, pg_temp
as $$
declare d deliveries; po purchase_orders; r requisitions;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'goods.receive') then raise exception 'permission_denied: goods.receive'; end if;
  select * into d from deliveries where id = p_delivery and tenant_id = p_tenant for update;
  if not found then raise exception 'delivery_not_found'; end if;
  if d.state <> 'VERIFIED' then raise exception 'delivery_out_of_order: this delivery is %', d.state; end if;
  select * into po from purchase_orders where id = d.order_id and tenant_id = p_tenant for update;
  select * into r from requisitions where id = po.requisition_id and tenant_id = p_tenant;
  if p_actor in (d.verified_by, d.gate_recorded_by, d.authorized_by, po.created_by, r.requested_by) then
    raise exception 'separation_of_duties: the receiver must be someone who took no other step on this purchase';
  end if;
  if p_qty <> d.verified_qty and length(btrim(coalesce(p_reason, ''))) < 10 then
    raise exception 'discrepancy_reason_required: the store count % differs from the verified count %', p_qty, d.verified_qty;
  end if;
  update deliveries set state = 'RECEIVED', received_by = p_actor, received_qty = p_qty, discrepancy_reason = nullif(btrim(coalesce(p_reason, '')), '') where id = p_delivery;
  insert into inventory_movements (tenant_id, delivery_id, order_id, quantity, posted_by) values (p_tenant, p_delivery, d.order_id, d.verified_qty, p_actor);
  update purchase_orders set state = 'RECEIVED' where id = d.order_id;
  perform core.log(p_tenant, p_actor, 'goods.received', 'delivery', p_delivery::text, jsonb_build_object('store_qty', p_qty, 'verified_qty', d.verified_qty, 'expected', d.expected_qty, 'discrepancy', p_qty <> d.verified_qty), p_correlation);
  return d.verified_qty;
end $$;

create function core.submit_invoice(p_tenant uuid, p_actor uuid, p_order uuid, p_invoice_no text, p_qty int, p_amount bigint, p_currency text, p_account_no text, p_evidence uuid, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare i uuid; po purchase_orders; d deliveries; e evidence_objects;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'invoice.submit') then raise exception 'permission_denied: invoice.submit'; end if;
  select * into po from purchase_orders where id = p_order and tenant_id = p_tenant;
  if not found then raise exception 'order_not_found'; end if;
  if po.currency <> p_currency then raise exception 'currency_mismatch'; end if;
  select * into d from deliveries where order_id = p_order and tenant_id = p_tenant;
  if d.received_by = p_actor then raise exception 'separation_of_duties: the receiver cannot submit the invoice'; end if;
  if po.created_by = p_actor then raise exception 'separation_of_duties: the person who created the order cannot submit its invoice'; end if;
  select * into e from evidence_objects where id = p_evidence and tenant_id = p_tenant;
  if not found or e.evidence_type <> 'external_document' or e.state = 'REJECTED' then raise exception 'invoice_document_required: attach the supplier invoice as an external document'; end if;
  insert into invoices (tenant_id, order_id, supplier_id, invoice_no, quantity, amount_minor, currency, account_no, evidence_id, submitted_by)
  values (p_tenant, p_order, po.supplier_id, btrim(p_invoice_no), p_qty, p_amount, p_currency, p_account_no, p_evidence, p_actor) returning id into i;
  perform core.log(p_tenant, p_actor, 'invoice.submitted', 'invoice', i::text, jsonb_build_object('order', p_order, 'amount_minor', p_amount, 'qty', p_qty), p_correlation, array[p_evidence]);
  return i;
end $$;

-- Compares order, goods actually posted to stock, and invoice. Every difference is recorded as a reason. Nothing passes on a guess.
create function core.match_invoice(p_tenant uuid, p_actor uuid, p_invoice uuid, p_correlation text) returns text
language plpgsql security definer set search_path = core, pg_temp
as $$
declare i invoices; po purchase_orders; d deliveries; acct supplier_bank_accounts; reasons text[] := '{}'; posted int; result text;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'invoice.match') then raise exception 'permission_denied: invoice.match'; end if;
  select * into i from invoices where id = p_invoice and tenant_id = p_tenant for update;
  if not found then raise exception 'invoice_not_found'; end if;
  if i.state <> 'SUBMITTED' then raise exception 'invoice_already_matched: this invoice is %', i.state; end if;
  if i.submitted_by = p_actor then raise exception 'separation_of_duties: nobody matches the invoice they submitted'; end if;
  select * into po from purchase_orders where id = i.order_id and tenant_id = p_tenant;
  select * into d from deliveries where order_id = i.order_id and tenant_id = p_tenant;
  select * into acct from supplier_bank_accounts where id = po.bank_account_id and tenant_id = p_tenant;
  if d.id is null or d.state <> 'RECEIVED' then reasons := reasons || 'goods_not_received'::text; end if;
  select coalesce(sum(quantity), 0) into posted from inventory_movements where order_id = i.order_id and tenant_id = p_tenant;
  if i.quantity > posted then reasons := reasons || 'invoiced_quantity_above_received'::text; end if;
  if d.id is not null and i.quantity > d.expected_qty then reasons := reasons || 'invoiced_quantity_above_ordered'::text; end if;
  if d.id is not null and (i.amount_minor::numeric * d.expected_qty) > (po.amount_minor::numeric * i.quantity) then reasons := reasons || 'invoiced_price_above_order'::text; end if;
  if i.amount_minor > po.amount_minor then reasons := reasons || 'invoiced_amount_above_order'::text; end if;
  if i.account_no <> acct.account_no or acct.status <> 'verified' then reasons := reasons || 'account_differs_from_verified_account'::text; end if;
  result := case when cardinality(reasons) = 0 then 'MATCHED' else 'EXCEPTION' end;
  insert into invoice_matches (tenant_id, invoice_id, matched, reasons, run_by) values (p_tenant, p_invoice, result = 'MATCHED', reasons, p_actor);
  update invoices set state = result where id = p_invoice;
  perform core.log(p_tenant, p_actor, 'invoice.' || lower(result), 'invoice', p_invoice::text, jsonb_build_object('reasons', reasons), p_correlation);
  perform core.emit(p_tenant, 'invoice.matched', 'invoice-match-' || p_invoice::text, jsonb_build_object('invoice', p_invoice, 'result', result));
  return result;
end $$;

do $$
declare t text;
begin
  foreach t in array array['deliveries', 'inventory_movements', 'invoices', 'invoice_matches'] loop
    execute format('alter table core.%I enable row level security', t);
    execute format('alter table core.%I force row level security', t);
    execute format('create policy tenant_isolation on core.%I using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant())', t);
  end loop;
end $$;

reset role;
revoke all on all tables in schema core from public, oasward_app, oasward_auth;
revoke all on function core.authorize_delivery(uuid, uuid, uuid, int, date, text, text), core.record_gate_entry(uuid, uuid, uuid, text, text),
  core.verify_quantity(uuid, uuid, uuid, int, uuid, text), core.receive_goods(uuid, uuid, uuid, int, text, text),
  core.submit_invoice(uuid, uuid, uuid, text, int, bigint, text, text, uuid, text), core.match_invoice(uuid, uuid, uuid, text) from public;
grant execute on function core.authorize_delivery(uuid, uuid, uuid, int, date, text, text), core.record_gate_entry(uuid, uuid, uuid, text, text),
  core.verify_quantity(uuid, uuid, uuid, int, uuid, text), core.receive_goods(uuid, uuid, uuid, int, text, text),
  core.submit_invoice(uuid, uuid, uuid, text, int, bigint, text, text, uuid, text), core.match_invoice(uuid, uuid, uuid, text) to oasward_app;
grant select on core.organizations, core.legal_entities, core.memberships, core.owner_authorities, core.critical_holds, core.hold_decisions,
  core.evidence_objects, core.evidence_custody, core.audit_events, core.audit_checkpoints, core.outbox_events, core.identities,
  core.budgets, core.suppliers, core.supplier_bank_accounts, core.requisitions, core.quotations, core.purchase_orders,
  core.deliveries, core.inventory_movements, core.invoices, core.invoice_matches to oasward_app;

-- Oasward core, step 4 (Phase 2, part A): the front half of procurement.
-- Budget, supplier and bank-account verification, conflict-of-interest screening, requisition, quotations,
-- and purchase-order approval. Every critical step is split between different people and enforced here,
-- not in the interface: the person who asks is not the person who approves, the person who proposes a supplier
-- or a bank account is not the person who verifies it, and nobody buys from a supplier they have a conflict with.
-- Money is whole minor units (kobo). Every change is audited in the company's chain.

set role oasward_core;
set search_path = core, pg_temp;

insert into role_permissions (role, permission) values
  ('owner', 'budget.manage'), ('finance', 'budget.manage'),
  ('owner', 'requisition.approve'), ('director', 'requisition.approve'), ('finance', 'requisition.approve'),
  ('owner', 'requisition.create'), ('director', 'requisition.create'), ('finance', 'requisition.create'), ('procurement', 'requisition.create'),
  ('storekeeper', 'requisition.create'), ('employee', 'requisition.create'),
  ('procurement', 'supplier.propose'), ('finance', 'supplier.propose'),
  ('owner', 'supplier.verify'), ('director', 'supplier.verify'), ('finance', 'supplier.verify'), ('auditor', 'supplier.verify'),
  ('procurement', 'quote.record'),
  ('procurement', 'po.create'),
  ('owner', 'po.approve'), ('director', 'po.approve'), ('finance', 'po.approve');

create table procurement_policy (
  tenant_id uuid primary key references organizations(id),
  min_quotes int not null default 3 check (min_quotes between 1 and 10),
  -- Orders at or above this value need an owner or a director to approve.
  senior_approval_minor bigint not null default 100000000 check (senior_approval_minor > 0),
  conflict_valid_days int not null default 365 check (conflict_valid_days between 30 and 1095)
);

create table budgets (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  name text not null check (length(btrim(name)) >= 2),
  amount_minor bigint not null check (amount_minor > 0),
  committed_minor bigint not null default 0 check (committed_minor >= 0),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  period_start date not null,
  period_end date not null,
  created_by uuid not null references identities(id),
  created_at timestamptz not null default now(),
  check (period_end >= period_start),
  check (committed_minor <= amount_minor),
  unique (id, tenant_id)
);

create table suppliers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  name text not null check (length(btrim(name)) >= 2),
  registration_no text,
  tax_id text,
  status text not null default 'pending_verification' check (status in ('pending_verification', 'verified', 'blocked')),
  proposed_by uuid not null references identities(id),
  verified_by uuid references identities(id),
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  unique (id, tenant_id)
);

create table supplier_bank_accounts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  supplier_id uuid not null,
  bank_name text not null check (length(btrim(bank_name)) >= 2),
  account_no text not null check (account_no ~ '^[0-9]{10}$'),
  account_name text not null check (length(btrim(account_name)) >= 2),
  status text not null default 'proposed' check (status in ('proposed', 'verified', 'superseded')),
  proposed_by uuid not null references identities(id),
  verified_by uuid references identities(id),
  verification_evidence uuid references evidence_objects(id),
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (supplier_id, tenant_id) references suppliers (id, tenant_id),
  unique (id, tenant_id)
);
create unique index one_verified_account on supplier_bank_accounts (supplier_id) where status = 'verified';

create table interest_declarations (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references organizations(id),
  identity_id uuid not null references identities(id),
  supplier_id uuid not null,
  relationship text not null check (relationship in ('none', 'family', 'ownership', 'employment', 'financial', 'other')),
  note text not null default '',
  declared_at timestamptz not null default now(),
  foreign key (supplier_id, tenant_id) references suppliers (id, tenant_id)
);

create table requisitions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  requested_by uuid not null references identities(id),
  description text not null check (length(btrim(description)) >= 5),
  amount_minor bigint not null check (amount_minor > 0),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  budget_id uuid not null,
  state text not null default 'SUBMITTED' check (state in ('SUBMITTED', 'APPROVED', 'REJECTED', 'ORDERED')),
  decided_by uuid references identities(id),
  decided_at timestamptz,
  decision_reason text,
  created_at timestamptz not null default now(),
  foreign key (budget_id, tenant_id) references budgets (id, tenant_id),
  unique (id, tenant_id)
);

create table quotations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  requisition_id uuid not null,
  supplier_id uuid not null,
  amount_minor bigint not null check (amount_minor > 0),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  valid_until date not null,
  evidence_id uuid not null references evidence_objects(id),
  recorded_by uuid not null references identities(id),
  created_at timestamptz not null default now(),
  foreign key (requisition_id, tenant_id) references requisitions (id, tenant_id),
  foreign key (supplier_id, tenant_id) references suppliers (id, tenant_id),
  unique (requisition_id, supplier_id),
  unique (id, tenant_id)
);

create table purchase_orders (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  requisition_id uuid not null,
  supplier_id uuid not null,
  bank_account_id uuid not null,
  quotation_id uuid,
  amount_minor bigint not null check (amount_minor > 0),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  sole_source_reason text,
  state text not null default 'PENDING_APPROVAL' check (state in ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'RECEIVED', 'CLOSED', 'CANCELLED')),
  created_by uuid not null references identities(id),
  decided_by uuid references identities(id),
  decided_at timestamptz,
  decision_reason text,
  created_at timestamptz not null default now(),
  foreign key (requisition_id, tenant_id) references requisitions (id, tenant_id),
  foreign key (supplier_id, tenant_id) references suppliers (id, tenant_id),
  foreign key (bank_account_id, tenant_id) references supplier_bank_accounts (id, tenant_id),
  foreign key (quotation_id, tenant_id) references quotations (id, tenant_id),
  unique (requisition_id),
  unique (id, tenant_id)
);

create trigger suppliers_no_delete before delete on suppliers for each row execute function core.refuse_change();
create trigger accounts_no_delete before delete on supplier_bank_accounts for each row execute function core.refuse_change();
create trigger declarations_no_change before update or delete on interest_declarations for each row execute function core.refuse_change();
create trigger requisitions_no_delete before delete on requisitions for each row execute function core.refuse_change();
create trigger quotations_no_change before update or delete on quotations for each row execute function core.refuse_change();
create trigger orders_no_delete before delete on purchase_orders for each row execute function core.refuse_change();
create trigger budgets_no_delete before delete on budgets for each row execute function core.refuse_change();

-- The facts of an order and a requisition cannot be edited after the fact. Only the decision fields move.
create function core.order_guard() returns trigger language plpgsql as $$
begin
  if (new.id, new.tenant_id, new.requisition_id, new.supplier_id, new.bank_account_id, new.quotation_id, new.amount_minor, new.currency, new.sole_source_reason, new.created_by, new.created_at)
     is distinct from
     (old.id, old.tenant_id, old.requisition_id, old.supplier_id, old.bank_account_id, old.quotation_id, old.amount_minor, old.currency, old.sole_source_reason, old.created_by, old.created_at) then
    raise exception 'order_immutable: the facts of a purchase order cannot be changed';
  end if;
  if old.state in ('REJECTED', 'CLOSED', 'CANCELLED') and new.state is distinct from old.state then raise exception 'order_closed: a closed order does not reopen'; end if;
  return new;
end $$;
create trigger order_facts_guard before update on purchase_orders for each row execute function core.order_guard();

create function core.requisition_guard() returns trigger language plpgsql as $$
begin
  if (new.id, new.tenant_id, new.requested_by, new.description, new.amount_minor, new.currency, new.budget_id, new.created_at)
     is distinct from (old.id, old.tenant_id, old.requested_by, old.description, old.amount_minor, old.currency, old.budget_id, old.created_at) then
    raise exception 'requisition_immutable: the facts of a requisition cannot be changed';
  end if;
  if old.state in ('REJECTED', 'ORDERED') and new.state is distinct from old.state then raise exception 'requisition_closed: a closed requisition does not reopen'; end if;
  return new;
end $$;
create trigger requisition_facts_guard before update on requisitions for each row execute function core.requisition_guard();

-- ---------------------------------------------------------------- helpers
create function core.role_of(p_tenant uuid, p_identity uuid) returns text
language sql stable security definer set search_path = core, pg_temp
as $$ select role from memberships where tenant_id = p_tenant and identity_id = p_identity and status = 'active' $$;

create function core.policy_of(p_tenant uuid) returns procurement_policy
language plpgsql security definer set search_path = core, pg_temp
as $$
declare p procurement_policy;
begin
  insert into procurement_policy (tenant_id) values (p_tenant) on conflict do nothing;
  select * into p from procurement_policy where tenant_id = p_tenant;
  return p;
end $$;

-- Passes only when the person has declared no conflict with this supplier recently. A declared conflict refuses.
create function core.coi_clear(p_tenant uuid, p_identity uuid, p_supplier uuid) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare d interest_declarations; days int := (core.policy_of(p_tenant)).conflict_valid_days;
begin
  select * into d from interest_declarations where tenant_id = p_tenant and identity_id = p_identity and supplier_id = p_supplier order by id desc limit 1;
  if not found or d.declared_at < now() - make_interval(days => days) then
    raise exception 'conflict_declaration_required: declare any link to this supplier first';
  end if;
  if d.relationship <> 'none' then
    raise exception 'conflict_of_interest: a declared link to this supplier means someone else must act';
  end if;
end $$;

-- ---------------------------------------------------------------- budget
create function core.create_budget(p_tenant uuid, p_actor uuid, p_name text, p_amount bigint, p_currency text, p_from date, p_to date, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare b uuid;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'budget.manage') then raise exception 'permission_denied: budget.manage'; end if;
  insert into budgets (tenant_id, name, amount_minor, currency, period_start, period_end, created_by) values (p_tenant, p_name, p_amount, p_currency, p_from, p_to, p_actor) returning id into b;
  perform core.log(p_tenant, p_actor, 'budget.created', 'budget', b::text, jsonb_build_object('amount_minor', p_amount, 'currency', p_currency), p_correlation);
  return b;
end $$;

-- ---------------------------------------------------------------- suppliers and bank accounts
create function core.propose_supplier(p_tenant uuid, p_actor uuid, p_name text, p_registration text, p_tax text, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare s uuid;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'supplier.propose') then raise exception 'permission_denied: supplier.propose'; end if;
  insert into suppliers (tenant_id, name, registration_no, tax_id, proposed_by) values (p_tenant, p_name, nullif(btrim(p_registration), ''), nullif(btrim(p_tax), ''), p_actor) returning id into s;
  perform core.log(p_tenant, p_actor, 'supplier.proposed', 'supplier', s::text, jsonb_build_object('name', p_name), p_correlation);
  return s;
end $$;

create function core.verify_supplier(p_tenant uuid, p_actor uuid, p_supplier uuid, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare s suppliers;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'supplier.verify') then raise exception 'permission_denied: supplier.verify'; end if;
  select * into s from suppliers where id = p_supplier and tenant_id = p_tenant for update;
  if not found then raise exception 'supplier_not_found'; end if;
  if s.status <> 'pending_verification' then raise exception 'supplier_not_pending: this supplier is %', s.status; end if;
  if s.proposed_by = p_actor then raise exception 'separation_of_duties: the person who proposed a supplier cannot verify it'; end if;
  if s.registration_no is null then raise exception 'registration_required: a supplier needs a registration number to be verified'; end if;
  update suppliers set status = 'verified', verified_by = p_actor, verified_at = now() where id = p_supplier;
  perform core.log(p_tenant, p_actor, 'supplier.verified', 'supplier', p_supplier::text, '{}', p_correlation);
end $$;

create function core.propose_bank_account(p_tenant uuid, p_actor uuid, p_supplier uuid, p_bank text, p_account_no text, p_account_name text, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare a uuid;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'supplier.propose') then raise exception 'permission_denied: supplier.propose'; end if;
  if not exists (select 1 from suppliers where id = p_supplier and tenant_id = p_tenant and status <> 'blocked') then raise exception 'supplier_not_found'; end if;
  insert into supplier_bank_accounts (tenant_id, supplier_id, bank_name, account_no, account_name, proposed_by) values (p_tenant, p_supplier, p_bank, p_account_no, p_account_name, p_actor) returning id into a;
  perform core.log(p_tenant, p_actor, 'bank_account.proposed', 'bank_account', a::text, jsonb_build_object('supplier', p_supplier, 'last4', right(p_account_no, 4)), p_correlation);
  return a;
end $$;

-- A new or changed account is used only after a different person verifies it against accepted independent evidence.
create function core.verify_bank_account(p_tenant uuid, p_actor uuid, p_account uuid, p_evidence uuid, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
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
  perform core.log(p_tenant, p_actor, 'bank_account.verified', 'bank_account', p_account::text, jsonb_build_object('supplier', a.supplier_id, 'last4', right(a.account_no, 4)), p_correlation, array[p_evidence]);
  perform core.emit(p_tenant, 'bank_account.changed', 'bank-account-' || p_account::text, jsonb_build_object('supplier', a.supplier_id));
end $$;

create function core.declare_interest(p_tenant uuid, p_actor uuid, p_supplier uuid, p_relationship text, p_note text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if core.role_of(p_tenant, p_actor) is null then raise exception 'permission_denied: members only'; end if;
  if not exists (select 1 from suppliers where id = p_supplier and tenant_id = p_tenant) then raise exception 'supplier_not_found'; end if;
  insert into interest_declarations (tenant_id, identity_id, supplier_id, relationship, note) values (p_tenant, p_actor, p_supplier, p_relationship, coalesce(p_note, ''));
  perform core.log(p_tenant, p_actor, case when p_relationship = 'none' then 'interest.declared_none' else 'interest.declared_link' end, 'supplier', p_supplier::text, jsonb_build_object('relationship', p_relationship), p_correlation);
end $$;

-- ---------------------------------------------------------------- requisition
create function core.submit_requisition(p_tenant uuid, p_actor uuid, p_description text, p_amount bigint, p_currency text, p_budget uuid, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare r uuid; b budgets;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'requisition.create') then raise exception 'permission_denied: requisition.create'; end if;
  select * into b from budgets where id = p_budget and tenant_id = p_tenant;
  if not found then raise exception 'budget_not_found'; end if;
  if b.currency <> p_currency then raise exception 'currency_mismatch: the budget is in %', b.currency; end if;
  insert into requisitions (tenant_id, requested_by, description, amount_minor, currency, budget_id) values (p_tenant, p_actor, p_description, p_amount, p_currency, p_budget) returning id into r;
  perform core.log(p_tenant, p_actor, 'requisition.submitted', 'requisition', r::text, jsonb_build_object('amount_minor', p_amount, 'currency', p_currency), p_correlation);
  return r;
end $$;

create function core.decide_requisition(p_tenant uuid, p_actor uuid, p_requisition uuid, p_decision text, p_reason text, p_correlation text) returns text
language plpgsql security definer set search_path = core, pg_temp
as $$
declare r requisitions; b budgets;
begin
  perform core.need_context(p_tenant);
  if p_decision not in ('approve', 'reject') then raise exception 'bad_decision'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'reason_required'; end if;
  if not core.has_permission(p_tenant, p_actor, 'requisition.approve') then raise exception 'permission_denied: requisition.approve'; end if;
  select * into r from requisitions where id = p_requisition and tenant_id = p_tenant for update;
  if not found then raise exception 'requisition_not_found'; end if;
  if r.state <> 'SUBMITTED' then raise exception 'requisition_not_open: this requisition is %', r.state; end if;
  if r.requested_by = p_actor then raise exception 'separation_of_duties: nobody approves their own requisition'; end if;
  if p_decision = 'approve' then
    select * into b from budgets where id = r.budget_id and tenant_id = p_tenant for update;
    if r.amount_minor > b.amount_minor - b.committed_minor then raise exception 'budget_exceeded: only % remains', b.amount_minor - b.committed_minor; end if;
  end if;
  update requisitions set state = case p_decision when 'approve' then 'APPROVED' else 'REJECTED' end, decided_by = p_actor, decided_at = now(), decision_reason = p_reason where id = p_requisition;
  perform core.log(p_tenant, p_actor, 'requisition.' || p_decision, 'requisition', p_requisition::text, jsonb_build_object('reason', p_reason), p_correlation);
  return case p_decision when 'approve' then 'APPROVED' else 'REJECTED' end;
end $$;

-- ---------------------------------------------------------------- quotations
create function core.record_quotation(p_tenant uuid, p_actor uuid, p_requisition uuid, p_supplier uuid, p_amount bigint, p_currency text, p_valid_until date, p_evidence uuid, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare q uuid; r requisitions; e evidence_objects;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'quote.record') then raise exception 'permission_denied: quote.record'; end if;
  select * into r from requisitions where id = p_requisition and tenant_id = p_tenant;
  if not found or r.state <> 'APPROVED' then raise exception 'requisition_not_approved: quotations are collected after approval'; end if;
  if not exists (select 1 from suppliers where id = p_supplier and tenant_id = p_tenant and status = 'verified') then raise exception 'supplier_not_verified'; end if;
  if r.currency <> p_currency then raise exception 'currency_mismatch'; end if;
  select * into e from evidence_objects where id = p_evidence and tenant_id = p_tenant;
  if not found or e.evidence_type <> 'external_document' or e.state = 'REJECTED' then raise exception 'quotation_document_required: attach the supplier quotation as an external document'; end if;
  perform core.coi_clear(p_tenant, p_actor, p_supplier);
  insert into quotations (tenant_id, requisition_id, supplier_id, amount_minor, currency, valid_until, evidence_id, recorded_by) values (p_tenant, p_requisition, p_supplier, p_amount, p_currency, p_valid_until, p_evidence, p_actor) returning id into q;
  perform core.log(p_tenant, p_actor, 'quotation.recorded', 'quotation', q::text, jsonb_build_object('supplier', p_supplier, 'amount_minor', p_amount), p_correlation, array[p_evidence]);
  return q;
end $$;

-- ---------------------------------------------------------------- purchase orders
create function core.create_purchase_order(p_tenant uuid, p_actor uuid, p_requisition uuid, p_supplier uuid, p_quotation uuid, p_amount bigint, p_sole_reason text, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare po uuid; r requisitions; q quotations; acct uuid; quotes int; pol procurement_policy := core.policy_of(p_tenant);
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'po.create') then raise exception 'permission_denied: po.create'; end if;
  select * into r from requisitions where id = p_requisition and tenant_id = p_tenant for update;
  if not found or r.state <> 'APPROVED' then raise exception 'requisition_not_approved'; end if;
  if r.requested_by = p_actor then raise exception 'separation_of_duties: nobody orders what they asked for themselves'; end if;
  if not exists (select 1 from suppliers where id = p_supplier and tenant_id = p_tenant and status = 'verified') then raise exception 'supplier_not_verified'; end if;
  select id into acct from supplier_bank_accounts where supplier_id = p_supplier and tenant_id = p_tenant and status = 'verified';
  if acct is null then raise exception 'bank_account_not_verified: the supplier has no verified bank account'; end if;
  perform core.coi_clear(p_tenant, p_actor, p_supplier);
  select count(distinct supplier_id) into quotes from quotations where requisition_id = p_requisition and tenant_id = p_tenant and valid_until >= current_date;
  if p_quotation is not null then
    select * into q from quotations where id = p_quotation and tenant_id = p_tenant and requisition_id = p_requisition;
    if not found or q.supplier_id <> p_supplier then raise exception 'quotation_mismatch: the chosen quotation must be from this supplier for this requisition'; end if;
    if q.valid_until < current_date then raise exception 'quotation_expired'; end if;
    if p_amount > q.amount_minor then raise exception 'amount_above_quotation: the order cannot exceed the quotation'; end if;
  end if;
  if quotes < pol.min_quotes and length(btrim(coalesce(p_sole_reason, ''))) < 20 then
    raise exception 'quotations_required: % valid quotations are needed, or write why there are fewer (20 characters)', pol.min_quotes;
  end if;
  if p_quotation is null and length(btrim(coalesce(p_sole_reason, ''))) < 20 then raise exception 'quotations_required: choose a quotation or write the reason'; end if;
  if p_amount > r.amount_minor then raise exception 'amount_above_requisition: the order cannot exceed what was approved'; end if;
  insert into purchase_orders (tenant_id, requisition_id, supplier_id, bank_account_id, quotation_id, amount_minor, currency, sole_source_reason, created_by)
  values (p_tenant, p_requisition, p_supplier, acct, p_quotation, p_amount, r.currency, nullif(btrim(coalesce(p_sole_reason, '')), ''), p_actor) returning id into po;
  perform core.log(p_tenant, p_actor, 'po.created', 'purchase_order', po::text, jsonb_build_object('amount_minor', p_amount, 'supplier', p_supplier, 'quotes', quotes, 'sole_source', p_sole_reason is not null), p_correlation);
  return po;
end $$;

create function core.decide_purchase_order(p_tenant uuid, p_actor uuid, p_order uuid, p_decision text, p_reason text, p_correlation text) returns text
language plpgsql security definer set search_path = core, pg_temp
as $$
declare po purchase_orders; r requisitions; b budgets; pol procurement_policy := core.policy_of(p_tenant); role text;
begin
  perform core.need_context(p_tenant);
  if p_decision not in ('approve', 'reject') then raise exception 'bad_decision'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'reason_required'; end if;
  if not core.has_permission(p_tenant, p_actor, 'po.approve') then raise exception 'permission_denied: po.approve'; end if;
  select * into po from purchase_orders where id = p_order and tenant_id = p_tenant for update;
  if not found then raise exception 'order_not_found'; end if;
  if po.state <> 'PENDING_APPROVAL' then raise exception 'order_not_pending: this order is %', po.state; end if;
  select * into r from requisitions where id = po.requisition_id and tenant_id = p_tenant for update;
  if po.created_by = p_actor then raise exception 'separation_of_duties: nobody approves an order they created'; end if;
  if r.requested_by = p_actor then raise exception 'separation_of_duties: nobody approves an order for their own requisition'; end if;
  if p_decision = 'approve' then
    role := core.role_of(p_tenant, p_actor);
    if po.amount_minor >= pol.senior_approval_minor and role not in ('owner', 'director') then
      raise exception 'senior_approval_required: orders of this size need the owner or a director';
    end if;
    perform core.coi_clear(p_tenant, p_actor, po.supplier_id);
    select * into b from budgets where id = r.budget_id and tenant_id = p_tenant for update;
    if po.amount_minor > b.amount_minor - b.committed_minor then raise exception 'budget_exceeded: only % remains', b.amount_minor - b.committed_minor; end if;
    update budgets set committed_minor = committed_minor + po.amount_minor where id = b.id;
    update requisitions set state = 'ORDERED' where id = r.id;
  end if;
  update purchase_orders set state = case p_decision when 'approve' then 'APPROVED' else 'REJECTED' end, decided_by = p_actor, decided_at = now(), decision_reason = p_reason where id = p_order;
  perform core.log(p_tenant, p_actor, 'po.' || p_decision, 'purchase_order', p_order::text, jsonb_build_object('reason', p_reason, 'amount_minor', po.amount_minor), p_correlation);
  perform core.emit(p_tenant, 'po.decided', 'po-decided-' || p_order::text, jsonb_build_object('order', p_order, 'decision', p_decision));
  return case p_decision when 'approve' then 'APPROVED' else 'REJECTED' end;
end $$;

-- ---------------------------------------------------------------- row security on the new tables
do $$
declare t text;
begin
  foreach t in array array['procurement_policy', 'budgets', 'suppliers', 'supplier_bank_accounts', 'interest_declarations', 'requisitions', 'quotations', 'purchase_orders'] loop
    execute format('alter table core.%I enable row level security', t);
    execute format('alter table core.%I force row level security', t);
    execute format('create policy tenant_isolation on core.%I using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant())', t);
  end loop;
end $$;

reset role;
revoke all on all tables in schema core from public, oasward_app, oasward_auth;
revoke all on function core.role_of(uuid, uuid), core.policy_of(uuid), core.coi_clear(uuid, uuid, uuid),
  core.create_budget(uuid, uuid, text, bigint, text, date, date, text), core.propose_supplier(uuid, uuid, text, text, text, text),
  core.verify_supplier(uuid, uuid, uuid, text), core.propose_bank_account(uuid, uuid, uuid, text, text, text, text),
  core.verify_bank_account(uuid, uuid, uuid, uuid, text), core.declare_interest(uuid, uuid, uuid, text, text, text),
  core.submit_requisition(uuid, uuid, text, bigint, text, uuid, text), core.decide_requisition(uuid, uuid, uuid, text, text, text),
  core.record_quotation(uuid, uuid, uuid, uuid, bigint, text, date, uuid, text),
  core.create_purchase_order(uuid, uuid, uuid, uuid, uuid, bigint, text, text), core.decide_purchase_order(uuid, uuid, uuid, text, text, text) from public;
grant execute on function
  core.create_budget(uuid, uuid, text, bigint, text, date, date, text), core.propose_supplier(uuid, uuid, text, text, text, text),
  core.verify_supplier(uuid, uuid, uuid, text), core.propose_bank_account(uuid, uuid, uuid, text, text, text, text),
  core.verify_bank_account(uuid, uuid, uuid, uuid, text), core.declare_interest(uuid, uuid, uuid, text, text, text),
  core.submit_requisition(uuid, uuid, text, bigint, text, uuid, text), core.decide_requisition(uuid, uuid, uuid, text, text, text),
  core.record_quotation(uuid, uuid, uuid, uuid, bigint, text, date, uuid, text),
  core.create_purchase_order(uuid, uuid, uuid, uuid, uuid, bigint, text, text), core.decide_purchase_order(uuid, uuid, uuid, text, text, text) to oasward_app;
grant select on core.organizations, core.legal_entities, core.memberships, core.owner_authorities, core.critical_holds, core.hold_decisions,
  core.evidence_objects, core.evidence_custody, core.audit_events, core.audit_checkpoints, core.outbox_events, core.identities,
  core.budgets, core.suppliers, core.supplier_bank_accounts, core.requisitions, core.quotations, core.purchase_orders to oasward_app;

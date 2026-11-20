-- Oasward core, step 14 (Phase 3, slice A): stock you can trust.
-- Items, a ledger that only ever adds lines, receipts from verified deliveries, issues out of the store, and counts.
--  * a receipt posts only goods already received on a delivery, once per delivery;
--  * an issue is asked for by one person, approved by a second, and handed out by a third, never more than is in stock;
--  * a count needs accepted physical evidence from someone other than the counter; a difference becomes an adjustment only when
--    a different person approves it with a reason, and only if the stock has not moved since the count.

set role oasward_core;
set search_path = core, pg_temp;

insert into role_permissions (role, permission) values
  ('owner', 'stock.item'), ('storekeeper', 'stock.item'), ('procurement', 'stock.item'), ('finance', 'stock.item'),
  ('storekeeper', 'stock.receive'),
  ('owner', 'stock.request'), ('director', 'stock.request'), ('finance', 'stock.request'), ('procurement', 'stock.request'), ('storekeeper', 'stock.request'), ('employee', 'stock.request'),
  ('owner', 'stock.approve'), ('director', 'stock.approve'), ('finance', 'stock.approve'), ('procurement', 'stock.approve'),
  ('storekeeper', 'stock.issue'),
  ('auditor', 'stock.count'), ('storekeeper', 'stock.count'),
  ('owner', 'stock.adjust'), ('director', 'stock.adjust'), ('finance', 'stock.adjust'), ('auditor', 'stock.adjust');

create table stock_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  name text not null check (length(btrim(name)) >= 2),
  unit text not null check (length(btrim(unit)) >= 1),
  created_by uuid not null references identities(id),
  created_at timestamptz not null default now(),
  unique (id, tenant_id)
);
create unique index stock_items_name on stock_items (tenant_id, lower(btrim(name)));

create table stock_moves (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references organizations(id),
  item_id uuid not null,
  quantity int not null check (quantity <> 0),
  kind text not null check (kind in ('receipt', 'issue', 'count_adjustment')),
  ref text not null,
  posted_by uuid not null references identities(id),
  posted_at timestamptz not null default now(),
  foreign key (item_id, tenant_id) references stock_items (id, tenant_id)
);
create unique index stock_one_receipt_per_delivery on stock_moves (tenant_id, ref) where kind = 'receipt';
create trigger stock_moves_no_change before update or delete on stock_moves for each row execute function core.refuse_change();

create table stock_issues (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  item_id uuid not null,
  quantity int not null check (quantity > 0),
  purpose text not null check (length(btrim(purpose)) >= 5),
  state text not null default 'REQUESTED' check (state in ('REQUESTED', 'APPROVED', 'REJECTED', 'ISSUED')),
  requested_by uuid not null references identities(id),
  approved_by uuid references identities(id),
  decision_reason text,
  issued_by uuid references identities(id),
  created_at timestamptz not null default now(),
  foreign key (item_id, tenant_id) references stock_items (id, tenant_id)
);

create table stock_counts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  item_id uuid not null,
  counted_qty int not null check (counted_qty >= 0),
  system_qty int not null,
  counted_by uuid not null references identities(id),
  evidence_id uuid not null,
  state text not null check (state in ('MATCHED', 'COUNTED', 'ADJUSTED', 'REJECTED')),
  decided_by uuid references identities(id),
  decision_reason text,
  created_at timestamptz not null default now(),
  foreign key (item_id, tenant_id) references stock_items (id, tenant_id)
);

alter table stock_items enable row level security; alter table stock_items force row level security;
create policy tenant_isolation on stock_items using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
alter table stock_moves enable row level security; alter table stock_moves force row level security;
create policy tenant_isolation on stock_moves using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
alter table stock_issues enable row level security; alter table stock_issues force row level security;
create policy tenant_isolation on stock_issues using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
alter table stock_counts enable row level security; alter table stock_counts force row level security;
create policy tenant_isolation on stock_counts using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());

create function core.stock_balance(p_tenant uuid, p_item uuid) returns int
language sql stable security definer set search_path = core, pg_temp
as $$ select coalesce(sum(quantity), 0)::int from stock_moves where tenant_id = p_tenant and item_id = p_item $$;

create function core.create_stock_item(p_tenant uuid, p_actor uuid, p_name text, p_unit text, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare i uuid;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'stock.item') then raise exception 'permission_denied: stock.item'; end if;
  insert into stock_items (tenant_id, name, unit, created_by) values (p_tenant, btrim(p_name), btrim(p_unit), p_actor) returning id into i;
  perform core.log(p_tenant, p_actor, 'stock.item_created', 'stock_item', i::text, jsonb_build_object('unit', btrim(p_unit)), p_correlation);
  return i;
end $$;

-- Goods already received on a delivery go on the shelf record once, at the quantity that was verified and posted.
create function core.stock_receipt_from_delivery(p_tenant uuid, p_actor uuid, p_delivery uuid, p_item uuid, p_correlation text) returns int
language plpgsql security definer set search_path = core, pg_temp
as $$
declare m inventory_movements;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'stock.receive') then raise exception 'permission_denied: stock.receive'; end if;
  perform 1 from stock_items where id = p_item and tenant_id = p_tenant for update;
  if not found then raise exception 'item_not_found'; end if;
  select * into m from inventory_movements where delivery_id = p_delivery and tenant_id = p_tenant;
  if not found then raise exception 'delivery_not_received: only goods already received can be put on the shelf record'; end if;
  begin
    insert into stock_moves (tenant_id, item_id, quantity, kind, ref, posted_by) values (p_tenant, p_item, m.quantity, 'receipt', 'delivery:' || p_delivery::text, p_actor);
  exception when unique_violation then
    raise exception 'already_in_stock: this delivery was already put on the shelf record';
  end;
  perform core.log(p_tenant, p_actor, 'stock.received', 'stock_item', p_item::text, jsonb_build_object('delivery', p_delivery, 'quantity', m.quantity), p_correlation);
  return m.quantity;
end $$;

create function core.request_stock_issue(p_tenant uuid, p_actor uuid, p_item uuid, p_qty int, p_purpose text, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare i uuid;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'stock.request') then raise exception 'permission_denied: stock.request'; end if;
  if p_qty is null or p_qty < 1 then raise exception 'quantity_invalid'; end if;
  if length(btrim(coalesce(p_purpose, ''))) < 5 then raise exception 'purpose_required: say what it is for'; end if;
  perform 1 from stock_items where id = p_item and tenant_id = p_tenant;
  if not found then raise exception 'item_not_found'; end if;
  insert into stock_issues (tenant_id, item_id, quantity, purpose, requested_by) values (p_tenant, p_item, p_qty, btrim(p_purpose), p_actor) returning id into i;
  perform core.log(p_tenant, p_actor, 'stock.issue_requested', 'stock_issue', i::text, jsonb_build_object('item', p_item, 'quantity', p_qty), p_correlation);
  return i;
end $$;

create function core.decide_stock_issue(p_tenant uuid, p_actor uuid, p_issue uuid, p_decision text, p_reason text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare s stock_issues;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'stock.approve') then raise exception 'permission_denied: stock.approve'; end if;
  if p_decision not in ('approve', 'reject') then raise exception 'bad_decision'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'reason_required: write why'; end if;
  select * into s from stock_issues where id = p_issue and tenant_id = p_tenant for update;
  if not found then raise exception 'issue_not_found'; end if;
  if s.state <> 'REQUESTED' then raise exception 'issue_out_of_order: this request is %', s.state; end if;
  if s.requested_by = p_actor then raise exception 'separation_of_duties: nobody approves their own request'; end if;
  update stock_issues set state = case p_decision when 'approve' then 'APPROVED' else 'REJECTED' end, approved_by = p_actor, decision_reason = btrim(p_reason) where id = p_issue;
  perform core.log(p_tenant, p_actor, 'stock.issue_' || p_decision || 'd', 'stock_issue', p_issue::text, jsonb_build_object('reason', btrim(p_reason)), p_correlation);
end $$;

create function core.issue_stock(p_tenant uuid, p_actor uuid, p_issue uuid, p_correlation text) returns int
language plpgsql security definer set search_path = core, pg_temp
as $$
declare s stock_issues; bal int;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'stock.issue') then raise exception 'permission_denied: stock.issue'; end if;
  select * into s from stock_issues where id = p_issue and tenant_id = p_tenant for update;
  if not found then raise exception 'issue_not_found'; end if;
  if s.state <> 'APPROVED' then raise exception 'issue_out_of_order: this request is %', s.state; end if;
  if p_actor in (s.requested_by, s.approved_by) then raise exception 'separation_of_duties: the person who hands out stock is not the one who asked for it or approved it'; end if;
  perform 1 from stock_items where id = s.item_id and tenant_id = p_tenant for update;
  bal := core.stock_balance(p_tenant, s.item_id);
  if bal < s.quantity then raise exception 'insufficient_stock: only % in stock', bal; end if;
  insert into stock_moves (tenant_id, item_id, quantity, kind, ref, posted_by) values (p_tenant, s.item_id, -s.quantity, 'issue', 'issue:' || p_issue::text, p_actor);
  update stock_issues set state = 'ISSUED', issued_by = p_actor where id = p_issue;
  perform core.log(p_tenant, p_actor, 'stock.issued', 'stock_issue', p_issue::text, jsonb_build_object('item', s.item_id, 'quantity', s.quantity), p_correlation);
  return bal - s.quantity;
end $$;

create function core.record_stock_count(p_tenant uuid, p_actor uuid, p_item uuid, p_counted int, p_evidence uuid, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare e evidence_objects; bal int; c uuid;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'stock.count') then raise exception 'permission_denied: stock.count'; end if;
  if p_counted is null or p_counted < 0 then raise exception 'quantity_invalid'; end if;
  perform 1 from stock_items where id = p_item and tenant_id = p_tenant for update;
  if not found then raise exception 'item_not_found'; end if;
  select * into e from evidence_objects where id = p_evidence and tenant_id = p_tenant;
  if not found or e.state <> 'ACCEPTED' or e.evidence_type not in ('physical_measurement', 'inspection')
     or e.subject_type <> 'stock_item' or e.subject_ref <> p_item::text then
    raise exception 'count_evidence_required: attach accepted physical evidence of the count for this item';
  end if;
  if e.submitted_by = p_actor then raise exception 'separation_of_duties: the counter cannot also be the one who supplied the evidence'; end if;
  bal := core.stock_balance(p_tenant, p_item);
  insert into stock_counts (tenant_id, item_id, counted_qty, system_qty, counted_by, evidence_id, state)
  values (p_tenant, p_item, p_counted, bal, p_actor, p_evidence, case when p_counted = bal then 'MATCHED' else 'COUNTED' end) returning id into c;
  perform core.log(p_tenant, p_actor, 'stock.counted', 'stock_count', c::text, jsonb_build_object('item', p_item, 'counted', p_counted, 'system', bal), p_correlation, array[p_evidence]);
  return c;
end $$;

create function core.decide_count_adjustment(p_tenant uuid, p_actor uuid, p_count uuid, p_decision text, p_reason text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare c stock_counts; e evidence_objects; bal int;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'stock.adjust') then raise exception 'permission_denied: stock.adjust'; end if;
  if p_decision not in ('approve', 'reject') then raise exception 'bad_decision'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'reason_required: write why, at least 10 characters'; end if;
  select * into c from stock_counts where id = p_count and tenant_id = p_tenant for update;
  if not found then raise exception 'count_not_found'; end if;
  if c.state <> 'COUNTED' then raise exception 'count_out_of_order: this count is %', c.state; end if;
  select * into e from evidence_objects where id = c.evidence_id and tenant_id = p_tenant;
  if p_actor in (c.counted_by, e.submitted_by) then raise exception 'separation_of_duties: the counter and the evidence supplier cannot approve the adjustment'; end if;
  perform 1 from stock_items where id = c.item_id and tenant_id = p_tenant for update;
  if p_decision = 'approve' then
    bal := core.stock_balance(p_tenant, c.item_id);
    if bal <> c.system_qty then raise exception 'count_stale: stock moved since the count, count again'; end if;
    insert into stock_moves (tenant_id, item_id, quantity, kind, ref, posted_by) values (p_tenant, c.item_id, c.counted_qty - c.system_qty, 'count_adjustment', 'count:' || p_count::text, p_actor);
  end if;
  update stock_counts set state = case p_decision when 'approve' then 'ADJUSTED' else 'REJECTED' end, decided_by = p_actor, decision_reason = btrim(p_reason) where id = p_count;
  perform core.log(p_tenant, p_actor, 'stock.count_' || p_decision || 'd', 'stock_count', p_count::text, jsonb_build_object('difference', c.counted_qty - c.system_qty, 'reason', btrim(p_reason)), p_correlation);
end $$;

reset role;
revoke all on function core.stock_balance(uuid, uuid), core.create_stock_item(uuid, uuid, text, text, text), core.stock_receipt_from_delivery(uuid, uuid, uuid, uuid, text),
  core.request_stock_issue(uuid, uuid, uuid, int, text, text), core.decide_stock_issue(uuid, uuid, uuid, text, text, text), core.issue_stock(uuid, uuid, uuid, text),
  core.record_stock_count(uuid, uuid, uuid, int, uuid, text), core.decide_count_adjustment(uuid, uuid, uuid, text, text, text) from public;
grant execute on function core.stock_balance(uuid, uuid), core.create_stock_item(uuid, uuid, text, text, text), core.stock_receipt_from_delivery(uuid, uuid, uuid, uuid, text),
  core.request_stock_issue(uuid, uuid, uuid, int, text, text), core.decide_stock_issue(uuid, uuid, uuid, text, text, text), core.issue_stock(uuid, uuid, uuid, text),
  core.record_stock_count(uuid, uuid, uuid, int, uuid, text), core.decide_count_adjustment(uuid, uuid, uuid, text, text, text) to oasward_app;
grant select on core.stock_items, core.stock_moves, core.stock_issues, core.stock_counts to oasward_app;

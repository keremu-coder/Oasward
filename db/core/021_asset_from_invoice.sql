-- Oasward core, step 21: an asset can be registered from a matched invoice, so its cost traces to a real purchase.
--  * only a MATCHED naira invoice can be used;
--  * the person who submitted the invoice cannot register the asset (someone else confirms the thing exists);
--  * the cost of the assets registered from one invoice can never add up to more than the invoice amount.

set role oasward_core;
set search_path = core, pg_temp;

alter table assets add column invoice_id uuid;
alter table assets add constraint assets_invoice_fk foreign key (invoice_id, tenant_id) references invoices (id, tenant_id);
create index assets_by_invoice on assets (invoice_id) where invoice_id is not null;

create function core.register_asset_from_invoice(p_tenant uuid, p_actor uuid, p_invoice uuid, p_tag text, p_description text, p_category text, p_cost_minor bigint, p_location text, p_custodian uuid, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare i invoices; a uuid; used bigint;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'asset.register') then raise exception 'permission_denied: asset.register'; end if;
  if p_cost_minor is null or p_cost_minor <= 0 then raise exception 'amount_invalid: write the cost of this asset'; end if;
  select * into i from invoices where id = p_invoice and tenant_id = p_tenant for update;
  if not found then raise exception 'invoice_not_found'; end if;
  if i.state <> 'MATCHED' then raise exception 'invoice_not_matched: only an invoice that matched its order and delivery can be used'; end if;
  if i.currency <> 'NGN' then raise exception 'currency_not_supported: only naira invoices can be used'; end if;
  if p_actor = i.submitted_by then raise exception 'separation_of_duties: the person who submitted the invoice cannot register the asset'; end if;
  if core.role_of(p_tenant, p_custodian) is null then raise exception 'custodian_invalid: the custodian must be an active person in this company'; end if;
  select coalesce(sum(cost_minor), 0) into used from assets where invoice_id = p_invoice and tenant_id = p_tenant;
  if used + p_cost_minor > i.amount_minor then raise exception 'over_invoice: the assets from this invoice would cost % more than the invoice', used + p_cost_minor - i.amount_minor; end if;
  insert into assets (tenant_id, tag, description, category, cost_minor, location, custodian, created_by, invoice_id)
  values (p_tenant, btrim(p_tag), btrim(p_description), coalesce(nullif(btrim(p_category), ''), 'general'), p_cost_minor, btrim(p_location), p_custodian, p_actor, p_invoice) returning id into a;
  insert into asset_events (tenant_id, asset_id, kind, actor, note) values (p_tenant, a, 'registered', p_actor, 'from invoice ' || i.invoice_no || '; custodian ' || p_custodian::text);
  perform core.log(p_tenant, p_actor, 'asset.registered', 'asset', a::text, jsonb_build_object('tag', btrim(p_tag), 'custodian', p_custodian, 'invoice', p_invoice, 'cost', p_cost_minor), p_correlation);
  return a;
end $$;

reset role;
revoke all on function core.register_asset_from_invoice(uuid, uuid, uuid, text, text, text, bigint, text, uuid, text) from public;
grant execute on function core.register_asset_from_invoice(uuid, uuid, uuid, text, text, text, bigint, text, uuid, text) to oasward_app;

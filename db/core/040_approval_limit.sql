-- Oasward core, step 40: the owner-approval limit is company policy, not a constant.
--   * `senior_approval_minor` already decided who may approve an order or payment. Nothing could change it, and the two detection rules that look at the limit
--     had NGN 1,000,000 written into them. Now the owner can change it, the rules read it, and every change is recorded.
--   * Only the owner (`policy.change`) can change it. A reason of 10 characters or more is required. The limit must be between NGN 10,000 and NGN 1,000,000,000.
--   * A LOWER limit applies at once (more control, no delay). A HIGHER limit applies 24 hours after it is asked for, so a stolen owner session cannot raise the limit
--     and approve in the same minute. Asking for the current limit again cancels a waiting increase. Until it applies, the old limit governs everything.
--   * Every change is a row nobody can edit or remove, and is in the audit chain.
--   * The default stays NGN 1,000,000 (100,000,000 minor units).

set role oasward_core;
set search_path = core, pg_temp;

insert into role_permissions (role, permission) values ('owner', 'policy.change');

alter table procurement_policy
  add column senior_approval_pending_minor bigint check (senior_approval_pending_minor is null or senior_approval_pending_minor > 0),
  add column senior_approval_pending_from timestamptz,
  add check ((senior_approval_pending_minor is null) = (senior_approval_pending_from is null));

create table policy_changes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  field text not null check (field = 'senior_approval_minor'),
  old_minor bigint not null,
  new_minor bigint not null,
  kind text not null check (kind in ('lowered', 'raise_scheduled', 'raise_cancelled')),
  effective_at timestamptz not null,
  reason text not null check (length(btrim(reason)) >= 10),
  changed_by uuid not null references identities(id),
  changed_at timestamptz not null default now()
);
create function core.policy_changes_guard() returns trigger language plpgsql set search_path = core, pg_temp as $$
begin raise exception 'append_only: policy changes cannot be edited or removed'; end $$;
create trigger policy_changes_guard before update or delete on policy_changes for each row execute function core.policy_changes_guard();
alter table policy_changes enable row level security; alter table policy_changes force row level security;
create policy tenant_isolation on policy_changes using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
grant select on policy_changes to oasward_app;

-- The limit in force right now: a waiting increase counts only once its time has come. Never writes.
create function core.senior_limit(p_tenant uuid) returns bigint
language sql stable security definer set search_path = core, pg_temp
as $$
  select coalesce((select case when senior_approval_pending_from <= now() then senior_approval_pending_minor else senior_approval_minor end
                     from procurement_policy where tenant_id = p_tenant), 100000000::bigint)
$$;

-- Every approval check reads the policy through this function, so it now sees the limit in force.
create or replace function core.policy_of(p_tenant uuid) returns procurement_policy
language plpgsql security definer set search_path = core, pg_temp
as $$
declare p procurement_policy;
begin
  insert into procurement_policy (tenant_id) values (p_tenant) on conflict do nothing;
  select * into p from procurement_policy where tenant_id = p_tenant;
  if p.senior_approval_pending_from is not null and p.senior_approval_pending_from <= now() then
    p.senior_approval_minor := p.senior_approval_pending_minor;
  end if;
  return p;
end $$;

create function core.set_approval_limit(p_tenant uuid, p_actor uuid, p_amount_minor bigint, p_reason text, p_correlation text) returns jsonb
language plpgsql security definer set search_path = core, pg_temp
as $$
declare pol procurement_policy; cur bigint; eff timestamptz; k text;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'policy.change') then raise exception 'permission_denied: policy.change'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'reason_required: write why, at least 10 characters'; end if;
  if p_amount_minor is null or p_amount_minor < 1000000 or p_amount_minor > 100000000000 then raise exception 'bad_limit: choose between NGN 10,000 and NGN 1,000,000,000'; end if;
  perform core.policy_of(p_tenant);
  select * into pol from procurement_policy where tenant_id = p_tenant for update;
  -- a waiting increase whose time has come becomes the stored limit first
  if pol.senior_approval_pending_from is not null and pol.senior_approval_pending_from <= now() then
    update procurement_policy set senior_approval_minor = pol.senior_approval_pending_minor, senior_approval_pending_minor = null, senior_approval_pending_from = null where tenant_id = p_tenant;
    select * into pol from procurement_policy where tenant_id = p_tenant;
  end if;
  cur := pol.senior_approval_minor;
  if p_amount_minor < cur then
    update procurement_policy set senior_approval_minor = p_amount_minor, senior_approval_pending_minor = null, senior_approval_pending_from = null where tenant_id = p_tenant;
    k := 'lowered'; eff := now();
  elsif p_amount_minor > cur then
    update procurement_policy set senior_approval_pending_minor = p_amount_minor, senior_approval_pending_from = now() + interval '24 hours' where tenant_id = p_tenant;
    k := 'raise_scheduled'; eff := now() + interval '24 hours';
  elsif pol.senior_approval_pending_from is not null then
    update procurement_policy set senior_approval_pending_minor = null, senior_approval_pending_from = null where tenant_id = p_tenant;
    k := 'raise_cancelled'; eff := now();
  else
    raise exception 'no_change: that is already the limit';
  end if;
  insert into policy_changes (tenant_id, field, old_minor, new_minor, kind, effective_at, reason, changed_by)
    values (p_tenant, 'senior_approval_minor', cur, p_amount_minor, k, eff, btrim(p_reason), p_actor);
  perform core.log(p_tenant, p_actor, 'policy.approval_limit_' || k, 'policy', 'senior_approval_minor', jsonb_build_object('old_minor', cur, 'new_minor', p_amount_minor), p_correlation);
  return jsonb_build_object('kind', k, 'effective_at', eff, 'limit_minor', core.senior_limit(p_tenant));
end $$;

create function core.approval_limit(p_tenant uuid, p_actor uuid) returns table (limit_minor bigint, pending_minor bigint, pending_from timestamptz, currency char(3))
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'audit.read') and not core.has_permission(p_tenant, p_actor, 'policy.change') then raise exception 'permission_denied: audit.read'; end if;
  return query select core.senior_limit(p_tenant),
    (select case when senior_approval_pending_from > now() then senior_approval_pending_minor end from procurement_policy where tenant_id = p_tenant),
    (select case when senior_approval_pending_from > now() then senior_approval_pending_from end from procurement_policy where tenant_id = p_tenant),
    (select base_currency from organizations where id = p_tenant);
end $$;

create function core.approval_limit_history(p_tenant uuid, p_actor uuid) returns table (kind text, old_minor bigint, new_minor bigint, effective_at timestamptz, reason text, changed_by uuid, changed_at timestamptz)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'audit.read') and not core.has_permission(p_tenant, p_actor, 'policy.change') then raise exception 'permission_denied: audit.read'; end if;
  return query select c.kind, c.old_minor, c.new_minor, c.effective_at, c.reason, c.changed_by, c.changed_at from policy_changes c where c.tenant_id = p_tenant order by c.changed_at desc limit 50;
end $$;

-- The detection rules now read the limit in force. Same rules, same wording style, no constant.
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

revoke all on function core.senior_limit(uuid), core.set_approval_limit(uuid, uuid, bigint, text, text), core.approval_limit(uuid, uuid), core.approval_limit_history(uuid, uuid) from public;
grant execute on function core.set_approval_limit(uuid, uuid, bigint, text, text), core.approval_limit(uuid, uuid), core.approval_limit_history(uuid, uuid) to oasward_app;

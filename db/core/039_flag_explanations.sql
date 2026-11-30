-- Oasward core, step 39: the owner can explain a supplier flag. The flag stays on the screen.
--   * Only two flags can be explained, because a legitimate cause is common: repeated_invoice_amount (rent, retainers) and shared_bank_account (sister companies).
--     Bank-account change, link and limit flags can never be explained away.
--   * An explanation needs a reason of 10 characters or more, lasts at most 365 days (default 90), and is tied to the finding's own wording
--     with its leading count removed, so a different amount or a different shared account is a new finding.
--   * Nothing is deleted. An explanation is a row nobody can change; it can only be withdrawn, and a withdrawal is a row too. Both are in the audit trail.
--   * The person who explains cannot be the person with a declared link to that supplier.

set role oasward_core;
set search_path = core, pg_temp;

insert into role_permissions (role, permission) values ('owner', 'flag.explain');

create table flag_explanations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  supplier_id uuid not null,
  flag text not null check (flag in ('repeated_invoice_amount', 'shared_bank_account')),
  finding_key text not null,
  reason text not null check (length(btrim(reason)) >= 10),
  explained_by uuid not null references identities(id),
  explained_at timestamptz not null default now(),
  expires_at timestamptz not null,
  withdrawn_by uuid references identities(id),
  withdrawn_at timestamptz,
  foreign key (supplier_id, tenant_id) references suppliers (id, tenant_id),
  check (expires_at > explained_at and expires_at <= explained_at + interval '366 days')
);
create function core.flag_explanation_guard() returns trigger language plpgsql set search_path = core, pg_temp as $$
begin
  if tg_op = 'DELETE' then raise exception 'append_only: explanations cannot be removed'; end if;
  if old.withdrawn_at is not null then raise exception 'append_only: already withdrawn'; end if;
  if (new.id, new.tenant_id, new.supplier_id, new.flag, new.finding_key, new.reason, new.explained_by, new.explained_at, new.expires_at) is distinct from
     (old.id, old.tenant_id, old.supplier_id, old.flag, old.finding_key, old.reason, old.explained_by, old.explained_at, old.expires_at) then
    raise exception 'append_only: only a withdrawal can change an explanation';
  end if;
  return new;
end $$;
create trigger flag_explanations_guard before update or delete on flag_explanations for each row execute function core.flag_explanation_guard();
alter table flag_explanations enable row level security; alter table flag_explanations force row level security;
create policy tenant_isolation on flag_explanations using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
grant select on flag_explanations to oasward_app;

create function core.explain_flag(p_tenant uuid, p_actor uuid, p_supplier uuid, p_flag text, p_detail text, p_reason text, p_days int, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare k text := regexp_replace(btrim(p_detail), '^[0-9]+ ', ''); id uuid; live boolean;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'flag.explain') then raise exception 'permission_denied: flag.explain'; end if;
  if p_flag not in ('repeated_invoice_amount', 'shared_bank_account') then raise exception 'not_explainable: this flag cannot be explained away'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'reason_required: write why, at least 10 characters'; end if;
  if p_days is null or p_days < 1 or p_days > 365 then raise exception 'bad_days: choose 1 to 365 days'; end if;
  if exists (select 1 from interest_declarations d where d.tenant_id = p_tenant and d.supplier_id = p_supplier and d.identity_id = p_actor and d.relationship <> 'none') then
    raise exception 'conflict_of_interest: you declared a link to this supplier and cannot explain its flags';
  end if;
  select exists (select 1 from core.supplier_flags(p_tenant, p_actor) f where f.supplier_id = p_supplier and f.flag = p_flag and regexp_replace(f.detail, '^[0-9]+ ', '') = k) into live;
  if not live then raise exception 'finding_not_found: this finding is not raised now'; end if;
  insert into flag_explanations (tenant_id, supplier_id, flag, finding_key, reason, explained_by, expires_at)
    values (p_tenant, p_supplier, p_flag, k, btrim(p_reason), p_actor, now() + make_interval(days => p_days)) returning flag_explanations.id into id;
  perform core.log(p_tenant, p_actor, 'flag.explained', 'supplier', p_supplier::text, jsonb_build_object('flag', p_flag, 'days', p_days), p_correlation);
  return id;
end $$;

create function core.withdraw_flag_explanation(p_tenant uuid, p_actor uuid, p_id uuid, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'flag.explain') and not core.has_permission(p_tenant, p_actor, 'audit.read') then raise exception 'permission_denied: flag.explain'; end if;
  update flag_explanations set withdrawn_by = p_actor, withdrawn_at = now() where id = p_id and tenant_id = p_tenant and withdrawn_at is null;
  if not found then raise exception 'explanation_not_found'; end if;
  perform core.log(p_tenant, p_actor, 'flag.explanation_withdrawn', 'flag_explanation', p_id::text, '{}'::jsonb, p_correlation);
end $$;

create function core.active_flag_explanations(p_tenant uuid, p_actor uuid) returns table (id uuid, supplier_id uuid, flag text, finding_key text, reason text, explained_by uuid, expires_at timestamptz)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'audit.read') then raise exception 'permission_denied: audit.read'; end if;
  return query select e.id, e.supplier_id, e.flag, e.finding_key, e.reason, e.explained_by, e.expires_at from flag_explanations e
    where e.tenant_id = p_tenant and e.withdrawn_at is null and e.expires_at > now();
end $$;

reset role;
revoke all on function core.explain_flag(uuid, uuid, uuid, text, text, text, int, text), core.withdraw_flag_explanation(uuid, uuid, uuid, text), core.active_flag_explanations(uuid, uuid) from public;
grant execute on function core.explain_flag(uuid, uuid, uuid, text, text, text, int, text), core.withdraw_flag_explanation(uuid, uuid, uuid, text), core.active_flag_explanations(uuid, uuid) to oasward_app;

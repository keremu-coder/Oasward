-- Oasward core, step 43: a way to close a payment confirmation mismatch honestly.
--   * A confirmation that differs from the instruction stays CONFIRMATION_MISMATCH for good. It is never turned into "paid".
--   * What this step adds is a written, permanent resolution: what was found and what happened, recorded by the owner.
--     The payment state does not change. Nothing here moves money or marks anything paid.
--   * The owner who resolves must not be the person who instructed or the person who confirmed the payment (their entries are what is in question).
--   * One resolution per payment. It cannot be edited or removed. It is in the audit trail.

set role oasward_core;
set search_path = core, pg_temp;

insert into role_permissions (role, permission) values ('owner', 'payment.mismatch_resolve');

create table payment_mismatch_resolutions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  payment_id uuid not null references payments(id),
  outcome text not null check (outcome in ('statement_misread', 'bank_corrected', 'money_returned', 'loss_recorded', 'other_explained')),
  note text not null check (length(btrim(note)) >= 20),
  resolved_by uuid not null references identities(id),
  resolved_at timestamptz not null default now(),
  unique (tenant_id, payment_id)
);
create trigger payment_mismatch_resolutions_no_change before update or delete on payment_mismatch_resolutions for each row execute function core.refuse_change();
alter table payment_mismatch_resolutions enable row level security; alter table payment_mismatch_resolutions force row level security;
create policy tenant_isolation on payment_mismatch_resolutions using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
grant select on payment_mismatch_resolutions to oasward_app;

create function core.resolve_mismatch(p_tenant uuid, p_actor uuid, p_payment uuid, p_outcome text, p_note text) returns text
language plpgsql security definer set search_path = core, pg_temp
as $$
declare p payments;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'payment.mismatch_resolve') then raise exception 'permission_denied: payment.mismatch_resolve'; end if;
  select * into p from payments where id = p_payment and tenant_id = p_tenant for update;
  if not found then raise exception 'payment_not_found'; end if;
  if p.state <> 'CONFIRMATION_MISMATCH' then raise exception 'not_a_mismatch: only a payment whose confirmation did not match can be resolved here'; end if;
  if p_actor in (p.instructed_by, p.confirmed_by) then raise exception 'separation_of_duties: the person who instructed or confirmed this payment cannot resolve its mismatch'; end if;
  if exists (select 1 from payment_mismatch_resolutions where payment_id = p_payment) then raise exception 'already_resolved'; end if;
  if p_note is null or length(btrim(p_note)) < 20 then raise exception 'note_required: write what was found and what was done, in at least 20 characters'; end if;
  insert into payment_mismatch_resolutions (tenant_id, payment_id, outcome, note, resolved_by) values (p_tenant, p_payment, p_outcome, btrim(p_note), p_actor);
  perform core.log(p_tenant, p_actor, 'payment.mismatch_resolved', 'payment', p_payment::text, jsonb_build_object('outcome', p_outcome), 'mismatch-resolution');
  return p_outcome;
end $$;

revoke all on function core.resolve_mismatch(uuid, uuid, uuid, text, text) from public;
grant execute on function core.resolve_mismatch(uuid, uuid, uuid, text, text) to oasward_app;
reset role;

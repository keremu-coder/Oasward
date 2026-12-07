-- Oasward core, step 61: surprise spot-checks on payments that have gone out.
--
-- Studies of workplace fraud find that surprise checks cut losses by about half, because a person who knows a check is coming can prepare for it. An owner
-- or auditor asks for a draw. The database picks payments at random from those instructed, sent, confirmed or reconciled in the last 90 days that have
-- not been picked before, using gen_random_uuid() so nobody can predict or steer the pick. A checker who took no part in a payment (not its requester,
-- approver, instructor, sender, confirmer or reconciler) compares it with the invoice, the delivery record and the bank line and records what they found:
-- matched, could not match, or explained (a difference that has a documented reason). A note on what was compared is required for every result.
-- A result of could-not-match is a reason to ask, not a finding against anyone, and nothing in the system holds, blocks or flags a person because of it.
-- Applied to production only with the founder's approval. The grants run as the function owner (oasward_core), before `reset role`.

set role oasward_core;
set search_path = core, pg_temp;

insert into role_permissions (role, permission) values ('owner', 'spotcheck.draw'), ('auditor', 'spotcheck.draw'), ('owner', 'spotcheck.record'), ('auditor', 'spotcheck.record');

create table spot_checks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  payment_id uuid not null,
  drawn_by uuid not null references identities(id),
  drawn_on date not null default current_date,
  state text not null default 'open' check (state in ('open', 'done')),
  result text check (result in ('matched', 'could_not_match', 'explained')),
  checked_by uuid references identities(id),
  checked_at timestamptz,
  note text not null default '' check (length(note) <= 500),
  check ((state = 'done') = (result is not null)),
  unique (tenant_id, payment_id),
  foreign key (payment_id, tenant_id) references payments (id, tenant_id)
);
alter table spot_checks enable row level security;
alter table spot_checks force row level security;
create policy tenant_isolation on spot_checks using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());

create function core.draw_spot_checks(p_tenant uuid, p_actor uuid, p_count int, p_correlation text) returns int
language plpgsql security definer set search_path = core, pg_temp
as $$
declare drawn int;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'spotcheck.draw') then raise exception 'permission_denied: spotcheck.draw'; end if;
  if p_count is null or p_count < 1 or p_count > 10 then raise exception 'count_invalid: draw between 1 and 10 payments'; end if;
  with picked as (
    select p.id from payments p
     where p.tenant_id = p_tenant and p.state in ('INSTRUCTED', 'SUBMITTED', 'CONFIRMED', 'RECONCILED') and p.created_at > now() - interval '90 days'
       and not exists (select 1 from spot_checks s where s.tenant_id = p_tenant and s.payment_id = p.id)
     order by gen_random_uuid() limit p_count),
  ins as (insert into spot_checks (tenant_id, payment_id, drawn_by) select p_tenant, id, p_actor from picked returning 1)
  select count(*) into drawn from ins;
  perform core.log(p_tenant, p_actor, 'spotcheck.drawn', 'spot_check', 'draw', jsonb_build_object('count', drawn), p_correlation);
  return drawn;
end $$;

create function core.list_spot_checks(p_tenant uuid, p_actor uuid, p_correlation text)
returns table (id uuid, drawn_on date, payment_id uuid, amount_minor bigint, currency char(3), supplier_name text, payment_state text, state text, result text, checked_at timestamptz, note text, can_check boolean)
language plpgsql security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'spotcheck.record') then raise exception 'permission_denied: spotcheck.record'; end if;
  return query
    select s.id, s.drawn_on, s.payment_id, p.amount_minor, p.currency, sp.name, p.state, s.state, s.result, s.checked_at, s.note,
           (s.state = 'open' and p_actor not in (p.requested_by, coalesce(p.approved_by, p.requested_by), coalesce(p.instructed_by, p.requested_by), coalesce(p.submitted_by, p.requested_by), coalesce(p.confirmed_by, p.requested_by), coalesce(p.reconciled_by, p.requested_by)))
      from spot_checks s join payments p on p.id = s.payment_id and p.tenant_id = s.tenant_id left join suppliers sp on sp.id = p.supplier_id and sp.tenant_id = p.tenant_id
     where s.tenant_id = p_tenant order by s.drawn_on desc, s.id limit 200;
end $$;

create function core.record_spot_check(p_tenant uuid, p_actor uuid, p_check uuid, p_result text, p_note text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare s spot_checks; p payments; v_note text := left(btrim(coalesce(p_note, '')), 500);
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'spotcheck.record') then raise exception 'permission_denied: spotcheck.record'; end if;
  if p_result is null or p_result not in ('matched', 'could_not_match', 'explained') then raise exception 'result_invalid: matched, could not match, or explained'; end if;
  select * into s from spot_checks where id = p_check and tenant_id = p_tenant for update;
  if not found then raise exception 'check_not_found'; end if;
  if s.state <> 'open' then raise exception 'check_closed: this check is already recorded'; end if;
  select * into p from payments where id = s.payment_id and tenant_id = p_tenant;
  if p_actor in (p.requested_by, p.approved_by, p.instructed_by, p.submitted_by, p.confirmed_by, p.reconciled_by) then
    raise exception 'separation_of_duties: a person who took part in a payment cannot check it';
  end if;
  if length(v_note) < 20 then raise exception 'note_required: say what you compared, in at least 20 characters'; end if;
  update spot_checks set state = 'done', result = p_result, checked_by = p_actor, checked_at = now(), note = v_note where id = p_check;
  perform core.log(p_tenant, p_actor, 'spotcheck.' || p_result, 'spot_check', p_check::text, jsonb_build_object('payment', s.payment_id), p_correlation);
end $$;

revoke all on function core.draw_spot_checks(uuid, uuid, int, text), core.list_spot_checks(uuid, uuid, text), core.record_spot_check(uuid, uuid, uuid, text, text, text) from public;
grant execute on function core.draw_spot_checks(uuid, uuid, int, text), core.list_spot_checks(uuid, uuid, text), core.record_spot_check(uuid, uuid, uuid, text, text, text) to oasward_app;

reset role;

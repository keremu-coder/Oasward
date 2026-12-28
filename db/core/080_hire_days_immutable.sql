-- Oasward core, step 80: confirmed hire days cannot be silently edited; a correction is a three-person, owner-decided, recorded workflow.
-- (Development migration. NOT approved for production, NOT applied anywhere.)
--
-- Why: the Phase 7 adversarial suite showed that anyone with database administrator rights could change `hire_logs.units` after a day
-- was confirmed, and nothing recorded it. Those units set how much a contractor may claim.
--
-- What this adds:
--   * hire_log_guard (trigger): a logged or confirmed day may change only by (a) the normal LOGGED -> CONFIRMED/REJECTED step, or (b) the
--     owner correction function below. Any other update, and every delete, is refused.
--   * hire_log_history: every change to a hire_logs row is copied (before and after) by a trigger; the history table is append-only.
--   * Correction workflow: request (hire.confirm, not the person who logged the day) -> independent verification (hire.confirm, not the
--     requester, not the logger, not the original confirmer) -> the owner applies or rejects. The owner decision and both earlier steps
--     are written to the audit chain with before and after units.
--   * Payment recalculation control: a correction that would leave fewer confirmed units than the units already claimed (not rejected)
--     is refused until those claims are dealt with; a correction that would pass the agreed units is refused.
--
-- Limit (stated, not hidden): a database administrator who disables the triggers can still change rows. The history, the audit chain and the
-- external anchor (separate work) are what make that visible; this migration does not make administrators powerless.
--
-- Apply as ONE transaction:  psql -v ON_ERROR_STOP=1 --single-transaction -f 080_hire_days_immutable.sql
-- Reverse with db/core/rollback/080_hire_days_immutable.down.sql (history and correction rows are kept as tables unless dropped there).

set role oasward_core;
set search_path = core, pg_temp;

do $check$
begin
  if to_regclass('core.hire_logs') is null or to_regprocedure('core.active_authority(uuid,uuid,uuid)') is null then
    raise exception 'migration_080_needs_earlier_steps: hire_logs or active_authority is missing. Nothing was changed.';
  end if;
end $check$;

create table core.hire_log_corrections (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references core.organizations(id),
  log_id bigint not null references core.hire_logs(id),
  old_units numeric(5, 1) not null,
  new_units numeric(5, 1) not null check (new_units > 0),
  reason text not null check (length(btrim(reason)) >= 10),
  requested_by uuid not null references core.identities(id),
  verified_by uuid references core.identities(id),
  decided_by uuid references core.identities(id),
  decision_reason text,
  state text not null default 'REQUESTED' check (state in ('REQUESTED', 'VERIFIED', 'APPLIED', 'REJECTED')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create unique index one_open_hire_correction on core.hire_log_corrections (log_id) where state in ('REQUESTED', 'VERIFIED');

create table core.hire_log_history (
  id bigint generated always as identity primary key,
  tenant_id uuid not null,
  log_id bigint not null,
  before_row jsonb not null,
  after_row jsonb not null,
  txid bigint not null default txid_current(),
  db_user text not null default current_user,
  recorded_at timestamptz not null default now()
);

alter table core.hire_log_corrections enable row level security;
alter table core.hire_log_history enable row level security;
create policy tenant_isolation on core.hire_log_corrections using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
create policy tenant_isolation on core.hire_log_history using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
grant select on core.hire_log_corrections, core.hire_log_history to oasward_app;

create function core.hire_log_guard() returns trigger
language plpgsql set search_path = core, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'hire_log_append_only: a hire day is never deleted';
  end if;
  if old.state = 'LOGGED' and new.state in ('CONFIRMED', 'REJECTED') and new.confirmed_by is not null
     and (new.id, new.tenant_id, new.agreement_id, new.work_date, new.units, new.note, new.logged_by, new.created_at)
         is not distinct from
         (old.id, old.tenant_id, old.agreement_id, old.work_date, old.units, old.note, old.logged_by, old.created_at) then
    return new;
  end if;
  if old.state = 'CONFIRMED' and new.state = 'CONFIRMED' and coalesce(current_setting('core.hire_correction', true), '') = 'on'
     and (new.id, new.tenant_id, new.agreement_id, new.work_date, new.note, new.logged_by, new.confirmed_by, new.created_at, new.state)
         is not distinct from
         (old.id, old.tenant_id, old.agreement_id, old.work_date, old.note, old.logged_by, old.confirmed_by, old.created_at, old.state) then
    return new;
  end if;
  raise exception 'hire_log_immutable: a logged or confirmed day cannot be edited; use the owner correction workflow';
end $$;

create function core.hire_log_record_history() returns trigger
language plpgsql security definer set search_path = core, pg_temp
as $$
begin
  if to_jsonb(old) is distinct from to_jsonb(new) then
    insert into core.hire_log_history (tenant_id, log_id, before_row, after_row) values (old.tenant_id, old.id, to_jsonb(old), to_jsonb(new));
  end if;
  return new;
end $$;

create function core.hire_history_guard() returns trigger
language plpgsql set search_path = core, pg_temp
as $$
begin
  raise exception 'hire_history_append_only: the history of hire days cannot be changed or removed';
end $$;

create trigger hire_log_guard before update or delete on core.hire_logs for each row execute function core.hire_log_guard();
create trigger hire_log_history after update on core.hire_logs for each row execute function core.hire_log_record_history();
create trigger hire_history_guard before update or delete on core.hire_log_history for each row execute function core.hire_history_guard();
create trigger hire_correction_no_delete before delete on core.hire_log_corrections for each row execute function core.hire_history_guard();

create function core.request_hire_day_correction(p_tenant uuid, p_actor uuid, p_log bigint, p_new_units numeric, p_reason text, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare g hire_logs; c uuid;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'hire.confirm') then raise exception 'permission_denied: hire.confirm'; end if;
  select * into g from hire_logs where id = p_log and tenant_id = p_tenant for update;
  if not found then raise exception 'log_not_found'; end if;
  if g.state <> 'CONFIRMED' then raise exception 'log_out_of_order: only a confirmed day is corrected through this workflow (this one is %)', g.state; end if;
  if p_new_units is null or p_new_units <= 0 or p_new_units > 1 or p_new_units = g.units then raise exception 'units_invalid: give a different number above zero and at most 1'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'reason_required: say why in at least 10 characters'; end if;
  if g.logged_by = p_actor then raise exception 'separation_of_duties: nobody corrects the days they logged'; end if;
  insert into hire_log_corrections (tenant_id, log_id, old_units, new_units, reason, requested_by) values (p_tenant, p_log, g.units, p_new_units, btrim(p_reason), p_actor) returning id into c;
  perform core.log(p_tenant, p_actor, 'hire.correction_requested', 'project', g.agreement_id::text, jsonb_build_object('correction', c, 'log', p_log, 'before_units', g.units, 'after_units', p_new_units), p_correlation);
  return c;
end $$;

create function core.verify_hire_day_correction(p_tenant uuid, p_actor uuid, p_correction uuid, p_decision text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare c hire_log_corrections; g hire_logs;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'hire.confirm') then raise exception 'permission_denied: hire.confirm'; end if;
  if p_decision not in ('verify', 'reject') then raise exception 'bad_decision'; end if;
  select * into c from hire_log_corrections where id = p_correction and tenant_id = p_tenant for update;
  if not found then raise exception 'correction_not_found'; end if;
  if c.state <> 'REQUESTED' then raise exception 'correction_out_of_order: this correction is %', c.state; end if;
  select * into g from hire_logs where id = c.log_id and tenant_id = p_tenant;
  if p_actor in (c.requested_by, g.logged_by, g.confirmed_by) then
    raise exception 'separation_of_duties: the verifier is not the requester, the person who logged the day, or the person who confirmed it';
  end if;
  update hire_log_corrections set state = case p_decision when 'verify' then 'VERIFIED' else 'REJECTED' end, verified_by = p_actor,
    decided_at = case p_decision when 'reject' then now() else null end where id = p_correction;
  perform core.log(p_tenant, p_actor, 'hire.correction_' || p_decision || 'ed', 'project', g.agreement_id::text, jsonb_build_object('correction', p_correction, 'log', c.log_id), p_correlation);
end $$;

create function core.decide_hire_day_correction(p_tenant uuid, p_actor uuid, p_correction uuid, p_decision text, p_reason text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare c hire_log_corrections; g hire_logs; a hire_agreements; confirmed_after numeric; claimed numeric;
begin
  perform core.need_context(p_tenant);
  if core.active_authority(p_tenant, p_actor, null) is null then raise exception 'owner_authority_required: only the owner decides a correction to confirmed hire days'; end if;
  if p_decision not in ('apply', 'reject') then raise exception 'bad_decision'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'reason_required: say why in at least 10 characters'; end if;
  select * into c from hire_log_corrections where id = p_correction and tenant_id = p_tenant for update;
  if not found then raise exception 'correction_not_found'; end if;
  if c.state <> 'VERIFIED' then raise exception 'correction_out_of_order: the owner decides only a verified correction (this one is %)', c.state; end if;
  select * into g from hire_logs where id = c.log_id and tenant_id = p_tenant for update;
  select * into a from hire_agreements where id = g.agreement_id and tenant_id = p_tenant for update;
  if p_decision = 'apply' then
    select coalesce(sum(units), 0) - g.units + c.new_units into confirmed_after from hire_logs where agreement_id = g.agreement_id and tenant_id = p_tenant and state = 'CONFIRMED';
    if confirmed_after > a.agreed_units then raise exception 'beyond_agreed: confirmed units would pass the % agreed', a.agreed_units; end if;
    select coalesce(sum(units), 0) into claimed from hire_claims where agreement_id = g.agreement_id and tenant_id = p_tenant and state <> 'REJECTED';
    if confirmed_after < claimed then raise exception 'claims_exceed_corrected_days: % units are already claimed; deal with those claims first', claimed; end if;
    perform set_config('core.hire_correction', 'on', true);
    update hire_logs set units = c.new_units where id = g.id;
    perform set_config('core.hire_correction', 'off', true);
  end if;
  update hire_log_corrections set state = case p_decision when 'apply' then 'APPLIED' else 'REJECTED' end, decided_by = p_actor, decision_reason = btrim(p_reason), decided_at = now() where id = p_correction;
  perform core.log(p_tenant, p_actor, 'hire.correction_' || p_decision || 'd', 'project', a.project_id::text,
    jsonb_build_object('correction', p_correction, 'log', g.id, 'before_units', c.old_units, 'after_units', c.new_units, 'requested_by', c.requested_by, 'verified_by', c.verified_by), p_correlation);
end $$;

revoke all on function core.request_hire_day_correction(uuid, uuid, bigint, numeric, text, text), core.verify_hire_day_correction(uuid, uuid, uuid, text, text),
  core.decide_hire_day_correction(uuid, uuid, uuid, text, text, text), core.hire_log_guard(), core.hire_log_record_history(), core.hire_history_guard() from public;
grant execute on function core.request_hire_day_correction(uuid, uuid, bigint, numeric, text, text), core.verify_hire_day_correction(uuid, uuid, uuid, text, text),
  core.decide_hire_day_correction(uuid, uuid, uuid, text, text, text) to oasward_app;

reset role;

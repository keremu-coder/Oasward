-- Oasward core, step 18 (Phase 4, slice A): payroll that ghost workers cannot reach.
-- Ghost workers, inflated pay and people who left but are still paid are the classic payroll thefts. Controls in the database:
--  * a worker is added by one person and becomes payable only when a DIFFERENT person confirms in person, with accepted physical evidence
--    from a third person, that the worker exists; the confirmation expires after 365 days (an annual headcount);
--  * two active workers cannot share a bank account number;
--  * a pay change is requested by one person and decided by an owner or director who is not the requester;
--  * a payroll run is prepared by one person, from verified, in-date workers only, and decided by an owner or director who did not prepare it;
--    a total more than 10% above the last approved run needs a written reason; a worker who left after preparation blocks approval;
--  * ending a worker takes effect at once (the safe direction); coming back needs a new worker and a new confirmation;
--  * a read-only watch lists confirmations about to expire, workers waiting too long, and pay far above the usual.
-- No money moves here. Paying out is the bank connector (C11).

set role oasward_core;
set search_path = core, pg_temp;

insert into role_permissions (role, permission) values
  ('owner', 'worker.propose'), ('finance', 'worker.propose'), ('procurement', 'worker.propose'),
  ('owner', 'worker.verify'), ('director', 'worker.verify'), ('auditor', 'worker.verify'),
  ('owner', 'worker.end'), ('finance', 'worker.end'),
  ('finance', 'pay.request'), ('owner', 'pay.request'),
  ('owner', 'pay.decide'), ('director', 'pay.decide'),
  ('finance', 'payroll.prepare'), ('owner', 'payroll.prepare'),
  ('owner', 'payroll.decide'), ('director', 'payroll.decide'),
  ('owner', 'payroll.watch'), ('director', 'payroll.watch'), ('finance', 'payroll.watch'), ('auditor', 'payroll.watch');

create table workers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  name text not null check (length(btrim(name)) >= 3),
  job_title text not null check (length(btrim(job_title)) >= 2),
  monthly_pay_minor bigint not null check (monthly_pay_minor > 0),
  bank_name text not null check (length(btrim(bank_name)) >= 2),
  account_number text not null check (account_number ~ '^[0-9]{10}$'),
  state text not null default 'PROPOSED' check (state in ('PROPOSED', 'VERIFIED', 'LEFT')),
  proposed_by uuid not null references identities(id),
  verified_by uuid references identities(id),
  verified_at timestamptz,
  left_at timestamptz,
  created_at timestamptz not null default now(),
  unique (id, tenant_id)
);
create unique index one_live_worker_per_account on workers (tenant_id, account_number) where state <> 'LEFT';

create table worker_pay_changes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  worker_id uuid not null,
  new_pay_minor bigint not null check (new_pay_minor > 0),
  reason text not null,
  requested_by uuid not null references identities(id),
  state text not null default 'REQUESTED' check (state in ('REQUESTED', 'APPROVED', 'REJECTED')),
  decided_by uuid references identities(id),
  decision_reason text,
  created_at timestamptz not null default now(),
  foreign key (worker_id, tenant_id) references workers (id, tenant_id)
);
create unique index one_open_pay_change on worker_pay_changes (worker_id) where state = 'REQUESTED';

create table payroll_runs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  month text not null check (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  total_minor bigint not null,
  line_count int not null,
  left_out_stale int not null default 0,
  previous_total_minor bigint,
  state text not null default 'PREPARED' check (state in ('PREPARED', 'APPROVED', 'REJECTED')),
  prepared_by uuid not null references identities(id),
  decided_by uuid references identities(id),
  decision_reason text,
  created_at timestamptz not null default now(),
  unique (id, tenant_id),
  unique (tenant_id, month)
);

create table payroll_lines (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references organizations(id),
  run_id uuid not null,
  worker_id uuid not null,
  amount_minor bigint not null check (amount_minor > 0),
  bank_name text not null,
  account_number text not null,
  foreign key (run_id, tenant_id) references payroll_runs (id, tenant_id),
  foreign key (worker_id, tenant_id) references workers (id, tenant_id)
);
create trigger payroll_lines_no_change before update or delete on payroll_lines for each row execute function core.refuse_change();

alter table workers enable row level security; alter table workers force row level security;
create policy tenant_isolation on workers using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
alter table worker_pay_changes enable row level security; alter table worker_pay_changes force row level security;
create policy tenant_isolation on worker_pay_changes using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
alter table payroll_runs enable row level security; alter table payroll_runs force row level security;
create policy tenant_isolation on payroll_runs using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
alter table payroll_lines enable row level security; alter table payroll_lines force row level security;
create policy tenant_isolation on payroll_lines using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());

create function core.propose_worker(p_tenant uuid, p_actor uuid, p_name text, p_title text, p_pay_minor bigint, p_bank text, p_account text, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare w uuid;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'worker.propose') then raise exception 'permission_denied: worker.propose'; end if;
  begin
    insert into workers (tenant_id, name, job_title, monthly_pay_minor, bank_name, account_number, proposed_by)
    values (p_tenant, btrim(p_name), btrim(p_title), p_pay_minor, btrim(p_bank), btrim(p_account), p_actor) returning id into w;
  exception when unique_violation then
    raise exception 'account_shared: another worker who has not left already uses this bank account';
  end;
  perform core.log(p_tenant, p_actor, 'worker.proposed', 'worker', w::text, jsonb_build_object('title', btrim(p_title)), p_correlation);
  return w;
end $$;

create function core.verify_worker(p_tenant uuid, p_actor uuid, p_worker uuid, p_evidence uuid, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare w workers; e evidence_objects;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'worker.verify') then raise exception 'permission_denied: worker.verify'; end if;
  select * into w from workers where id = p_worker and tenant_id = p_tenant for update;
  if not found then raise exception 'worker_not_found'; end if;
  if w.state = 'LEFT' then raise exception 'worker_left: this worker has left'; end if;
  select * into e from evidence_objects where id = p_evidence and tenant_id = p_tenant;
  if not found or e.state <> 'ACCEPTED' or e.evidence_type not in ('inspection', 'physical_measurement')
     or e.subject_type <> 'worker' or e.subject_ref <> p_worker::text then
    raise exception 'worker_evidence_required: attach accepted evidence that you met this worker in person';
  end if;
  if w.verified_at is not null and e.event_at <= w.verified_at then raise exception 'worker_evidence_old: this evidence is not newer than the last confirmation'; end if;
  if p_actor in (w.proposed_by, e.submitted_by) then raise exception 'separation_of_duties: the person who added the worker or supplied the evidence cannot confirm'; end if;
  update workers set state = 'VERIFIED', verified_by = p_actor, verified_at = now() where id = p_worker;
  perform core.log(p_tenant, p_actor, 'worker.verified', 'worker', p_worker::text, '{}'::jsonb, p_correlation, array[p_evidence]);
end $$;

create function core.end_worker(p_tenant uuid, p_actor uuid, p_worker uuid, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare w workers;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'worker.end') then raise exception 'permission_denied: worker.end'; end if;
  select * into w from workers where id = p_worker and tenant_id = p_tenant for update;
  if not found then raise exception 'worker_not_found'; end if;
  if w.state = 'LEFT' then raise exception 'worker_left: already ended'; end if;
  update workers set state = 'LEFT', left_at = now() where id = p_worker;
  update worker_pay_changes set state = 'REJECTED', decided_by = p_actor, decision_reason = 'worker left' where worker_id = p_worker and state = 'REQUESTED';
  perform core.log(p_tenant, p_actor, 'worker.ended', 'worker', p_worker::text, '{}'::jsonb, p_correlation);
end $$;

create function core.request_pay_change(p_tenant uuid, p_actor uuid, p_worker uuid, p_new_pay bigint, p_reason text, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare w workers; c uuid;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'pay.request') then raise exception 'permission_denied: pay.request'; end if;
  if p_new_pay is null or p_new_pay < 1 then raise exception 'amount_invalid'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'reason_required: write why, at least 10 characters'; end if;
  select * into w from workers where id = p_worker and tenant_id = p_tenant for update;
  if not found then raise exception 'worker_not_found'; end if;
  if w.state = 'LEFT' then raise exception 'worker_left: this worker has left'; end if;
  if p_new_pay = w.monthly_pay_minor then raise exception 'no_change: that is the current pay'; end if;
  begin
    insert into worker_pay_changes (tenant_id, worker_id, new_pay_minor, reason, requested_by) values (p_tenant, p_worker, p_new_pay, btrim(p_reason), p_actor) returning id into c;
  exception when unique_violation then
    raise exception 'pay_change_open: a pay change for this worker is already waiting';
  end;
  perform core.log(p_tenant, p_actor, 'pay.change_requested', 'worker', p_worker::text, jsonb_build_object('from', w.monthly_pay_minor, 'to', p_new_pay), p_correlation);
  return c;
end $$;

create function core.decide_pay_change(p_tenant uuid, p_actor uuid, p_change uuid, p_decision text, p_reason text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare c worker_pay_changes;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'pay.decide') then raise exception 'permission_denied: pay.decide'; end if;
  if p_decision not in ('approve', 'reject') then raise exception 'bad_decision'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'reason_required: write why, at least 10 characters'; end if;
  select * into c from worker_pay_changes where id = p_change and tenant_id = p_tenant for update;
  if not found then raise exception 'pay_change_not_found'; end if;
  if c.state <> 'REQUESTED' then raise exception 'pay_change_out_of_order: this change is %', c.state; end if;
  if c.requested_by = p_actor then raise exception 'separation_of_duties: nobody decides their own pay change request'; end if;
  update worker_pay_changes set state = case p_decision when 'approve' then 'APPROVED' else 'REJECTED' end, decided_by = p_actor, decision_reason = btrim(p_reason) where id = p_change;
  if p_decision = 'approve' then update workers set monthly_pay_minor = c.new_pay_minor where id = c.worker_id and tenant_id = p_tenant; end if;
  perform core.log(p_tenant, p_actor, 'pay.change_' || p_decision || 'd', 'worker', c.worker_id::text, jsonb_build_object('to', c.new_pay_minor), p_correlation);
end $$;

create function core.prepare_payroll(p_tenant uuid, p_actor uuid, p_month text, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare r uuid; total bigint; n int; stale int; prev bigint;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'payroll.prepare') then raise exception 'permission_denied: payroll.prepare'; end if;
  if p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'month_invalid: write the month like 2026-11'; end if;
  select coalesce(sum(monthly_pay_minor), 0), count(*) into total, n from workers
   where tenant_id = p_tenant and state = 'VERIFIED' and verified_at > now() - interval '365 days';
  select count(*) into stale from workers where tenant_id = p_tenant and state = 'VERIFIED' and verified_at <= now() - interval '365 days';
  if n = 0 then raise exception 'nobody_payable: there is no verified, in-date worker to pay'; end if;
  select total_minor into prev from payroll_runs where tenant_id = p_tenant and state = 'APPROVED' order by month desc limit 1;
  begin
    insert into payroll_runs (tenant_id, month, total_minor, line_count, left_out_stale, previous_total_minor, prepared_by)
    values (p_tenant, p_month, total, n, stale, prev, p_actor) returning id into r;
  exception when unique_violation then
    raise exception 'run_exists: a payroll run for this month already exists';
  end;
  insert into payroll_lines (tenant_id, run_id, worker_id, amount_minor, bank_name, account_number)
  select p_tenant, r, id, monthly_pay_minor, bank_name, account_number from workers
   where tenant_id = p_tenant and state = 'VERIFIED' and verified_at > now() - interval '365 days';
  perform core.log(p_tenant, p_actor, 'payroll.prepared', 'payroll_run', r::text, jsonb_build_object('month', p_month, 'total', total, 'lines', n, 'left_out_stale', stale), p_correlation);
  return r;
end $$;

create function core.decide_payroll(p_tenant uuid, p_actor uuid, p_run uuid, p_decision text, p_reason text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare r payroll_runs; gone int;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'payroll.decide') then raise exception 'permission_denied: payroll.decide'; end if;
  if p_decision not in ('approve', 'reject') then raise exception 'bad_decision'; end if;
  select * into r from payroll_runs where id = p_run and tenant_id = p_tenant for update;
  if not found then raise exception 'run_not_found'; end if;
  if r.state <> 'PREPARED' then raise exception 'run_out_of_order: this run is %', r.state; end if;
  if r.prepared_by = p_actor then raise exception 'separation_of_duties: nobody approves the payroll they prepared'; end if;
  if p_decision = 'reject' and length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'reason_required: write why'; end if;
  if p_decision = 'approve' then
    select count(*) into gone from payroll_lines l join workers w on w.id = l.worker_id and w.tenant_id = l.tenant_id where l.run_id = p_run and w.state = 'LEFT';
    if gone > 0 then raise exception 'worker_left: % worker(s) left after this run was prepared, prepare it again', gone; end if;
    if r.previous_total_minor is not null and r.total_minor * 10 > r.previous_total_minor * 11 and length(btrim(coalesce(p_reason, ''))) < 10 then
      raise exception 'variance_reason_required: the total is more than 10 percent above the last approved run, write why (10 characters or more)';
    end if;
  end if;
  update payroll_runs set state = case p_decision when 'approve' then 'APPROVED' else 'REJECTED' end, decided_by = p_actor, decision_reason = nullif(btrim(coalesce(p_reason, '')), '') where id = p_run;
  perform core.log(p_tenant, p_actor, 'payroll.' || p_decision || 'd', 'payroll_run', p_run::text, jsonb_build_object('month', r.month, 'total', r.total_minor), p_correlation);
end $$;

create function core.payroll_flags(p_tenant uuid, p_actor uuid) returns table (kind text, worker_id uuid, detail text)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'payroll.watch') then raise exception 'permission_denied: payroll.watch'; end if;
  return query
    select 'expiring'::text, w.id, 'in-person confirmation is older than 300 days and will stop payment at 365'
      from workers w where w.tenant_id = p_tenant and w.state = 'VERIFIED' and w.verified_at <= now() - interval '300 days' and w.verified_at > now() - interval '365 days'
    union all
    select 'expired'::text, w.id, 'in-person confirmation is over a year old, this worker is not being paid'
      from workers w where w.tenant_id = p_tenant and w.state = 'VERIFIED' and w.verified_at <= now() - interval '365 days'
    union all
    select 'waiting'::text, w.id, 'added more than 7 days ago and still not confirmed in person'
      from workers w where w.tenant_id = p_tenant and w.state = 'PROPOSED' and w.created_at < now() - interval '7 days'
    union all
    select 'high_pay'::text, w.id, 'pay is more than 3 times the median of live workers'
      from workers w where w.tenant_id = p_tenant and w.state <> 'LEFT'
       and (select count(*) from workers x where x.tenant_id = p_tenant and x.state <> 'LEFT') >= 5
       and w.monthly_pay_minor > 3 * (select percentile_cont(0.5) within group (order by x.monthly_pay_minor) from workers x where x.tenant_id = p_tenant and x.state <> 'LEFT');
end $$;

reset role;
revoke all on function core.propose_worker(uuid, uuid, text, text, bigint, text, text, text), core.verify_worker(uuid, uuid, uuid, uuid, text), core.end_worker(uuid, uuid, uuid, text),
  core.request_pay_change(uuid, uuid, uuid, bigint, text, text), core.decide_pay_change(uuid, uuid, uuid, text, text, text),
  core.prepare_payroll(uuid, uuid, text, text), core.decide_payroll(uuid, uuid, uuid, text, text, text), core.payroll_flags(uuid, uuid) from public;
grant execute on function core.propose_worker(uuid, uuid, text, text, bigint, text, text, text), core.verify_worker(uuid, uuid, uuid, uuid, text), core.end_worker(uuid, uuid, uuid, text),
  core.request_pay_change(uuid, uuid, uuid, bigint, text, text), core.decide_pay_change(uuid, uuid, uuid, text, text, text),
  core.prepare_payroll(uuid, uuid, text, text), core.decide_payroll(uuid, uuid, uuid, text, text, text), core.payroll_flags(uuid, uuid) to oasward_app;
grant select on core.workers, core.worker_pay_changes, core.payroll_runs, core.payroll_lines to oasward_app;

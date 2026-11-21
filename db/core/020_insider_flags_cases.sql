-- Oasward core, step 20 (Phase 5, slice A): findings that cross modules, and investigation cases.
--  * `insider_flags` is read only. It joins records no single screen sees together: a worker paid into a supplier's bank account,
--    pay after a worker left, a leaver's account given to a new worker, a supplier a staff member declared a link to that was paid,
--    a payment sent to a bank account verified days before, and stock counts that came up short.
--  * A finding is a question, not a verdict. A case records who looked at it and what they decided.
--  * Cases: one open case per finding; notes cannot be edited or removed; a case cannot be closed without at least one note;
--    the person who opened a case cannot close it (an owner or director other than the investigator decides the outcome).

set role oasward_core;
set search_path = core, pg_temp;

insert into role_permissions (role, permission) values
  ('owner', 'case.open'), ('director', 'case.open'), ('auditor', 'case.open'),
  ('owner', 'case.close'), ('director', 'case.close');

create table cases (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  rule text not null check (length(btrim(rule)) >= 3),
  subject_type text not null check (subject_type in ('worker', 'supplier', 'payment', 'stock_item', 'asset', 'project')),
  subject_id uuid not null,
  title text not null check (length(btrim(title)) >= 5),
  state text not null default 'OPEN' check (state in ('OPEN', 'CLOSED')),
  outcome text check (outcome in ('confirmed', 'explained', 'no_action')),
  close_reason text,
  opened_by uuid not null references identities(id),
  opened_at timestamptz not null default now(),
  closed_by uuid references identities(id),
  closed_at timestamptz,
  unique (id, tenant_id),
  check ((state = 'OPEN' and outcome is null and closed_by is null) or (state = 'CLOSED' and outcome is not null and closed_by is not null))
);
create unique index one_open_case_per_finding on cases (tenant_id, rule, subject_id) where state = 'OPEN';

create table case_notes (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references organizations(id),
  case_id uuid not null,
  author uuid not null references identities(id),
  body text not null check (length(btrim(body)) >= 5),
  evidence_id uuid,
  created_at timestamptz not null default now(),
  foreign key (case_id, tenant_id) references cases (id, tenant_id)
);
create trigger case_notes_no_change before update or delete on case_notes for each row execute function core.refuse_change();

alter table cases enable row level security; alter table cases force row level security;
create policy tenant_isolation on cases using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
alter table case_notes enable row level security; alter table case_notes force row level security;
create policy tenant_isolation on case_notes using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
grant select on cases, case_notes to oasward_app;

create function core.insider_flags(p_tenant uuid, p_actor uuid) returns table (rule text, severity text, subject_type text, subject_id uuid, detail text)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'audit.read') then raise exception 'permission_denied: audit.read'; end if;
  return query
  select 'worker_paid_to_supplier_account'::text, 'high'::text, 'worker'::text, w.id, w.name || ' is paid into the same bank account (ending ' || right(w.account_number, 4) || ') as supplier ' || s.name
    from workers w join supplier_bank_accounts a on a.tenant_id = w.tenant_id and a.account_no = w.account_number and a.status <> 'superseded'
    join suppliers s on s.id = a.supplier_id where w.tenant_id = p_tenant and w.state <> 'LEFT'
  union all
  select 'paid_after_leaving', 'high', 'worker', w.id, w.name || ' left on ' || to_char(w.left_at, 'YYYY-MM-DD') || ' but is in the ' || r.month || ' payroll'
    from workers w join payroll_lines l on l.worker_id = w.id and l.tenant_id = w.tenant_id
    join payroll_runs r on r.id = l.run_id and r.tenant_id = l.tenant_id and r.state <> 'REJECTED'
   where w.tenant_id = p_tenant and w.state = 'LEFT' and w.left_at is not null and r.month > to_char(w.left_at, 'YYYY-MM')
  union all
  select 'leaver_account_reused', 'medium', 'worker', n.id, n.name || ' is paid into the account (ending ' || right(n.account_number, 4) || ') of ' || o.name || ', who left'
    from workers n join workers o on o.tenant_id = n.tenant_id and o.account_number = n.account_number and o.id <> n.id and o.state = 'LEFT'
   where n.tenant_id = p_tenant and n.state <> 'LEFT'
  union all
  select 'declared_link_paid', 'high', 'supplier', s.id, s.name || ' has a declared ' || d.relationship || ' link to staff and was paid NGN ' || (sum(p.amount_minor) / 100) || ' in the last 90 days'
    from suppliers s join interest_declarations d on d.supplier_id = s.id and d.relationship <> 'none'
    join payments p on p.supplier_id = s.id and p.tenant_id = s.tenant_id and p.state in ('CONFIRMED', 'RECONCILED') and p.currency = 'NGN' and p.created_at > now() - interval '90 days'
   where s.tenant_id = p_tenant group by s.id, s.name, d.relationship
  union all
  select 'paid_to_new_account', 'medium', 'payment', p.id, 'NGN ' || (p.amount_minor / 100) || ' was sent to an account verified only ' || greatest(0, extract(day from p.created_at - a.verified_at)::int) || ' days before'
    from payments p join supplier_bank_accounts a on a.id = p.bank_account_id
   where p.tenant_id = p_tenant and p.state in ('CONFIRMED', 'RECONCILED', 'APPROVED') and a.verified_at is not null
     and p.created_at >= a.verified_at and p.created_at < a.verified_at + interval '14 days' and p.amount_minor >= 50000000
  union all
  select 'count_came_up_short', 'medium', 'stock_item', i.id, i.name || ': counted ' || c.counted_qty || ' but the books said ' || c.system_qty
    from stock_counts c join stock_items i on i.id = c.item_id
   where c.tenant_id = p_tenant and c.state <> 'MATCHED' and c.system_qty > 0 and c.counted_qty < c.system_qty
     and (c.system_qty - c.counted_qty) * 10 >= c.system_qty and c.created_at > now() - interval '90 days';
end $$;

create function core.open_case(p_tenant uuid, p_actor uuid, p_rule text, p_subject_type text, p_subject uuid, p_title text, p_note text, p_correlation text) returns uuid
language plpgsql security definer set search_path = core, pg_temp
as $$
declare c uuid;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'case.open') then raise exception 'permission_denied: case.open'; end if;
  if length(btrim(coalesce(p_note, ''))) < 5 then raise exception 'note_required: write what you are going to check'; end if;
  if exists (select 1 from cases where tenant_id = p_tenant and rule = p_rule and subject_id = p_subject and state = 'OPEN') then raise exception 'case_already_open: this finding already has an open case'; end if;
  insert into cases (tenant_id, rule, subject_type, subject_id, title, opened_by) values (p_tenant, p_rule, p_subject_type, p_subject, p_title, p_actor) returning id into c;
  insert into case_notes (tenant_id, case_id, author, body) values (p_tenant, c, p_actor, btrim(p_note));
  perform core.log(p_tenant, p_actor, 'case.opened', 'case', c::text, jsonb_build_object('rule', p_rule, 'subject', p_subject), p_correlation);
  return c;
end $$;

create function core.add_case_note(p_tenant uuid, p_actor uuid, p_case uuid, p_body text, p_evidence uuid, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare c cases;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'case.open') then raise exception 'permission_denied: case.open'; end if;
  if length(btrim(coalesce(p_body, ''))) < 5 then raise exception 'note_required: write what you found'; end if;
  select * into c from cases where id = p_case and tenant_id = p_tenant for update;
  if not found then raise exception 'case_not_found'; end if;
  if c.state <> 'OPEN' then raise exception 'case_closed: a closed case takes no more notes'; end if;
  insert into case_notes (tenant_id, case_id, author, body, evidence_id) values (p_tenant, p_case, p_actor, btrim(p_body), p_evidence);
  perform core.log(p_tenant, p_actor, 'case.noted', 'case', p_case::text, '{}'::jsonb, p_correlation);
end $$;

create function core.close_case(p_tenant uuid, p_actor uuid, p_case uuid, p_outcome text, p_reason text, p_correlation text) returns void
language plpgsql security definer set search_path = core, pg_temp
as $$
declare c cases;
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'case.close') then raise exception 'permission_denied: case.close'; end if;
  if p_outcome not in ('confirmed', 'explained', 'no_action') then raise exception 'bad_outcome'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'reason_required: write why, at least 10 characters'; end if;
  select * into c from cases where id = p_case and tenant_id = p_tenant for update;
  if not found then raise exception 'case_not_found'; end if;
  if c.state <> 'OPEN' then raise exception 'case_closed: this case is already closed'; end if;
  if p_actor = c.opened_by then raise exception 'separation_of_duties: the person who opened a case cannot close it'; end if;
  if (select count(*) from case_notes where case_id = p_case and tenant_id = p_tenant and author <> p_actor) < 2 then raise exception 'no_findings: the investigator must have written at least two notes before it can be closed'; end if;
  update cases set state = 'CLOSED', outcome = p_outcome, close_reason = btrim(p_reason), closed_by = p_actor, closed_at = now() where id = p_case;
  perform core.log(p_tenant, p_actor, 'case.closed', 'case', p_case::text, jsonb_build_object('outcome', p_outcome), p_correlation);
end $$;

reset role;
revoke all on function core.insider_flags(uuid, uuid), core.open_case(uuid, uuid, text, text, uuid, text, text, text), core.add_case_note(uuid, uuid, uuid, text, uuid, text), core.close_case(uuid, uuid, uuid, text, text, text) from public;
grant execute on function core.insider_flags(uuid, uuid), core.open_case(uuid, uuid, text, text, uuid, text, text, text), core.add_case_note(uuid, uuid, uuid, text, uuid, text), core.close_case(uuid, uuid, uuid, text, text, text) to oasward_app;

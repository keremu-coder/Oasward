-- Oasward core, step 42: an uploaded file is quarantined until a malware scan says it is clean.
--   * Every uploaded file (storage reference "sealed:...") starts as `pending`. Only a scan result recorded through `record_scan` can make it `clean`.
--   * A file that is pending, failed, infected or from before this step (`legacy_unscanned`) cannot move to VALIDATED, INDEPENDENTLY_VERIFIED or ACCEPTED, so it
--     cannot back a supplier account, a delivery, a payment hold release or anything else. The app also refuses to open it.
--   * A failed scan (engine down, timeout, bad answer) is recorded as `failed`. It never becomes `clean` by itself. An infected file stays infected for good.
--     A later scan can turn `clean` into `infected`, never the other way.
--   * The `simulated` engine exists only for demo companies, the same way SIM- bank references do. A real company can never have a simulated scan.
--   * Every scan attempt is a row nobody can edit or remove, and is in the audit trail.
--   * Evidence with no stored file (a reference to something held elsewhere) has nothing to scan and is `not_applicable`.
-- This step does not scan anything by itself. It makes "clean" something only a recorded scan can say.

-- Runs as the database owner (before the role switch) so the backfill is not hidden by row-level security.
alter table core.evidence_objects
  add column scan_state text not null default 'not_applicable' check (scan_state in ('not_applicable', 'pending', 'clean', 'infected', 'failed', 'legacy_unscanned')),
  add column scan_engine text,
  add column scan_detail text,
  add column scanned_at timestamptz;
update core.evidence_objects set scan_state = 'legacy_unscanned' where storage_ref like 'sealed:%';

set role oasward_core;
set search_path = core, pg_temp;

insert into role_permissions (role, permission) values ('auditor', 'evidence.rescan'), ('owner', 'evidence.rescan'), ('system', 'evidence.rescan');

create table evidence_scans (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  evidence_id uuid not null references evidence_objects(id),
  verdict text not null check (verdict in ('clean', 'infected', 'failed')),
  engine text not null check (engine ~ '^[a-z0-9_.-]{2,40}$'),
  engine_version text,
  detail text not null default '',
  scanned_at timestamptz not null default now()
);
create index evidence_scans_evidence on evidence_scans (tenant_id, evidence_id);
create trigger evidence_scans_no_change before update or delete on evidence_scans for each row execute function core.refuse_change();
alter table evidence_scans enable row level security; alter table evidence_scans force row level security;
create policy tenant_isolation on evidence_scans using (tenant_id = core.current_tenant()) with check (tenant_id = core.current_tenant());
grant select on evidence_scans to oasward_app;

-- A file starts quarantined. A fixture or reference with no stored file has nothing to scan.
create function core.scan_start() returns trigger language plpgsql set search_path = core, pg_temp as $$
begin
  new.scan_state := case when new.storage_ref like 'sealed:%' then 'pending' else 'not_applicable' end;
  new.scan_engine := null; new.scan_detail := null; new.scanned_at := null;
  return new;
end $$;
create trigger a0_scan_start before insert on evidence_objects for each row execute function core.scan_start();

-- Scan fields move only through record_scan.
create function core.scan_write_guard() returns trigger language plpgsql set search_path = core, pg_temp as $$
begin
  if (new.scan_state, new.scan_engine, new.scan_detail, new.scanned_at) is distinct from (old.scan_state, old.scan_engine, old.scan_detail, old.scanned_at)
     and coalesce(current_setting('app.scan_write', true), '') <> 'on' then
    raise exception 'scan_only_by_record_scan: the scan result can only be written by a recorded scan';
  end if;
  return new;
end $$;
create trigger scan_write_guard before update on evidence_objects for each row execute function core.scan_write_guard();

-- The gate: an unscanned, failed or infected file cannot be validated, verified or accepted.
create function core.scan_gate() returns trigger language plpgsql set search_path = core, pg_temp as $$
begin
  if new.state is distinct from old.state and new.state in ('VALIDATED', 'INDEPENDENTLY_VERIFIED', 'ACCEPTED') and new.scan_state not in ('clean', 'not_applicable') then
    raise exception 'evidence_not_scanned: this file has not passed a malware scan (%)', new.scan_state;
  end if;
  return new;
end $$;
create trigger scan_gate before update on evidence_objects for each row execute function core.scan_gate();

create function core.record_scan(p_tenant uuid, p_evidence uuid, p_verdict text, p_engine text, p_engine_version text, p_detail text) returns text
language plpgsql security definer set search_path = core, pg_temp
as $$
declare e evidence_objects; nxt text; actor uuid;
begin
  perform core.need_context(p_tenant);
  select * into e from evidence_objects where id = p_evidence and tenant_id = p_tenant for update;
  if not found then raise exception 'evidence_not_found'; end if;
  if e.storage_ref not like 'sealed:%' then raise exception 'scan_not_applicable: there is no stored file to scan'; end if;
  if p_verdict not in ('clean', 'infected', 'failed') then raise exception 'bad_verdict'; end if;
  if p_engine is null or p_engine !~ '^[a-z0-9_.-]{2,40}$' then raise exception 'engine_required'; end if;
  if p_engine = 'simulated' and not core.is_demo(p_tenant) then raise exception 'simulated_scan_on_real_company: a simulated scan cannot clear a real company''s file'; end if;
  if e.scan_state = 'infected' and p_verdict = 'clean' then raise exception 'infected_stays_infected: a file that was found infected is never cleared'; end if;
  nxt := case
    when p_verdict = 'infected' then 'infected'
    when p_verdict = 'clean' then 'clean'
    when e.scan_state = 'clean' then 'clean'          -- a later scan that could not finish does not undo an earlier clean scan
    else 'failed' end;
  insert into evidence_scans (tenant_id, evidence_id, verdict, engine, engine_version, detail) values (p_tenant, p_evidence, p_verdict, p_engine, p_engine_version, left(coalesce(p_detail, ''), 300));
  perform set_config('app.scan_write', 'on', true);
  update evidence_objects set scan_state = nxt, scan_engine = p_engine, scan_detail = left(coalesce(p_detail, ''), 300), scanned_at = now() where id = p_evidence;
  perform set_config('app.scan_write', 'off', true);
  select m.identity_id into actor from memberships m where m.tenant_id = p_tenant and m.status = 'active' and m.role in ('system', 'owner') order by m.role = 'system' desc, m.created_at limit 1;
  if actor is not null then
    perform core.log(p_tenant, actor, 'evidence.scan_' || p_verdict, 'evidence', p_evidence::text, jsonb_build_object('engine', p_engine, 'state', nxt), 'scan', array[p_evidence]);
  end if;
  if p_verdict = 'infected' then
    perform core.emit(p_tenant, 'evidence.infected', 'evidence-infected-' || p_evidence::text, jsonb_build_object('evidence', p_evidence));
  end if;
  return nxt;
end $$;

-- Files that still need a scan, for a re-scan by a person who may.
create function core.files_to_scan(p_tenant uuid, p_actor uuid) returns table (evidence_id uuid, scan_state text)
language plpgsql stable security definer set search_path = core, pg_temp
as $$
begin
  perform core.need_context(p_tenant);
  if not core.has_permission(p_tenant, p_actor, 'evidence.rescan') then raise exception 'permission_denied: evidence.rescan'; end if;
  return query select e.id, e.scan_state from evidence_objects e where e.tenant_id = p_tenant and e.state <> 'REJECTED' and e.scan_state in ('pending', 'failed', 'legacy_unscanned') order by e.created_at limit 200;
end $$;

revoke all on function core.scan_start(), core.scan_write_guard(), core.scan_gate(), core.record_scan(uuid, uuid, text, text, text, text), core.files_to_scan(uuid, uuid) from public;
grant execute on function core.record_scan(uuid, uuid, text, text, text, text), core.files_to_scan(uuid, uuid) to oasward_app;
reset role;

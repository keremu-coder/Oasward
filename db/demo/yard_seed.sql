-- Demo company seed (shortcut T15): a fictional Port Harcourt fabrication, engineering and marine yard, filled through the REAL functions only,
-- so every rule, refusal, audit entry and finding is the genuine one. All names, numbers and bank accounts are made up.
-- Run it on a demo company only, once. It refuses if the company already has a project. The record is append-only, so a demo company is never deleted: a customer's real data goes in a separate company, never this one (T15).
-- Usage: create the function below in the same session, then: select pg_temp.seed_yard('<tenant id>');
create function pg_temp.seed_yard(p_tenant uuid) returns jsonb
language plpgsql as $$
declare
  own uuid; fin uuid; proc uuid; sto uuid; aud1 uuid; aud2 uuid;
  c text := 'demo-seed';
  fx uuid; s_steel uuid; s_rig uuid; s_fuel uuid; s_weld uuid; a uuid; ev uuid;
  p1 uuid; p2 uuid; p3 uuid; ph uuid;
  cw uuid[] := '{}'; w uuid; i int; sh uuid; h1 uuid; h2 uuid; lg bigint; cl uuid;
  names text[] := array['Sule Musa', 'Tonye Brown', 'Peter Ade', 'Emeka Eze', 'Godwin Amadi', 'Ibinabo Jack'];
  trades text[] := array['Welder', 'Rigger', 'Labourer', 'Fitter', 'Scaffolder', 'Grinder'];
  rates bigint[] := array[2000000, 1800000, 1000000, 1800000, 1500000, 1200000];
  accts text[] := array['2084410011', '2084410022', '3091120033', '3091120044', '1012230055', '1012230066'];
  banks text[] := array['Zenith', 'Access', 'UBA', 'UBA', 'GTBank', 'GTBank'];
begin
  perform core.use_tenant(p_tenant);
  select owner_identity into own from core.legacy_orgs where tenant_id = p_tenant;
  if own is null then raise exception 'not_a_demo_company: no owner is recorded for this company'; end if;
  if exists (select 1 from core.projects where tenant_id = p_tenant) then raise exception 'already_seeded: this company already has projects'; end if;
  -- from here on the database itself knows this is a demonstration company: it cannot release, send, confirm or reconcile a payment (migration 035)
  perform core.mark_demo(p_tenant);
  fin := core.legacy_person(p_tenant, 'amaka', 'Amaka Briggs', 'finance', c);
  proc := core.legacy_person(p_tenant, 'chinedu', 'Chinedu Okoro', 'procurement', c);
  sto := core.legacy_person(p_tenant, 'tunde', 'Tunde Bakare', 'site', c);
  aud1 := core.legacy_person(p_tenant, 'ibrahim', 'Ibrahim Musa', 'counter', c);
  aud2 := core.legacy_person(p_tenant, 'fatima', 'Fatima Lawal', 'counter', c);

  -- suppliers: proposed by procurement, verified by finance, bank account proved by a bank letter that an auditor accepts, interests declared
  for i in 1..4 loop
    a := core.propose_supplier(p_tenant, proc, (array['Delta Steel and Pipe Ltd', 'Harbour Rigging Services', 'Niger Delta Fuel Depot Ltd', 'Rivers Welding Supplies'])[i],
                               (array['RC-1048223', 'RC-0993117', 'RC-1120458', 'RC-0871904'])[i], (array['TIN-20481', 'TIN-19930', 'TIN-22045', 'TIN-18719'])[i], c);
    perform core.verify_supplier(p_tenant, fin, a, c);
    w := core.propose_bank_account(p_tenant, proc, a, (array['Zenith', 'Access', 'First Bank', 'GTBank'])[i], (array['1012345601', '0123456702', '2034567803', '0456789014'])[i],
                                   upper((array['Delta Steel and Pipe Ltd', 'Harbour Rigging Services', 'Niger Delta Fuel Depot Ltd', 'Rivers Welding Supplies'])[i]), c);
    ev := core.submit_evidence(p_tenant, fin, null, 'supplier_bank_account', w::text, 'bank_confirmation', 'bank letter', 's3://demo/bank' || i, sha256(convert_to('demo-bank-' || i, 'UTF8')), now(), null, '', c);
    perform core.advance_evidence(p_tenant, ev, aud1, 'VALIDATED', 'letter matches the account', c);
    perform core.advance_evidence(p_tenant, ev, aud1, 'INDEPENDENTLY_VERIFIED', 'bank called back', c);
    perform core.advance_evidence(p_tenant, ev, aud1, 'ACCEPTED', null, c);
    perform core.verify_bank_account(p_tenant, aud1, w, ev, c);
    perform core.declare_interest(p_tenant, proc, a, 'none', '', c);
    perform core.declare_interest(p_tenant, fin, a, 'none', '', c);
    perform core.declare_interest(p_tenant, own, a, 'none', '', c);
    if i = 1 then s_steel := a; elsif i = 2 then s_rig := a; elsif i = 3 then s_fuel := a; else s_weld := a; end if;
  end loop;

  -- the dollar rate for foreign suppliers: recorded by finance, confirmed by an auditor
  fx := core.record_fx_rate(p_tenant, fin, 'USD', 152000, 'CBN official rate of the day', c);
  perform core.confirm_fx_rate(p_tenant, aud1, fx, c);

  -- projects: two approved by the owner, one still waiting for him
  p1 := core.propose_project(p_tenant, fin, 'FS-01', 'Flowline spool fabrication', 12000000000, sto, c);
  perform core.decide_project(p_tenant, own, p1, 'approve', 'Contract signed and budget checked', c);
  p2 := core.propose_project(p_tenant, proc, 'JR-02', 'Jetty piling repair', 4500000000, proc, c);
  perform core.decide_project(p_tenant, own, p2, 'approve', 'Client work order received', c);
  p3 := core.propose_project(p_tenant, fin, 'BD-03', 'Barge dry-dock refit', 8000000000, sto, c);
  for i in 1..4 loop
    ph := core.propose_phase(p_tenant, sto, p1, (array['ENG', 'PRC', 'FAB', 'TST'])[i], (array['Engineering and drawings', 'Materials procurement', 'Fabrication and welding', 'Testing and dispatch'])[i],
                             (array[800000000, 5500000000, 4000000000, 1000000000])[i]::bigint, c);
    perform core.decide_phase(p_tenant, own, ph, 'approve', 'Phase budget agreed with the project manager', c);
  end loop;

  -- casual crew: added by finance, met in person (photo accepted by an auditor), confirmed by a second auditor
  for i in 1..6 loop
    w := core.propose_casual_worker(p_tenant, fin, names[i], trades[i], rates[i], banks[i], accts[i], c);
    ev := core.submit_evidence(p_tenant, sto, null, 'casual_worker', w::text, 'inspection', 'photo with ' || names[i], 's3://demo/crew' || i, sha256(convert_to('demo-crew-' || i, 'UTF8')), now(), null, '', c);
    perform core.advance_evidence(p_tenant, ev, aud1, 'VALIDATED', 'photo is clear', c);
    perform core.advance_evidence(p_tenant, ev, aud1, 'INDEPENDENTLY_VERIFIED', 'seen on site', c);
    perform core.advance_evidence(p_tenant, ev, aud1, 'ACCEPTED', null, c);
    perform core.verify_casual_worker(p_tenant, aud2, w, ev, c);
    cw := cw || w;
  end loop;
  -- three days of crew sheets, submitted by the store and approved by finance; today's waits for approval
  for i in 1..3 loop
    sh := core.submit_crew_sheet(p_tenant, sto, p1, current_date - (4 - i),
      jsonb_build_array(jsonb_build_object('worker', cw[1], 'days', 1), jsonb_build_object('worker', cw[2], 'days', 1), jsonb_build_object('worker', cw[3], 'days', 1),
                        jsonb_build_object('worker', cw[4], 'days', 1), jsonb_build_object('worker', cw[5], 'days', case when i = 2 then 0.5 else 1 end)), c);
    perform core.decide_crew_sheet(p_tenant, fin, sh, 'approve', 'Matches the gate book for the day', c);
  end loop;
  perform core.submit_crew_sheet(p_tenant, sto, p1, current_date,
    jsonb_build_array(jsonb_build_object('worker', cw[1], 'days', 1), jsonb_build_object('worker', cw[2], 'days', 1), jsonb_build_object('worker', cw[4], 'days', 1), jsonb_build_object('worker', cw[6], 'days', 1)), c);

  -- hired equipment: a crane from Harbour Rigging, three days worked, confirmed, claimed and certified; a fourth day still waiting for confirmation
  h1 := core.propose_hire(p_tenant, proc, p1, s_rig, null, 'EQUIPMENT', '50 tonne crawler crane', 'day', 45000000, 14, c);
  perform core.decide_hire(p_tenant, own, h1, 'approve', 'Rate is within the market range', c);
  for i in 1..3 loop
    lg := core.log_hire_days(p_tenant, sto, h1, current_date - (5 - i), 1, 'Crane on the jetty', c);
    perform core.confirm_hire_days(p_tenant, aud1, lg, 'confirm', c);
  end loop;
  cl := core.submit_hire_claim(p_tenant, fin, h1, 3, 'HRS-2291', c);
  perform core.decide_hire_claim(p_tenant, own, cl, 'approve', 'Three days match the site log', c);
  perform core.log_hire_days(p_tenant, sto, h1, current_date - 1, 1, 'Crane lifting spools', c);
  h2 := core.propose_hire(p_tenant, proc, p2, s_rig, null, 'EQUIPMENT', 'Low-loader truck', 'day', 18000000, 10, c);

  -- monthly staff, and one trap: a store hand paid into a supplier's bank account
  w := core.propose_worker(p_tenant, fin, 'Kelechi Wobo', 'Senior fitter', 28000000, 'Zenith', '2209981100', c);
  w := core.propose_worker(p_tenant, fin, 'Ngozi Harry', 'Store hand', 15000000, 'GTBank', '0456789014', c);   -- the same account as Rivers Welding Supplies

  -- an asset bought and registered with no invoice behind it (a trap)
  perform core.register_asset(p_tenant, sto, 'WM-014', 'Welding machine 400A', 'plant', 350000000, 'Fabrication bay', sto, c);
  perform core.register_asset(p_tenant, sto, 'GEN-003', 'Generator 100kVA', 'plant', 920000000, 'Yard', sto, c);

  -- a large payment held for the owner after a supplier changed bank account (the owner releases it on his phone)
  perform core.create_hold(p_tenant, fin, null, 'invoice', 'PW-0902', 1850000000, 'NGN', 'critical',
    'Supplier changed bank account five days ago and then asked for a large payment', '{}', c);

  return jsonb_build_object('projects', 3, 'suppliers', 4, 'casual_workers', 6, 'hires', 2);
end $$;

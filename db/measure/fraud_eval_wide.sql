-- Wider fraud measurement: insider and procurement fraud types beyond the supplier-invoice patterns in fraud_eval.sql.
-- Same method: every subject has a known label, the detection functions run exactly as the product runs them
-- (core.supplier_flags and core.insider_flags), and each subject is scored against its label.
--   fraud:      detected = a flag named in the scenario's targets is raised on one of the scenario's subjects.
--   legit:      false alarm = any flag on the subject at all.
--   background: ordinary records with seeded random values, to measure how often rules speak up when nothing is wrong.
-- Synthetic, and written by the engineer who knows the rules. A high rate here means "the rules do what they were written to do".
begin;
select setseed(0.2718) \g /dev/null
create temp table ctx as select t.company('EvalWide') as co;
create temp table scen (n serial primary key, pattern text, variant text, kind text, targets text[], subjects uuid[], refused boolean);
set local session_replication_role = replica;

create function pg_temp.c(k text) returns uuid language sql as $$ select ((select co from ctx)->>k)::uuid $$;

create function pg_temp.worker(p_name text, p_acct text, p_state text default 'VERIFIED', p_left timestamptz default null) returns uuid
language plpgsql as $$
declare id uuid := gen_random_uuid();
begin
  insert into core.workers (id, tenant_id, name, job_title, monthly_pay_minor, bank_name, account_number, state, proposed_by, verified_by, verified_at, left_at)
    values (id, pg_temp.c('tenant'), p_name, 'Fitter', 15000000, 'GTBank', p_acct, p_state, pg_temp.c('procurement'), pg_temp.c('finance'), now() - interval '200 days', p_left);
  return id;
end $$;

create function pg_temp.casual(p_name text, p_acct text) returns uuid
language plpgsql as $$
declare id uuid := gen_random_uuid();
begin
  insert into core.casual_workers (id, tenant_id, name, trade, daily_rate_minor, bank_name, account_number, state, proposed_by, verified_by, verified_at)
    values (id, pg_temp.c('tenant'), p_name, 'Welder', 500000, 'GTBank', p_acct, 'VERIFIED', pg_temp.c('procurement'), pg_temp.c('finance'), now() - interval '100 days');
  return id;
end $$;

create function pg_temp.supplier(p_name text, p_acct text, p_reg text default null, p_tax text default null) returns uuid
language plpgsql as $$
declare id uuid := gen_random_uuid();
begin
  insert into core.suppliers (id, tenant_id, name, registration_no, tax_id, status, proposed_by) values (id, pg_temp.c('tenant'), p_name, p_reg, p_tax, 'verified', pg_temp.c('procurement'));
  insert into core.supplier_bank_accounts (tenant_id, supplier_id, bank_name, account_no, account_name, status, proposed_by, verified_by, verified_at)
    values (pg_temp.c('tenant'), id, 'GTBank', p_acct, 'Acct ' || p_name, 'verified', pg_temp.c('procurement'), pg_temp.c('finance'), now() - interval '200 days');
  return id;
end $$;

create temp sequence invseq;
create function pg_temp.invoice(p_sup uuid, p_no text, p_amount bigint, p_days numeric) returns void
language plpgsql as $$
begin
  insert into core.invoices (tenant_id, order_id, supplier_id, invoice_no, quantity, amount_minor, currency, account_no, evidence_id, submitted_by, created_at)
    values (pg_temp.c('tenant'), gen_random_uuid(), p_sup, p_no, 1, p_amount, 'NGN', (select account_no from core.supplier_bank_accounts where supplier_id = p_sup limit 1), gen_random_uuid(), pg_temp.c('procurement'), now() - p_days * interval '1 day');
end $$;

create function pg_temp.payment(p_sup uuid, p_amount bigint, p_cur text, p_days numeric) returns uuid
language plpgsql as $$
declare pid uuid := gen_random_uuid(); b uuid := (select a.id from core.supplier_bank_accounts a where a.supplier_id = p_sup limit 1);
begin
  insert into core.payments (id, tenant_id, invoice_id, order_id, supplier_id, bank_account_id, amount_minor, currency, state, requested_by, created_at)
    values (pid, pg_temp.c('tenant'), gen_random_uuid(), gen_random_uuid(), p_sup, b, p_amount, p_cur, 'CONFIRMED', pg_temp.c('procurement'), now() - p_days * interval '1 day');
  return pid;
end $$;

create function pg_temp.item(p_name text) returns uuid
language plpgsql as $$
declare id uuid := gen_random_uuid();
begin insert into core.stock_items (id, tenant_id, name, unit, created_by) values (id, pg_temp.c('tenant'), p_name, 'bag', pg_temp.c('storekeeper')); return id; end $$;

create function pg_temp.count_(p_item uuid, p_counted int, p_system int, p_days numeric) returns void
language plpgsql as $$
begin
  insert into core.stock_counts (tenant_id, item_id, counted_qty, system_qty, counted_by, evidence_id, state, created_at)
    values (pg_temp.c('tenant'), p_item, p_counted, p_system, pg_temp.c('storekeeper'), gen_random_uuid(), case when p_counted = p_system then 'MATCHED' else 'COUNTED' end, now() - p_days * interval '1 day');
end $$;

create function pg_temp.trip(p_loaded int, p_received int, p_seal_ok boolean) returns uuid
language plpgsql as $$
declare id uuid := gen_random_uuid(); it uuid := pg_temp.item('Cement ' || id); si uuid := gen_random_uuid();
begin
  insert into core.stock_issues (id, tenant_id, item_id, quantity, purpose, state, requested_by) values (si, pg_temp.c('tenant'), it, p_loaded, 'site works', 'ISSUED', pg_temp.c('procurement'));
  insert into core.trips (id, tenant_id, asset_id, driver, origin, destination, cargo, planned_qty, state, planned_by, loaded_by, loaded_qty, received_by, received_qty, seal_intact, stock_issue_id)
    values (id, pg_temp.c('tenant'), gen_random_uuid(), pg_temp.c('storekeeper'), 'Yard', 'Site', 'Cement', p_loaded, 'DELIVERED', pg_temp.c('procurement'), pg_temp.c('storekeeper'), p_loaded, pg_temp.c('procurement'), p_received, p_seal_ok, si);
  return it;
end $$;

create function pg_temp.asset(p_tag text, p_cost bigint, p_days numeric, p_by uuid default null) returns uuid
language plpgsql as $$
declare id uuid := gen_random_uuid();
begin
  insert into core.assets (id, tenant_id, tag, description, cost_minor, location, custodian, state, created_by, created_at, invoice_id)
    values (id, pg_temp.c('tenant'), p_tag, 'Generator', p_cost, 'Yard', pg_temp.c('storekeeper'), 'IN_USE', coalesce(p_by, pg_temp.c('procurement')), now() - p_days * interval '1 day', null);
  return id;
end $$;

create function pg_temp.cert(p_heat text, p_sup uuid) returns uuid
language plpgsql as $$
declare it uuid := pg_temp.item('Rebar ' || gen_random_uuid()); po uuid := gen_random_uuid(); d uuid := gen_random_uuid();
begin
  insert into core.purchase_orders (id, tenant_id, requisition_id, supplier_id, bank_account_id, amount_minor, currency, state, created_by) values (po, pg_temp.c('tenant'), gen_random_uuid(), p_sup, gen_random_uuid(), 100000000, 'NGN', 'APPROVED', pg_temp.c('procurement'));
  insert into core.deliveries (id, tenant_id, order_id, expected_qty, expected_on, authorized_by, state) values (d, pg_temp.c('tenant'), po, 10, current_date, pg_temp.c('procurement'), 'RECEIVED');
  insert into core.material_certificates (tenant_id, item_id, delivery_id, cert_no, heat_no, quantity, evidence_id, recorded_by) values (pg_temp.c('tenant'), it, d, 'C-' || d, p_heat, 10, gen_random_uuid(), pg_temp.c('storekeeper'));
  return it;
end $$;

-- A scenario the database is meant to refuse outright: the second insert must fail. Recorded as kind 'prevented'; hit = it was refused.
create function pg_temp.prevent(p_pattern text, p_variant text, p_first text, p_acct text, p_second text, p_second_state text, p_casual boolean) returns void
language plpgsql as $$
declare ok boolean := false;
begin
  if p_casual then perform pg_temp.casual(p_first, p_acct); else perform pg_temp.worker(p_first, p_acct); end if;
  begin
    if p_casual then perform pg_temp.casual(p_second, p_acct); else perform pg_temp.worker(p_second, p_acct, p_second_state); end if;
  exception when unique_violation then ok := true; end;
  insert into scen (pattern, variant, kind, targets, subjects, refused) values (p_pattern, p_variant, 'prevented', '{}', '{}', ok);
end $$;

create function pg_temp.add(p_pattern text, p_variant text, p_kind text, p_targets text[], p_subjects uuid[]) returns void
language sql as $$ insert into scen (pattern, variant, kind, targets, subjects) values (p_pattern, p_variant, p_kind, p_targets, p_subjects) $$;

do $$
declare a uuid; b uuid; c uuid; s uuid; s2 uuid; it uuid; k int; p1 uuid; p2 uuid; p3 uuid; proj uuid := gen_random_uuid(); run uuid; cs uuid;
begin
  -- ===== Ghost workers and padded payroll
  perform pg_temp.prevent('ghost worker', 'G1 two active workers on one account', 'Adaeze Nwosu', '3000000001', 'Bright Eze', 'VERIFIED', false);
  perform pg_temp.prevent('ghost worker', 'G1b EVASION: the second worker is only proposed, not verified', 'Chika Obi', '3000000002', 'Dayo Ade', 'PROPOSED', false);
  a := pg_temp.worker('Emeka Okafor', '3000000003'); b := pg_temp.worker('Emeka Okafor', '3000000004');
  perform pg_temp.add('duplicate person', 'G2 same name twice, different accounts', 'fraud', '{duplicate_worker_name}', array[a, b]);
  a := pg_temp.worker('Chidi Okafor', '3000000005'); b := pg_temp.worker('OKAFOR  chidi', '3000000006');
  perform pg_temp.add('duplicate person', 'G2b EVASION: name order, case and spacing changed', 'fraud', '{duplicate_worker_name}', array[a, b]);
  a := pg_temp.worker('Fola Bello', '3000000007'); s := pg_temp.supplier('Bello Works', '3000000007');
  perform pg_temp.add('staff is supplier', 'G3 worker paid into a supplier account', 'fraud', '{worker_paid_to_supplier_account}', array[a]);
  a := pg_temp.worker('Gbenga Lawal', '3000000008', 'LEFT', now() - interval '70 days');
  run := gen_random_uuid(); insert into core.payroll_runs (id, tenant_id, month, total_minor, line_count, state, prepared_by) values (run, pg_temp.c('tenant'), to_char(now(), 'YYYY-MM'), 15000000, 1, 'APPROVED', pg_temp.c('finance'));
  insert into core.payroll_lines (tenant_id, run_id, worker_id, amount_minor, bank_name, account_number) values (pg_temp.c('tenant'), run, a, 15000000, 'GTBank', '3000000008');
  perform pg_temp.add('paid after leaving', 'G4 a leaver still in this month''s payroll', 'fraud', '{paid_after_leaving}', array[a]);
  a := pg_temp.worker('Hauwa Musa', '3000000009', 'LEFT', now() - interval '40 days'); b := pg_temp.worker('Ibrahim Sani', '3000000009');
  perform pg_temp.add('paid after leaving', 'G5 new hire paid into a leaver''s account', 'fraud', '{leaver_account_reused}', array[b]);
  a := pg_temp.worker('Jide Coker', '3000000010', 'LEFT', now() - interval '40 days'); b := pg_temp.casual('Kunle Coker', '3000000010');
  perform pg_temp.add('paid after leaving', 'G5b EVASION: a casual worker is paid into a leaver''s account', 'fraud', '{casual_account_matches}', array[b]);

  -- ===== Casual labour
  perform pg_temp.prevent('casual labour', 'H1 two casual workers on one account', 'Lanre A', '3100000001', 'Lanre B', 'VERIFIED', true);
  a := pg_temp.casual('Musa C', '3100000002'); s := pg_temp.supplier('Musa Supplies', '3100000002');
  perform pg_temp.add('casual labour', 'H2 casual worker paid into a supplier account', 'fraud', '{casual_account_matches}', array[a]);
  for k in 1..6 loop insert into core.crew_sheets (tenant_id, project_id, work_date, line_count, total_minor, state, submitted_by) values (pg_temp.c('tenant'), proj, current_date - 30 - k, 8, 4000000, 'APPROVED', pg_temp.c('storekeeper')); end loop;
  insert into core.crew_sheets (id, tenant_id, project_id, work_date, line_count, total_minor, state, submitted_by) values (gen_random_uuid(), pg_temp.c('tenant'), proj, current_date - 1, 22, 11000000, 'SUBMITTED', pg_temp.c('storekeeper'));
  insert into core.projects (id, tenant_id, code, name, budget_minor, manager, state, proposed_by) values (proj, pg_temp.c('tenant'), 'PRJ-H3', 'Wall', 90000000000, pg_temp.c('procurement'), 'ACTIVE', pg_temp.c('procurement'));
  perform pg_temp.add('casual labour', 'H3 crew sheet nearly three times the usual', 'fraud', '{casual_sheet_spike}', array[proj]);
  proj := gen_random_uuid();
  for k in 1..6 loop insert into core.crew_sheets (tenant_id, project_id, work_date, line_count, total_minor, state, submitted_by) values (pg_temp.c('tenant'), proj, current_date - 30 - k, 8, 4000000, 'APPROVED', pg_temp.c('storekeeper')); end loop;
  insert into core.crew_sheets (tenant_id, project_id, work_date, line_count, total_minor, state, submitted_by) values (pg_temp.c('tenant'), proj, current_date - 1, 13, 6500000, 'SUBMITTED', pg_temp.c('storekeeper'));
  insert into core.projects (id, tenant_id, code, name, budget_minor, manager, state, proposed_by) values (proj, pg_temp.c('tenant'), 'PRJ-H4', 'Road', 90000000000, pg_temp.c('procurement'), 'ACTIVE', pg_temp.c('procurement'));
  perform pg_temp.add('casual labour', 'H4 EVASION: crew sheet padded to 1.6 times the usual', 'fraud', '{casual_sheet_spike}', array[proj]);

  -- ===== Suppliers
  s := pg_temp.supplier('Shell One', '3200000001', 'RC 445566', 'TIN-9001'); s2 := pg_temp.supplier('Shell Two', '3200000002', 'RC 445566', 'TIN-9002');
  perform pg_temp.add('shell suppliers', 'S1 two suppliers with one registration number', 'fraud', '{supplier_shared_identity}', array[s, s2]);
  s := pg_temp.supplier('Shell Three', '3200000003', 'RC 778899', 'TIN-7001'); s2 := pg_temp.supplier('Shell Four', '3200000004', 'rc778899 ', 'TIN-7002');
  perform pg_temp.add('shell suppliers', 'S1b EVASION: registration number spelled differently', 'fraud', '{supplier_shared_identity}', array[s, s2]);
  s := pg_temp.supplier('Shell Five', '3200000005', 'RC 111000', 'TIN-5555'); s2 := pg_temp.supplier('Shell Six', '3200000006', 'RC 111001', 'TIN-5555');
  perform pg_temp.add('shell suppliers', 'S1c two suppliers with one tax number', 'fraud', '{supplier_shared_identity}', array[s, s2]);
  s := pg_temp.supplier('Dup Invoice Co', '3200000007'); perform pg_temp.invoice(s, 'INV-0042', 55500000, 20); perform pg_temp.invoice(s, 'inv 0042', 55500000, 2);
  perform pg_temp.add('duplicate billing', 'S2 same invoice number re-typed', 'fraud', '{duplicate_invoice_number}', array[s]);
  s := pg_temp.supplier('Dup Invoice Two', '3200000008'); perform pg_temp.invoice(s, 'A/778', 55500000, 20); perform pg_temp.invoice(s, 'A778', 56000000, 2);
  perform pg_temp.add('duplicate billing', 'S2b EVASION: same invoice number re-typed, amount changed by 1 percent', 'fraud', '{duplicate_invoice_number}', array[s]);
  s := pg_temp.supplier('Linked Dollar Co', '3200000009');
  insert into core.interest_declarations (tenant_id, identity_id, supplier_id, relationship, note) values (pg_temp.c('tenant'), pg_temp.c('procurement'), s, 'family', 'cousin');
  perform pg_temp.payment(s, 9000000, 'NGN', 10);
  perform pg_temp.add('conflict of interest', 'S3 payments to a declared relative', 'fraud', '{declared_link_paid}', array[s]);
  s := pg_temp.supplier('Linked Dollar Two', '3200000010');
  insert into core.interest_declarations (tenant_id, identity_id, supplier_id, relationship, note) values (pg_temp.c('tenant'), pg_temp.c('procurement'), s, 'family', 'brother');
  perform pg_temp.payment(s, 6000000, 'USD', 10);
  perform pg_temp.add('conflict of interest', 'S3b EVASION: payments to a declared relative made in dollars', 'fraud', '{declared_link_paid}', array[s]);
  s := pg_temp.supplier('Fresh Account Co', '3200000011'); update core.supplier_bank_accounts set verified_at = now() - interval '4 days' where supplier_id = s;
  p1 := pg_temp.payment(s, 90000000, 'NGN', 1);
  perform pg_temp.add('new account paid', 'S4 large payment 3 days after the account was verified', 'fraud', '{paid_to_new_account}', array[s, p1]);
  s := pg_temp.supplier('Fresh Account Two', '3200000012'); update core.supplier_bank_accounts set verified_at = now() - interval '9 days' where supplier_id = s;
  p1 := pg_temp.payment(s, 30000000, 'NGN', 3); p2 := pg_temp.payment(s, 30000000, 'NGN', 2); p3 := pg_temp.payment(s, 30000000, 'NGN', 1);
  perform pg_temp.add('new account paid', 'S4b EVASION: three payments of 300k, each under the single-payment bar, to an account verified days earlier', 'fraud', '{paid_to_new_account}', array[s, p1, p2, p3]);
  s := pg_temp.supplier('Steel A', '3200000013'); s2 := pg_temp.supplier('Steel B', '3200000014');
  a := pg_temp.cert('H-4412', s); b := pg_temp.cert('H-4412', s2);
  perform pg_temp.add('forged certificate', 'S5 one heat number on certificates from two suppliers', 'fraud', '{heat_number_reused}', array[a, b]);
  s := pg_temp.supplier('Steel C', '3200000015'); s2 := pg_temp.supplier('Steel D', '3200000016');
  a := pg_temp.cert('H-5513', s); b := pg_temp.cert('h5513 ', s2);
  perform pg_temp.add('forged certificate', 'S5b EVASION: heat number punctuation and case changed', 'fraud', '{heat_number_reused}', array[a, b]);

  -- ===== Stock, transport, assets
  it := pg_temp.item('Cement A'); perform pg_temp.count_(it, 70, 100, 5);
  perform pg_temp.add('stock theft', 'T1 one count 30 percent short', 'fraud', '{count_came_up_short}', array[it]);
  it := pg_temp.item('Cement B'); perform pg_temp.count_(it, 94, 100, 60); perform pg_temp.count_(it, 188, 200, 40); perform pg_temp.count_(it, 141, 150, 20); perform pg_temp.count_(it, 235, 250, 3);
  perform pg_temp.add('stock theft', 'T1b EVASION: about 6 percent short at four counts in a row', 'fraud', '{count_came_up_short,count_short_repeatedly}', array[it]);
  it := pg_temp.trip(100, 80, true);
  perform pg_temp.add('transport theft', 'T2 delivery 20 short', 'fraud', '{stock_short_on_delivery}', array[it]);
  it := pg_temp.trip(100, 100, false);
  perform pg_temp.add('transport theft', 'T2b EVASION: right quantity but the seal was broken', 'fraud', '{trip_seal_broken}', array[it]);
  a := pg_temp.asset('GEN-1', 250000000, 10);
  perform pg_temp.add('fake asset', 'T3 generator of 2.5m with no invoice', 'fraud', '{asset_without_invoice}', array[a]);
  a := pg_temp.asset('GEN-2', 40000000, 12); b := pg_temp.asset('GEN-3', 40000000, 9); c := pg_temp.asset('GEN-4', 40000000, 5);
  perform pg_temp.add('fake asset', 'T3b EVASION: three assets of 400k with no invoice, same person, same month', 'fraud', '{asset_without_invoice,assets_without_invoice_many}', array[a, b, c]);


  -- ===== HOLDOUT: variants written AFTER migration 064 was fixed, never used to tune a rule. They are what a person trying to get past the rules might try next.
  -- Results here are reported separately and must not be folded into the headline. Once a miss is fixed the scenario moves up into the tuned set above, and the holdout must be rewritten.
  a := pg_temp.worker('Tobi Adewale', '5000000001'); b := pg_temp.worker('Tobi Olu Adewale', '5000000002');
  perform pg_temp.add('holdout: duplicate person', 'O1 same person, a middle name added', 'fraud', '{duplicate_worker_name}', array[a, b]);
  a := pg_temp.worker('Chinedu Okafor', '5000000003'); b := pg_temp.worker('Chinedu Okafo', '5000000004');
  perform pg_temp.add('holdout: duplicate person', 'O2 same person, one letter dropped', 'fraud', '{duplicate_worker_name}', array[a, b]);
  s := pg_temp.supplier('Alloy A', '5100000001'); s2 := pg_temp.supplier('Alloy B', '5100000002');
  a := pg_temp.cert('H-04412X', s); b := pg_temp.cert('H4412X', s2);
  perform pg_temp.add('holdout: forged certificate', 'O3 heat number with a leading zero added', 'fraud', '{heat_number_reused}', array[a, b]);
  s := pg_temp.supplier('Shell Seven', '5100000003', 'RC123456', 'TIN-6001'); s2 := pg_temp.supplier('Shell Eight', '5100000004', 'RC 123456', 'TIN-6002');
  perform pg_temp.add('holdout: shell suppliers', 'O4 registration number with the space removed', 'fraud', '{supplier_shared_identity}', array[s, s2]);
  it := pg_temp.item('Cement O5'); perform pg_temp.count_(it, 193, 200, 70); perform pg_temp.count_(it, 386, 400, 45); perform pg_temp.count_(it, 579, 600, 25); perform pg_temp.count_(it, 772, 800, 4);
  perform pg_temp.add('holdout: stock theft', 'O5 3.5 percent short at four counts in a row', 'fraud', '{count_came_up_short,count_short_repeatedly}', array[it]);
  proj := gen_random_uuid();
  for k in 1..6 loop insert into core.crew_sheets (tenant_id, project_id, work_date, line_count, total_minor, state, submitted_by) values (pg_temp.c('tenant'), proj, current_date - 30 - k, 10, 5000000, 'APPROVED', pg_temp.c('storekeeper')); end loop;
  insert into core.crew_sheets (tenant_id, project_id, work_date, line_count, total_minor, state, submitted_by) values (pg_temp.c('tenant'), proj, current_date - 1, 14, 7000000, 'SUBMITTED', pg_temp.c('storekeeper'));
  insert into core.projects (id, tenant_id, code, name, budget_minor, manager, state, proposed_by) values (proj, pg_temp.c('tenant'), 'PRJ-O6', 'Bridge', 90000000000, pg_temp.c('procurement'), 'ACTIVE', pg_temp.c('procurement'));
  perform pg_temp.add('holdout: casual labour', 'O6 crew sheet padded to 1.4 times the usual', 'fraud', '{casual_sheet_spike}', array[proj]);
  a := pg_temp.asset('PMP-1', 50000000, 6, pg_temp.c('procurement')); b := pg_temp.asset('PMP-2', 50000000, 5, pg_temp.c('procurement')); c := pg_temp.asset('PMP-3', 50000000, 4, pg_temp.c('finance'));
  perform pg_temp.add('holdout: fake asset', 'O7 three assets of 500k with no invoice, registered by two people', 'fraud', '{asset_without_invoice,assets_without_invoice_many}', array[a, b, c]);
  s := pg_temp.supplier('Late Account Co', '5100000005'); update core.supplier_bank_accounts set verified_at = now() - interval '25 days' where supplier_id = s;
  p1 := pg_temp.payment(s, 120000000, 'NGN', 4);
  perform pg_temp.add('holdout: new account paid', 'O8 large payment 21 days after the account was verified', 'fraud', '{paid_to_new_account}', array[s, p1]);
  s := pg_temp.supplier('Old Link Co', '5100000006');
  insert into core.interest_declarations (tenant_id, identity_id, supplier_id, relationship, note) values (pg_temp.c('tenant'), pg_temp.c('procurement'), s, 'family', 'uncle');
  p1 := pg_temp.payment(s, 9000000, 'NGN', 100);
  perform pg_temp.add('holdout: conflict of interest', 'O9 payment to a declared relative 100 days ago', 'fraud', '{declared_link_paid}', array[s, p1]);
  a := pg_temp.worker('Sade Pinheiro', '5200000001'); s := pg_temp.supplier('Pinheiro Trading', '5200000001');
  update core.supplier_bank_accounts set status = 'superseded' where supplier_id = s;
  insert into core.supplier_bank_accounts (tenant_id, supplier_id, bank_name, account_no, account_name, status, proposed_by, verified_by, verified_at) values (pg_temp.c('tenant'), s, 'Access', '5200000002', 'new', 'verified', pg_temp.c('procurement'), pg_temp.c('finance'), now() - interval '90 days');
  perform pg_temp.add('holdout: staff is supplier', 'O10 worker paid into the supplier''s earlier account, since replaced', 'fraud', '{worker_paid_to_supplier_account}', array[a]);
  s := pg_temp.supplier('Quiet Cluster Co', '5100000007');
  perform pg_temp.invoice(s, 'Q-1', 62000000, 40); perform pg_temp.invoice(s, 'Q-2', 64000000, 20); perform pg_temp.invoice(s, 'Q-3', 66000000, 3);
  perform pg_temp.add('holdout: just under limit', 'O11 three invoices of 620k, 640k and 660k (6 percent apart)', 'fraud', '{invoices_just_under_limit,invoices_split_under_limit,invoices_clustered_large}', array[s]);
  it := pg_temp.trip(100, 99, true);
  perform pg_temp.add('holdout: transport theft', 'O12 one unit short of 100', 'fraud', '{stock_short_on_delivery}', array[it]);
  a := pg_temp.asset('KLN-1', 120000000, 8); update core.assets set state = 'DISPOSAL_PENDING' where id = a;
  perform pg_temp.add('holdout: fake asset', 'O13 asset of 1.2m with no invoice, already marked for disposal', 'fraud', '{asset_without_invoice}', array[a]);
  s := pg_temp.supplier('Round Sum Co', '5100000008');
  perform pg_temp.invoice(s, 'R-1', 50000000, 50); perform pg_temp.invoice(s, 'R-2', 60000000, 30); perform pg_temp.invoice(s, 'R-3', 70000000, 10); perform pg_temp.invoice(s, 'R-4', 80000000, 2);
  perform pg_temp.add('holdout: round sums', 'O14 every invoice a round number of hundred thousands', 'fraud', '{round_sum_invoices}', array[s]);

  -- ===== Legitimate look-alikes (any flag is a false alarm)
  -- (A married couple on one joint account cannot be recorded at all: the database refuses two live workers on one account.)
  a := pg_temp.worker('John Okoro', '3300000002'); b := pg_temp.worker('John Okoro', '3300000003');
  perform pg_temp.add('look-alike', 'L2 two different people with a common name', 'legit', '{}', array[a, b]);
  a := pg_temp.worker('Kemi Lawson', '3300000004', 'LEFT', now() - interval '400 days');
  perform pg_temp.add('look-alike', 'L3 a leaver, not in any later payroll', 'legit', '{}', array[a]);
  it := pg_temp.item('Cement L4'); perform pg_temp.count_(it, 97, 100, 40); perform pg_temp.count_(it, 196, 200, 20); perform pg_temp.count_(it, 247, 250, 3);
  perform pg_temp.add('look-alike', 'L4 3 percent short three times (normal wastage)', 'legit', '{}', array[it]);
  it := pg_temp.trip(100, 100, true);
  perform pg_temp.add('look-alike', 'L5 delivery in full, seal intact', 'legit', '{}', array[it]);
  s := pg_temp.supplier('Honest Two Ltd', '3300000005', 'RC 300300', 'TIN-3001'); s2 := pg_temp.supplier('Honest Three Ltd', '3300000006', 'RC 300301', 'TIN-3002');
  perform pg_temp.add('look-alike', 'L6 two suppliers with similar but different registration numbers', 'legit', '{}', array[s, s2]);
  s := pg_temp.supplier('Honest Invoices', '3300000007'); perform pg_temp.invoice(s, 'INV-0100', 12300000, 30); perform pg_temp.invoice(s, 'INV-0101', 45600000, 10);
  perform pg_temp.add('look-alike', 'L7 ordinary consecutive invoice numbers', 'legit', '{}', array[s]);
  a := pg_temp.asset('GEN-9', 40000000, 3); update core.assets set invoice_id = gen_random_uuid() where id = a;
  perform pg_temp.add('look-alike', 'L8 asset of 400k with an invoice', 'legit', '{}', array[a]);
  s := pg_temp.supplier('Honest Fresh Co', '3300000008'); update core.supplier_bank_accounts set verified_at = now() - interval '60 days' where supplier_id = s; perform pg_temp.payment(s, 90000000, 'NGN', 1);
  perform pg_temp.add('look-alike', 'L9 large payment to an account verified two months ago', 'legit', '{}', array[s]);

  -- ===== Background: ordinary records, nothing wrong
  for k in 1..60 loop
    a := pg_temp.worker((array['Tunde','Bola','Amaka','Segun','Ifeoma','Musa','Halima','Kelechi','Yemi','Ngozi','Sola','Uche'])[1 + ((k - 1) % 12)] || ' ' || (array['Adeyemi','Balogun','Chukwu','Danjuma','Eze'])[1 + ((k - 1) / 12)], lpad((4000000000 + k)::text, 10, '0'));
    perform pg_temp.add('background workers', 'ordinary worker', 'background', '{}', array[a]);
  end loop;
  for k in 1..20 loop
    a := pg_temp.casual((array['Ibe','Femi','Wale','Chidi'])[1 + ((k - 1) % 4)] || ' ' || (array['Okoye','Lawal','Nwachukwu','Bello','Aliyu'])[1 + ((k - 1) / 4)], lpad((4100000000 + k)::text, 10, '0'));
    perform pg_temp.add('background casual', 'ordinary casual worker', 'background', '{}', array[a]);
  end loop;
  for k in 1..40 loop
    it := pg_temp.item('Bg item ' || k);
    for a in select gen_random_uuid() from generate_series(1, 6) loop null; end loop;
    perform pg_temp.count_(it, 100 - floor(random() * 4)::int, 100, 50); perform pg_temp.count_(it, 200 - floor(random() * 7)::int, 200, 35); perform pg_temp.count_(it, 150 + floor(random() * 3)::int - 1, 150, 20); perform pg_temp.count_(it, 80, 80, 8);
    perform pg_temp.add('background stock', 'ordinary item, counts within 3 percent', 'background', '{}', array[it]);
  end loop;
  for k in 1..30 loop
    it := pg_temp.trip(100, 100, true); perform pg_temp.add('background trips', 'ordinary delivery', 'background', '{}', array[it]);
  end loop;
  for k in 1..40 loop
    s := pg_temp.supplier('Bg Supplier ' || k, lpad((4200000000 + k)::text, 10, '0'), 'RC ' || (900000 + k), 'TIN-' || (800000 + k));
    perform pg_temp.invoice(s, 'INV-' || (1000 + k), floor(1000000 + random() * 20000000)::bigint, 60); perform pg_temp.invoice(s, 'INV-' || (2000 + k), floor(1000000 + random() * 20000000)::bigint, 25); perform pg_temp.invoice(s, 'INV-' || (3000 + k), floor(1000000 + random() * 20000000)::bigint, 5);
    perform pg_temp.add('background suppliers', 'ordinary supplier', 'background', '{}', array[s]);
  end loop;
end $$;

set local session_replication_role = origin;
create temp table flagged as
  select f.flag as rule, f.supplier_id as subject, f.detail from core.supplier_flags(pg_temp.c('tenant'), pg_temp.c('auditor')) f
  union all select i.rule, i.subject_id, i.detail from core.insider_flags(pg_temp.c('tenant'), pg_temp.c('auditor')) i;
create temp table scored as
  select s.*, coalesce((select array_agg(distinct f.rule order by f.rule) from flagged f where f.subject = any (s.subjects)), '{}') as raised,
         case when s.kind = 'fraud' then exists (select 1 from flagged f where f.subject = any (s.subjects) and f.rule = any (s.targets))
              else exists (select 1 from flagged f where f.subject = any (s.subjects)) end as hit
    from scen s;
update scored set hit = coalesce(refused, false) where kind = 'prevented';

\echo
\echo === Scenario by scenario
select kind, variant, case when kind = 'prevented' then case when hit then 'REFUSED by the database' else 'NOT REFUSED' end when kind = 'fraud' then case when hit then 'DETECTED' else 'MISSED' end else case when hit then 'flagged (false alarm)' else 'quiet' end end as result, array_to_string(raised, ',') as raised
  from scored where kind <> 'background' order by kind desc, n;
\echo
\echo === Detection by fraud type
select pattern, count(*) as scenarios, count(*) filter (where hit) as stopped_or_detected, round(100.0 * count(*) filter (where hit) / count(*), 0) as pct from scored where kind in ('fraud', 'prevented') group by pattern order by pattern;
\echo
\echo === Background records that were flagged (nothing is wrong with them)
select s.pattern, f.rule, count(distinct s.n) as records from scored s join flagged f on f.subject = any (s.subjects) where s.kind = 'background' group by 1, 2 order by 1, 2;
\echo
\echo === Summary
select format('wide_fraud=%s detected=%s prevented=%s prevented_refused=%s evasion=%s evasion_stopped=%s legit=%s legit_flagged=%s background=%s background_flagged=%s holdout=%s holdout_detected=%s',
  count(*) filter (where kind = 'fraud' and pattern not like 'holdout:%'), count(*) filter (where kind = 'fraud' and hit and pattern not like 'holdout:%'),
  count(*) filter (where kind = 'prevented'), count(*) filter (where kind = 'prevented' and hit),
  count(*) filter (where kind in ('fraud', 'prevented') and variant like '%EVASION%' and pattern not like 'holdout:%'), count(*) filter (where kind in ('fraud', 'prevented') and variant like '%EVASION%' and hit and pattern not like 'holdout:%'),
  count(*) filter (where kind = 'legit'), count(*) filter (where kind = 'legit' and hit),
  count(*) filter (where kind = 'background'), count(*) filter (where kind = 'background' and hit),
  count(*) filter (where pattern like 'holdout:%'), count(*) filter (where pattern like 'holdout:%' and hit)) as summary from scored;
rollback;

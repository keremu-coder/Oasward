-- Test 66 (migration 064): wider fraud rules. Comparison helpers, the new rules on small seeded cases, who may call them, and that one company never sees another's findings.
begin;
do $$
declare a jsonb := t.company('CovA'); b jsonb := t.company('CovB'); ta uuid := (a->>'tenant')::uuid; tb uuid := (b->>'tenant')::uuid;
  aud uuid := (a->>'auditor')::uuid; emp uuid := (a->>'employee')::uuid; w1 uuid := gen_random_uuid(); w2 uuid := gen_random_uuid(); w3 uuid := gen_random_uuid(); wb1 uuid := gen_random_uuid(); wb2 uuid := gen_random_uuid();
  s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); n int; r record;
begin
  -- Helpers.
  perform t.eq(core.name_key('  OKAFOR,  Chidi '), 'chidi okafor', 'a name is compared by its words, sorted');
  perform t.eq(core.id_key('RC-0445 566'), 'rc445566', 'an identifier keeps only letters and digits and ignores leading zeros');
  perform t.ok(core.names_close('Chidi Okafor', 'okafor chidi'), 'same words in another order');
  perform t.ok(core.names_close('Tobi Adewale', 'Tobi Olu Adewale'), 'a middle name added');
  perform t.ok(core.names_close('Chinedu Okafor', 'Chinedu Okafo'), 'one letter dropped inside a word');
  perform t.ok(not core.names_close('Bola Balogun', 'Sola Balogun'), 'a different first letter of a word is a different person');
  perform t.ok(not core.names_close('Ada Obi', 'Ade Obi'), 'short names are not fuzzy-matched');
  perform t.ok(not core.names_close('', 'Chidi Okafor'), 'an empty name matches nothing');

  -- Seed company A (checks and foreign keys are bypassed on purpose: this tests the rules, not the entry screens).
  set local session_replication_role = replica;
  insert into core.workers (id, tenant_id, name, job_title, monthly_pay_minor, bank_name, account_number, state, proposed_by) values
    (w1, ta, 'Chinedu Okafor', 'Fitter', 1500000, 'GTBank', '9000000001', 'VERIFIED', aud), (w2, ta, 'Chinedu Okafo', 'Fitter', 1500000, 'GTBank', '9000000002', 'VERIFIED', aud),
    (w3, ta, 'Unrelated Person', 'Fitter', 1500000, 'GTBank', '9000000003', 'VERIFIED', aud),
    (wb1, tb, 'Chinedu Okafor', 'Fitter', 1500000, 'GTBank', '9000000011', 'VERIFIED', (b->>'auditor')::uuid), (wb2, tb, 'Chinedu Okafo', 'Fitter', 1500000, 'GTBank', '9000000012', 'VERIFIED', (b->>'auditor')::uuid);
  insert into core.suppliers (id, tenant_id, name, registration_no, tax_id, status, proposed_by) values (s1, ta, 'Shell A', 'RC 0445566', 'T-1', 'verified', aud), (s2, ta, 'Shell B', 'rc445566', 'T-2', 'verified', aud);
  insert into core.invoices (tenant_id, order_id, supplier_id, invoice_no, quantity, amount_minor, currency, account_no, evidence_id, submitted_by) values
    (ta, gen_random_uuid(), s1, 'INV-0042', 1, 1000000, 'NGN', '9100000001', gen_random_uuid(), aud), (ta, gen_random_uuid(), s1, 'inv 042', 1, 1000000, 'NGN', '9100000001', gen_random_uuid(), aud);
  set local session_replication_role = origin;

  perform core.use_tenant(ta);
  select count(*) into n from core.insider_flags(ta, aud) f where f.rule = 'duplicate_worker_name' and f.subject_id in (w1, w2);
  perform t.eq(n, 2, 'both entries of the same person are flagged, one row each');
  select count(*) into n from core.insider_flags(ta, aud) f where f.subject_id = w3;
  perform t.eq(n, 0, 'an unrelated worker is not flagged');
  select count(*) into n from core.supplier_flags(ta, aud) f where f.flag = 'supplier_shared_identity' and f.supplier_id in (s1, s2);
  perform t.eq(n, 2, 'two suppliers with one registration number, written differently, are both flagged');
  select count(*) into n from core.supplier_flags(ta, aud) f where f.flag = 'duplicate_invoice_number' and f.supplier_id = s1;
  perform t.eq(n, 1, 'a re-typed invoice number is flagged once');

  -- Company A never sees company B's findings, and the other way round.
  select count(*) into n from core.insider_flags(ta, aud) f where f.subject_id in (wb1, wb2);
  perform t.eq(n, 0, 'company A does not see company B workers');
  perform core.use_tenant(tb);
  select count(*) into n from core.insider_flags(tb, (b->>'auditor')::uuid) f where f.subject_id in (w1, w2);
  perform t.eq(n, 0, 'company B does not see company A workers');
  select count(*) into n from core.insider_flags(tb, (b->>'auditor')::uuid) f where f.rule = 'duplicate_worker_name' and f.subject_id in (wb1, wb2);
  perform t.eq(n, 2, 'company B sees its own');
  perform t.expect_error(format('select * from core.insider_flags(%L, %L)', ta, aud), 'tenant_context_mismatch');

  -- Who may ask.
  perform core.use_tenant(ta);
  perform t.expect_error(format('select * from core.insider_flags(%L, %L)', ta, emp), 'permission_denied');
  perform t.expect_error(format('select * from core.supplier_flags(%L, %L)', ta, emp), 'permission_denied');
  perform t.expect_error(format('select * from core.insider_flags_extra(%L, %L)', ta, emp), 'permission_denied');

  -- Only the public names are open to the app login.
  perform t.ok(has_function_privilege('oasward_app', 'core.insider_flags(uuid, uuid)', 'execute'), 'the app may call insider_flags');
  perform t.ok(has_function_privilege('oasward_app', 'core.supplier_flags(uuid, uuid)', 'execute'), 'the app may call supplier_flags');
  perform t.ok(not has_function_privilege('oasward_app', 'core.insider_flags_base(uuid, uuid)', 'execute'), 'the app cannot call the base set directly');
  perform t.ok(not has_function_privilege('oasward_app', 'core.insider_flags_extra(uuid, uuid)', 'execute'), 'nor the extra set');
  perform t.ok(not has_function_privilege('oasward_app', 'core.supplier_flags_extra(uuid, uuid)', 'execute'), 'nor the extra supplier set');
  perform t.ok(not has_function_privilege('public', 'core.insider_flags_extra(uuid, uuid)', 'execute'), 'and nobody by default');
end $$;
rollback;

-- Test 25: assets registered from a matched invoice.
begin;
do $$
declare a jsonb := t.company('Papa'); tn uuid; own uuid; fin uuid; proc uuid; sto uuid; emp uuid;
  inv uuid := gen_random_uuid(); inv2 uuid := gen_random_uuid(); inv3 uuid := gen_random_uuid(); inv4 uuid := gen_random_uuid(); s1 uuid := gen_random_uuid(); x uuid;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid; proc := (a->>'procurement')::uuid; sto := (a->>'storekeeper')::uuid; emp := (a->>'employee')::uuid;
  perform core.use_tenant(tn);
  set local session_replication_role = replica;
  insert into core.suppliers (id, tenant_id, name, status, proposed_by) values (s1, tn, 'Hilltop Ltd', 'verified', proc);
  insert into core.invoices (id, tenant_id, order_id, supplier_id, invoice_no, quantity, amount_minor, currency, account_no, evidence_id, submitted_by, state) values
    (inv, tn, gen_random_uuid(), s1, 'INV-1', 2, 800000000, 'NGN', '0123456789', gen_random_uuid(), proc, 'MATCHED'),
    (inv2, tn, gen_random_uuid(), s1, 'INV-2', 1, 100000000, 'NGN', '0123456789', gen_random_uuid(), proc, 'EXCEPTION'),
    (inv3, tn, gen_random_uuid(), s1, 'INV-3', 1, 100000000, 'USD', '0123456789', gen_random_uuid(), proc, 'MATCHED'),
    (inv4, tn, gen_random_uuid(), s1, 'INV-4', 1, 100000000, 'NGN', '0123456789', gen_random_uuid(), sto, 'MATCHED');
  set local session_replication_role = origin;

  perform t.expect_error(format('select core.register_asset_from_invoice(%L,%L,%L,''GEN-9'',''Generator'',''plant'',400000000,''Depot'',%L,null)', tn, emp, inv, emp), 'permission_denied');
  perform t.expect_error(format('select core.register_asset_from_invoice(%L,%L,%L,''GEN-9'',''Generator'',''plant'',0,''Depot'',%L,null)', tn, sto, inv, emp), 'amount_invalid');
  perform t.expect_error(format('select core.register_asset_from_invoice(%L,%L,%L,''GEN-9'',''Generator'',''plant'',400000000,''Depot'',%L,null)', tn, sto, gen_random_uuid(), emp), 'invoice_not_found');
  perform t.expect_error(format('select core.register_asset_from_invoice(%L,%L,%L,''GEN-9'',''Generator'',''plant'',100000000,''Depot'',%L,null)', tn, sto, inv2, emp), 'invoice_not_matched');
  perform t.expect_error(format('select core.register_asset_from_invoice(%L,%L,%L,''GEN-9'',''Generator'',''plant'',100000000,''Depot'',%L,null)', tn, sto, inv3, emp), 'currency_not_supported');
  perform t.expect_error(format('select core.register_asset_from_invoice(%L,%L,%L,''GEN-9'',''Generator'',''plant'',100000000,''Depot'',%L,null)', tn, sto, inv4, emp), 'separation_of_duties');
  perform t.expect_error(format('select core.register_asset_from_invoice(%L,%L,%L,''GEN-9'',''Generator'',''plant'',400000000,''Depot'',%L,null)', tn, sto, inv, gen_random_uuid()), 'custodian_invalid');
  x := core.register_asset_from_invoice(tn, sto, inv, 'GEN-1', 'Generator 100kVA', 'plant', 400000000, 'Depot', emp, 'c');
  perform t.eq((select invoice_id from core.assets where id = x), inv, 'asset carries its invoice');
  perform t.eq((select cost_minor from core.assets where id = x), 400000000::bigint, 'cost comes from the call, not above the invoice');
  perform core.register_asset_from_invoice(tn, sto, inv, 'GEN-2', 'Generator 100kVA', 'plant', 400000000, 'Depot', emp, 'c');
  perform t.expect_error(format('select core.register_asset_from_invoice(%L,%L,%L,''GEN-3'',''Generator'',''plant'',1,''Depot'',%L,null)', tn, sto, inv, emp), 'over_invoice');
  perform t.ok(core.verify_audit_chain(tn) is null, 'chain verifies');
end $$;
rollback;

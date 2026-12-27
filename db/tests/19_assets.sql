begin;
do $$
declare a jsonb := t.company('Lima'); tn uuid; own uuid; fin uuid; proc uuid; sto uuid; aud uuid; emp uuid; dir uuid; sysid uuid;
  ast uuid; big uuid; h uuid; ev uuid; ev2 uuid; dsp uuid;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid; proc := (a->>'procurement')::uuid; sto := (a->>'storekeeper')::uuid;
  aud := (a->>'auditor')::uuid; emp := (a->>'employee')::uuid; dir := (a->>'director')::uuid; sysid := (a->>'system')::uuid;
  perform core.use_tenant(tn);
  perform t.expect_error(format('select core.register_asset(%L,%L,''GEN-001'',''Generator'',''plant'',500000000,''Depot'',%L,null)', tn, emp, emp), 'permission_denied');
  perform t.expect_error(format('select core.register_asset(%L,%L,''GEN-001'',''Generator'',''plant'',500000000,''Depot'',%L,null)', tn, sto, gen_random_uuid()), 'custodian_invalid');
  ast := core.register_asset(tn, sto, 'GEN-001', 'Generator 100kVA', 'plant', 500000000, 'Depot', emp, 'c');
  perform t.expect_error(format('select core.register_asset(%L,%L,'' gen-001 '',''Another'',''plant'',1,''Depot'',%L,null)', tn, sto, emp), 'assets_tag');
  big := core.register_asset(tn, sto, 'LAP-001', 'Laptop', 'it', 30000000, 'Office', emp, 'c');

  -- custody changes only when the receiver accepts
  perform t.expect_error(format('select core.offer_handover(%L,%L,%L,%L,null)', tn, fin, ast, proc), 'not_custodian');
  perform t.expect_error(format('select core.offer_handover(%L,%L,%L,%L,null)', tn, emp, ast, emp), 'separation_of_duties');
  h := core.offer_handover(tn, emp, ast, proc, 'c');
  perform t.expect_error(format('select core.offer_handover(%L,%L,%L,%L,null)', tn, emp, ast, fin), 'handover_open');
  perform t.expect_error(format('select core.respond_handover(%L,%L,%L,true,null)', tn, emp, h), 'not_receiver');
  perform t.eq((select custodian from core.assets where id = ast), emp, 'still with the giver until accepted');
  perform core.respond_handover(tn, proc, h, true, 'c');
  perform t.eq((select custodian from core.assets where id = ast), proc, 'custody moved on acceptance');
  perform t.expect_error(format('select core.respond_handover(%L,%L,%L,true,null)', tn, proc, h), 'handover_out_of_order');
  h := core.offer_handover(tn, proc, ast, fin, 'c');
  perform core.respond_handover(tn, fin, h, false, 'c');
  perform t.eq((select custodian from core.assets where id = ast), proc, 'declined handover changes nothing');

  -- verification: evidence from someone else, checker is not the custodian
  ev := core.submit_evidence(tn, sto, null, 'asset', ast::text, 'inspection', 'photo of the plate', 's3://e/a1', sha256('a1'::bytea), now(), null, '', 'c');
  perform t.expect_error(format('select core.verify_asset(%L,%L,%L,''Depot'',%L,null)', tn, aud, ast, ev), 'asset_evidence_required');
  perform core.advance_evidence(tn, ev, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, aud, 'INDEPENDENTLY_VERIFIED', 'seen', null);
  perform core.advance_evidence(tn, ev, own, 'ACCEPTED', null, null);
  perform t.expect_error(format('select core.verify_asset(%L,%L,%L,''Depot'',%L,null)', tn, fin, ast, ev), 'permission_denied');
  perform t.expect_error(format('select core.verify_asset(%L,%L,%L,''Depot'',%L,null)', tn, sto, ast, ev), 'separation_of_duties');
  perform core.verify_asset(tn, aud, ast, 'Depot two', ev, 'c');
  perform t.eq((select location from core.assets where id = ast), 'Depot two', 'location updated by the check');
  perform t.ok((select last_verified_at is not null from core.assets where id = ast), 'verified time set');
  -- the custodian cannot check their own asset
  h := core.offer_handover(tn, emp, big, aud, 'c');
  perform core.respond_handover(tn, aud, h, true, 'c');
  ev2 := core.submit_evidence(tn, fin, null, 'asset', big::text, 'inspection', 'laptop seen', 's3://e/a2', sha256('a2'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev2, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev2, own, 'INDEPENDENTLY_VERIFIED', 'seen', null);
  perform core.advance_evidence(tn, ev2, aud, 'ACCEPTED', null, null);
  perform t.expect_error(format('select core.verify_asset(%L,%L,%L,''Office'',%L,null)', tn, aud, big, ev2), 'separation_of_duties');

  -- disposal: evidence, request, an independent decision, owner or director for big value
  perform t.expect_error(format('select core.request_disposal(%L,%L,%L,''beyond repair, engine seized'',%L,null)', tn, proc, ast, gen_random_uuid()), 'asset_evidence_required');
  perform t.expect_error(format('select core.request_disposal(%L,%L,%L,''short'',%L,null)', tn, proc, ast, ev), 'reason_required');
  dsp := core.request_disposal(tn, proc, ast, 'beyond repair, engine seized', ev, 'c');
  perform t.eq((select state from core.assets where id = ast), 'DISPOSAL_PENDING', 'waiting for a decision');
  perform t.expect_error(format('select core.offer_handover(%L,%L,%L,%L,null)', tn, proc, ast, fin), 'asset_not_in_use');
  perform t.expect_error(format('select core.decide_disposal(%L,%L,%L,''approve'',''seen and agreed it is dead'',null)', tn, emp, dsp), 'permission_denied');
  perform t.expect_error(format('select core.decide_disposal(%L,%L,%L,''approve'',''seen and agreed it is dead'',null)', tn, proc, dsp), 'permission_denied');
  perform t.expect_error(format('select core.decide_disposal(%L,%L,%L,''approve'',''short'',null)', tn, fin, dsp), 'reason_required');
  perform t.expect_error(format('select core.decide_disposal(%L,%L,%L,''approve'',''seen and agreed it is dead'',null)', tn, fin, dsp), 'senior_approval_required');
  -- evidence supplier (sto) is also blocked even with the right role
  perform t.expect_error(format('select core.decide_disposal(%L,%L,%L,''approve'',''seen and agreed it is dead'',null)', tn, sto, dsp), 'permission_denied');
  perform core.decide_disposal(tn, dir, dsp, 'approve', 'seen and agreed it is dead', 'c');
  perform t.eq((select state from core.assets where id = ast), 'DISPOSED', 'disposed after approval');
  perform t.expect_error(format('select core.decide_disposal(%L,%L,%L,''approve'',''seen and agreed it is dead'',null)', tn, dir, dsp), 'disposal_out_of_order');
  perform t.expect_error('update core.asset_events set note = ''x''', 'append_only');
  perform t.expect_error('delete from core.asset_events', 'append_only');
  -- a small asset: finance may decide, but not the requester or the custodian
  ev := core.submit_evidence(tn, sto, null, 'asset', big::text, 'inspection', 'screen cracked', 's3://e/a3', sha256('a3'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, aud, 'INDEPENDENTLY_VERIFIED', 'seen', null);
  perform core.advance_evidence(tn, ev, own, 'ACCEPTED', null, null);
  dsp := core.request_disposal(tn, fin, big, 'screen cracked beyond repair', ev, 'c');
  perform t.expect_error(format('select core.decide_disposal(%L,%L,%L,''reject'',''requester cannot decide this'',null)', tn, fin, dsp), 'separation_of_duties');
  perform core.decide_disposal(tn, own, dsp, 'reject', 'still usable, keep it', 'c');
  perform t.eq((select state from core.assets where id = big), 'IN_USE', 'rejected disposal returns it to use');
  -- the custodian and the evidence supplier, even with the right role, cannot decide
  ast := core.register_asset(tn, sto, 'DSK-001', 'Desk', 'furniture', 100000, 'Office', fin, 'c');
  ev := core.submit_evidence(tn, own, null, 'asset', ast::text, 'inspection', 'desk broken', 's3://e/a4', sha256('a4'::bytea), now(), null, '', 'c');
  perform core.advance_evidence(tn, ev, sysid, 'VALIDATED', 'ok', null);
  perform core.advance_evidence(tn, ev, aud, 'INDEPENDENTLY_VERIFIED', 'seen', null);
  perform core.advance_evidence(tn, ev, core.add_member(tn, own, 'Second auditor', 'auditor', 'c'), 'ACCEPTED', null, null);
  dsp := core.request_disposal(tn, sto, ast, 'desk broken beyond repair', ev, 'c');
  perform t.expect_error(format('select core.decide_disposal(%L,%L,%L,''approve'',''custodian deciding own desk'',null)', tn, fin, dsp), 'separation_of_duties');
  perform t.expect_error(format('select core.decide_disposal(%L,%L,%L,''approve'',''supplier deciding own proof'',null)', tn, own, dsp), 'separation_of_duties');
  perform core.decide_disposal(tn, dir, dsp, 'approve', 'seen and agreed it is dead', 'c');
  perform t.ok(core.verify_audit_chain(tn) is null, 'chain verifies');
end $$;
rollback;

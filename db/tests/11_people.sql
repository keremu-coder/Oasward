begin;
do $$
declare o jsonb; tn uuid; own uuid; fin uuid; fin2 uuid; proc uuid; site uuid; cnt uuid; wit uuid; sys uuid; o2 jsonb; tn2 uuid; perms text[]; n int;
begin
  o := core.legacy_org('home', 'Oasward Practice', 'The owner', 'c');
  tn := (o->>'tenant_id')::uuid; own := (o->>'owner_identity_id')::uuid;
  perform core.use_tenant(tn);

  fin := core.legacy_person(tn, 'fin1', 'Amaka Briggs', 'finance', 'c');
  perform t.eq(core.legacy_person(tn, 'fin1', 'Amaka Briggs', 'finance', 'c'), fin, 'same seat, same identity');
  perform t.ok(fin <> core.legacy_person(tn, 'fin2', 'Second Finance', 'finance', 'c'), 'another seat, another identity');
  proc := core.legacy_person(tn, 'proc1', 'Chidi', 'procurement', 'c');
  site := core.legacy_person(tn, 'site1', 'Emeka', 'site', 'c');
  cnt := core.legacy_person(tn, 'count1', 'Ngozi', 'counter', 'c');
  wit := core.legacy_person(tn, 'wit1', 'Tunde', 'witness', 'c');
  sys := core.legacy_person(tn, '_system', 'Oasward bank steps', 'system', 'c');
  perform t.eq((select role from core.memberships where identity_id = site), 'storekeeper', 'site seat is the storekeeper');
  perform t.eq((select role from core.memberships where identity_id = cnt), 'auditor', 'counter seat is the auditor');
  perform t.ok(core.has_permission(tn, site, 'goods.receive'), 'site can receive goods');
  perform t.ok(not core.has_permission(tn, site, 'invoice.submit'), 'site cannot submit invoices');
  perform t.ok(core.has_permission(tn, cnt, 'quantity.verify'), 'counter can verify quantity');
  perform t.ok(not core.has_permission(tn, proc, 'po.approve'), 'procurement cannot approve orders');

  -- nobody becomes the owner, or anything unknown, through this door
  perform t.expect_error(format('select core.legacy_person(%L,''owner'',''The owner'',''chairman'',null)', tn), 'owner_is_not_mapped_here');
  perform t.expect_error(format('select core.legacy_person(%L,''x1'',''X'',''admin'',null)', tn), 'unknown_seat_role');
  perform t.expect_error(format('select core.legacy_person(%L,''fin1'',''Amaka'',''procurement'',null)', tn), 'role_changed');

  perms := core.my_permissions(tn, fin);
  perform t.ok('payment.request' = any(perms) and not ('po.create' = any(perms)), 'permissions by name');
  perform t.eq(core.my_permissions(tn, gen_random_uuid()), '{}'::text[], 'unknown identity has none');

  -- retiring a seat removes every permission at once, is audited, and the seat cannot come back as another person
  perform core.legacy_retire(tn, 'fin1', 'c');
  perform t.ok(not core.has_permission(tn, fin, 'payment.request'), 'retired seat has no permission');
  perform t.expect_error(format('select core.legacy_person(%L,''fin1'',''Amaka'',''finance'',null)', tn), 'seat_retired');
  perform core.legacy_retire(tn, 'fin1', 'c');
  perform core.legacy_retire(tn, 'never-existed', 'c');
  perform t.eq((select count(*)::int from core.audit_events where tenant_id = tn and action = 'member.removed'), 1, 'removal audited once');
  perform t.ok((select count(*) from core.audit_events where tenant_id = tn and action = 'member.added') >= 6, 'additions audited');

  -- another company sees none of this
  o2 := core.legacy_org('other', 'Other Co', 'Other owner', 'c');
  tn2 := (o2->>'tenant_id')::uuid;
  perform core.use_tenant(tn2);
  perform t.eq(core.legacy_person(tn2, 'fin1', 'Someone else', 'finance', 'c') <> fin, true, 'same seat name in another company is another person');
  set local role oasward_app;
  perform t.eq((select count(*)::int from core.legacy_people), 1, 'only its own mapping is visible');
  reset role;
  perform t.ok(core.verify_audit_chain(tn) is null and core.verify_audit_chain(tn2) is null, 'chains verify');
end $$;
rollback;

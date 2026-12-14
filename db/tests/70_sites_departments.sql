-- Test 70: sites and departments stay inside one company; placing a project is an owner/director decision.
begin;
do $$
declare a jsonb := t.company('SiteA'); b jsonb := t.company('SiteB'); ta uuid := (a->>'tenant')::uuid; tb uuid := (b->>'tenant')::uuid;
  own uuid := (a->>'owner')::uuid; fin uuid := (a->>'finance')::uuid; proc uuid := (a->>'procurement')::uuid; emp uuid := (a->>'employee')::uuid; dir uuid := (a->>'director')::uuid; aud uuid := (a->>'auditor')::uuid;
  ownb uuid := (b->>'owner')::uuid; sa uuid; sb uuid; da uuid; pr uuid; pr2 uuid; n int;
begin
  perform core.use_tenant(ta);
  pr := core.propose_project(ta, fin, 'ST-01', 'Jetty repair', 100000000, proc, 'c'); perform core.decide_project(ta, own, pr, 'approve', 'budget looks right', 'c');
  pr2 := core.propose_project(ta, fin, 'ST-02', 'Yard fence', 50000000, proc, 'c');
  perform t.expect_error(format('select core.create_site(%L,%L,''Port Harcourt yard'',null,null)', ta, emp), 'permission_denied');
  perform t.expect_error(format('select core.create_site(%L,%L,'' '',null,null)', ta, own), 'name_required');
  sa := core.create_site(ta, own, 'Port Harcourt yard', 'Trans-Amadi', 'c');
  perform t.expect_error(format('select core.create_site(%L,%L,''port harcourt YARD'',null,null)', ta, dir), 'site_exists');
  da := core.create_department(ta, dir, 'Marine works', 'c');
  perform t.expect_error(format('select core.create_department(%L,%L,''Marine Works'',null)', ta, own), 'department_exists');
  perform t.expect_error(format('select core.place_project(%L,%L,%L,%L,null,null)', ta, fin, pr, sa), 'permission_denied');
  perform core.place_project(ta, own, pr, sa, da, 'c');
  perform t.eq((select site_id from core.projects where id = pr), sa, 'the project now sits on the site');

  -- roll-up
  perform t.eq((select projects from core.site_rollup(ta, aud) where site_id = sa), 1, 'the site shows its project');
  perform t.eq((select budget_minor from core.site_rollup(ta, aud) where site_id = sa), 100000000::bigint, 'and its budget');
  perform t.eq((select projects from core.site_rollup(ta, aud) where site_id is null), 1, 'an unplaced project is listed under no site');
  perform t.expect_error(format('select * from core.site_rollup(%L,%L)', ta, emp), 'permission_denied');

  -- a site cannot close while a project is open on it
  perform t.expect_error(format('select core.close_site(%L,%L,%L,''no longer used'',null)', ta, own, sa), 'site_in_use');

  -- company B cannot use or see company A's site
  perform core.use_tenant(tb);
  sb := core.create_site(tb, ownb, 'Lagos depot', null, 'c');
  perform t.expect_error(format('select core.place_project(%L,%L,%L,%L,null,null)', tb, ownb, pr, sa), 'site_not_found_or_closed');
  set local role oasward_app;
  perform core.use_tenant(tb);
  perform t.eq((select count(*)::int from core.sites where tenant_id = ta), 0, 'company B reads none of company A''s sites');
  perform t.eq((select count(*)::int from core.sites), 1, 'and sees only its own');
  reset role;
end $$;
rollback;

-- Test 63 (migration 062): the outside witness sees every time the owner steps around a control.
begin;
do $$
declare a jsonb := t.company('Witness'); b jsonb := t.company('Elsewhere'); tn uuid := (a->>'tenant')::uuid; tb uuid := (b->>'tenant')::uuid;
  own uuid := (a->>'owner')::uuid; fin uuid := (a->>'finance')::uuid; aud uuid := (a->>'auditor')::uuid;
  h bytea := sha256('witness-one'::bytea); h2 bytea := sha256('witness-two'::bytea); h3 bytea := sha256('witness-three'::bytea); h4 bytea := sha256('witness-four'::bytea);
  w uuid; w2 uuid; v jsonb; head_seq bigint; n int; i int; r jsonb;
begin
  perform core.use_tenant(tn);
  -- Who may manage witnesses.
  perform t.expect_error(format('select core.make_witness_link(%L,%L,''Mr Adeyemi, accountant'',%L,''c'')', tn, fin, h), 'permission_denied');
  perform t.expect_error(format('select core.make_witness_link(%L,%L,''Mr Adeyemi, accountant'',%L,''c'')', tn, aud, h), 'permission_denied');
  perform t.expect_error(format('select core.make_witness_link(%L,%L,''ab'',%L,''c'')', tn, own, h), 'label_required');
  perform t.expect_error(format('select core.make_witness_link(%L,%L,''Mr Adeyemi, accountant'',%L,''c'')', tn, own, 'abc'::bytea), 'witness_secret_invalid');
  w := core.make_witness_link(tn, own, 'Mr Adeyemi, external accountant', h, 'c');
  perform t.ok(core.is_override_action('fuel.baseline_set'), 'a changed fuel baseline counts as stepping around a control');
  perform t.eq(core.override_words('fuel.baseline_set'), 'Changed the fuel use baseline for a machine', 'and is said in plain words');

  -- Some owner-level events, and one ordinary event that must not appear.
  perform core.add_member(tn, own, 'Extra finance person', 'finance', 'fixture');
  perform core.create_budget(tn, fin, 'Ops', 100000000000, 'NGN', current_date, current_date + 90, 'c');

  v := core.witness_view(tn, h);
  perform t.eq(v->>'status', 'open', 'the witness sees the company');
  perform t.eq(v->>'label', 'Mr Adeyemi, external accountant', 'the witness link carries its label');
  perform t.ok(exists (select 1 from jsonb_array_elements(v->'events') e where e->>'what' = 'Added a person to the company' and e->>'by' like '%(owner)'), 'adding a person is shown, with who and their seat');
  perform t.ok(exists (select 1 from jsonb_array_elements(v->'events') e where e->>'what' = 'Added an outside witness'), 'adding a witness is itself shown');
  perform t.ok(not exists (select 1 from jsonb_array_elements(v->'events') e where e->>'what' = 'A control was changed'), 'every shown event has a plain description');
  perform t.eq((select count(*) from jsonb_array_elements(v->'events'))::int, (select count(*) from core.audit_events where tenant_id = tn and core.is_override_action(action))::int, 'exactly the override events are shown');
  perform t.ok((select count(*) from core.audit_events where tenant_id = tn and action = 'budget.created') = 1 and not exists (select 1 from jsonb_array_elements(v->'events') e where e->>'what' ilike '%budget%'), 'an ordinary budget is not shown');
  select max(seq) into head_seq from core.audit_events where tenant_id = tn;
  perform t.eq((v->>'head_seq')::bigint, head_seq, 'the chain head sequence is given');
  perform t.eq(v->>'head_hash', (select encode(hash, 'hex') from core.audit_events where tenant_id = tn and seq = head_seq), 'the chain head hash is given');
  perform t.ok(not (v::text like '%Ops%'), 'nothing about ordinary business leaks');

  -- Each look is recorded and the owner can see it.
  perform t.ok((select last_seen_at from core.list_witness_links(tn, own) where id = w) is not null, 'the owner sees when the witness last looked');
  perform t.expect_error(format('select * from core.list_witness_links(%L,%L)', tn, fin), 'permission_denied');

  -- Wrong secrets get nothing, and a lockout stops guessing.
  perform t.ok(core.witness_view(tn, h2) is null, 'a wrong secret gets nothing');
  perform t.ok(core.witness_view(tn, null) is null, 'no secret gets nothing');
  perform core.use_tenant(tb);
  perform t.ok(core.witness_view(tb, h) is null, 'a secret from another company gets nothing');
  perform core.use_tenant(tn);

  -- Ending a witness is not silent: the witness who opens the link is told.
  perform core.revoke_witness_link(tn, own, w, 'c');
  r := core.witness_view(tn, h);
  perform t.eq(r->>'status', 'ended', 'an ended link says it was ended');
  perform t.eq(r->>'ended_on', current_date::text, 'and when');
  perform t.ok(not (r ? 'events'), 'an ended link shows no events');
  perform t.ok(exists (select 1 from core.audit_events where tenant_id = tn and action = 'witness.link_revoked'), 'ending is on the audit trail');
  perform t.expect_error(format('select core.revoke_witness_link(%L,%L,%L,''c'')', tn, own, w), 'witness_not_found');

  -- Three active witnesses at most.
  w2 := core.make_witness_link(tn, own, 'Second witness person', h2, 'c');
  perform core.make_witness_link(tn, own, 'Third witness person', h3, 'c');
  perform core.make_witness_link(tn, own, 'Fourth witness person', sha256('x1'::bytea), 'c');
  perform t.expect_error(format('select core.make_witness_link(%L,%L,''Fifth witness person'',%L,''c'')', tn, own, h4), 'too_many_witnesses');

  -- Lockout after repeated wrong secrets, even for the right one.
  for i in 1..25 loop perform core.witness_view(tn, sha256(('guess' || i)::bytea)); end loop;
  perform t.ok(core.witness_view(tn, h2) is null, 'after repeated wrong secrets the right one is refused for an hour');
end $$;

-- The app roles hold no table rights; the sign-in role can only open a witness view.
do $$
declare a jsonb := t.company('Roles2'); tn uuid := (a->>'tenant')::uuid; h bytea := sha256('r2'::bytea);
begin
  perform core.use_tenant(tn);
  perform core.make_witness_link(tn, (a->>'owner')::uuid, 'Roles witness person', h, 'c');
  set local role oasward_app;
  perform t.expect_error('select * from core.witness_links', 'permission denied');
  perform t.expect_error(format('select core.witness_view(%L,%L)', tn, h), 'permission denied');
  reset role;
  set local role oasward_auth;
  perform t.expect_error(format('select * from core.list_witness_links(%L,%L)', tn, (a->>'owner')::uuid), 'permission denied');
  perform t.expect_error(format('select core.make_witness_link(%L,%L,''Roles witness person'',%L,''c'')', tn, (a->>'owner')::uuid, h), 'permission denied');
  perform t.ok(core.witness_view(tn, h) is not null, 'the pre-sign-in role can open a witness view');
  reset role;
end $$;
rollback;

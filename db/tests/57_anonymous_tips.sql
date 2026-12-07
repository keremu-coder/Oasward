-- Test 57 (migration 056): the anonymous tip channel.
begin;
do $$
declare a jsonb := t.company('Tips'); b jsonb := t.company('Other'); tn uuid := (a->>'tenant')::uuid; tb uuid := (b->>'tenant')::uuid;
  own uuid := (a->>'owner')::uuid; aud uuid := (a->>'auditor')::uuid; fin uuid := (a->>'finance')::uuid;
  h bytea := sha256('secret-one'::bytea); h2 bytea := sha256('secret-two'::bytea); r text; tip uuid; n int; cols text;
begin
  perform core.use_tenant(tn);
  -- Who may make the link.
  perform t.expect_error(format('select core.make_tip_link(%L,%L,%L,''c'')', tn, fin, h), 'permission_denied');
  perform t.expect_error(format('select core.make_tip_link(%L,%L,%L,''c'')', tn, aud, h), 'permission_denied');
  perform t.expect_error(format('select core.make_tip_link(%L,%L,%L,''c'')', tn, own, 'abc'::bytea), 'tip_secret_invalid');
  perform core.make_tip_link(tn, own, h, 'c');

  -- A tip with the right secret is taken; a wrong one is not.
  perform t.eq(core.submit_tip(tn, h, 'payment', 'The same driver is paid twice for one delivery at the depot'), 'ok', 'a good tip is taken');
  perform t.eq(core.submit_tip(tn, h2, 'payment', 'This one used a wrong secret and must not land'), 'wrong', 'a wrong secret is refused');
  perform t.eq((select count(*) from core.tips where tenant_id = tn)::int, 1, 'only the good tip is stored');
  perform t.expect_error(format('select core.submit_tip(%L,%L,''gossip'',''A category that does not exist is refused here'')', tn, h), 'violates check constraint');
  perform t.expect_error(format('select core.submit_tip(%L,%L,''other'',''short'')', tn, h), 'violates check constraint');

  -- Nothing about the sender is kept: the only columns that describe the arrival are the date and the text.
  select string_agg(column_name, ',' order by ordinal_position) into cols from information_schema.columns where table_schema = 'core' and table_name = 'tips';
  perform t.eq(cols, 'id,tenant_id,received_on,category,body,state,outcome,handled_by,handled_at,note', 'a tip has no sender, address, device or time-of-day column');

  -- Who may read.
  perform t.expect_error(format('select * from core.list_tips(%L,%L,''c'')', tn, fin), 'permission_denied');
  select id into tip from core.list_tips(tn, aud, 'c') limit 1;
  perform t.ok(tip is not null, 'the auditor reads the tip');
  perform t.ok((select count(*) from core.list_tips(tn, own, 'c')) = 1, 'the owner reads the tip');
  perform t.ok(exists (select 1 from core.audit_events where tenant_id = tn and action = 'tip.list_read' and actor = aud), 'reading is on the audit trail');
  perform t.ok(not exists (select 1 from core.audit_events where tenant_id = tn and payload::text like '%driver is paid twice%'), 'the audit trail never holds the text');

  -- Handling. A tip is a lead: closing it needs an outcome and a note on what was checked.
  perform t.expect_error(format('select core.handle_tip(%L,%L,%L,''closed'',null,''Checked the delivery notes'',''c'')', tn, aud, tip), 'outcome_required');
  perform t.expect_error(format('select core.handle_tip(%L,%L,%L,''closed'',''guilty'',''Checked the delivery notes'',''c'')', tn, aud, tip), 'outcome_required');
  perform t.expect_error(format('select core.handle_tip(%L,%L,%L,''closed'',''unfounded'','''',''c'')', tn, aud, tip), 'note_required');
  perform t.expect_error(format('select core.handle_tip(%L,%L,%L,''closed'',''confirmed'',''Looked at it, true'',''c'')', tn, aud, tip), 'note_required');
  perform t.expect_error(format('select core.handle_tip(%L,%L,%L,''new'',null,''x'',''c'')', tn, aud, tip), 'tip_state_invalid');
  perform t.expect_error(format('select core.handle_tip(%L,%L,%L,''looked_at'',''confirmed'',''x'',''c'')', tn, aud, tip), 'tip_state_invalid');
  perform t.expect_error(format('select core.handle_tip(%L,%L,%L,''looked_at'',null,null,''c'')', tn, fin, tip), 'permission_denied');
  perform core.handle_tip(tn, aud, tip, 'looked_at', null, null, 'c');
  perform t.eq((select state from core.tips where id = tip), 'looked_at', 'looked at');
  perform core.handle_tip(tn, aud, tip, 'closed', 'confirmed', 'Delivery note DN-4418 and the gate log show one truck, but two payments were made against it', 'c');
  perform t.eq((select outcome from core.tips where id = tip), 'confirmed', 'closed with the outcome');
  perform t.expect_error(format('select core.handle_tip(%L,%L,%L,''looked_at'',null,null,''c'')', tn, aud, tip), 'tip_not_found');
  perform t.ok(exists (select 1 from core.audit_events where tenant_id = tn and action = 'tip.closed' and payload->>'outcome' = 'confirmed'), 'the outcome is on the audit trail');
  perform t.ok(not exists (select 1 from core.audit_events where tenant_id = tn and payload::text like '%DN-4418%'), 'the note is not on the audit trail');
  -- A tip names no person and attaches to no record.
  perform t.ok(not exists (select 1 from information_schema.columns where table_schema = 'core' and table_name = 'tips' and column_name in ('identity_id', 'employee_id', 'subject', 'supplier_id', 'worker_id')), 'a tip carries no person');
  -- A false tip can be closed as unfounded and says nothing about anyone.
  perform t.eq(core.submit_tip(tn, h, 'owner_or_manager', 'A made-up claim about a manager with nothing behind it at all'), 'ok', 'a second tip arrives');
  perform core.handle_tip(tn, aud, (select id from core.tips where tenant_id = tn and state = 'new' limit 1), 'closed', 'unfounded', 'No record supports this; the delivery log and bank lines are clean', 'c');
  perform t.eq((select count(*) from core.tips where tenant_id = tn and outcome = 'unfounded')::int, 1, 'unfounded is recorded');

  -- A new link ends the old one.
  perform core.make_tip_link(tn, own, h2, 'c');
  perform t.eq(core.submit_tip(tn, h, 'other', 'The old link must not work after it is replaced'), 'wrong', 'the old secret stops working');
  perform t.eq(core.submit_tip(tn, h2, 'other', 'The new link works after it is made'), 'ok', 'the new secret works');

  -- A secret from one company does nothing in another.
  perform core.use_tenant(tb);
  perform core.make_tip_link(tb, (b->>'owner')::uuid, sha256('b-secret'::bytea), 'c');
  perform t.eq(core.submit_tip(tb, h2, 'other', 'Company A secret used at company B must fail'), 'wrong', 'a secret is bound to its company');
  perform t.eq((select count(*) from core.tips where tenant_id = tb)::int, 0, 'nothing landed in company B');
  perform t.eq((select count(*) from core.list_tips(tb, (b->>'owner')::uuid, 'c'))::int, 0, 'company B reads none of company A''s tips');

  -- Daily cap and wrong-secret lockout.
  perform core.use_tenant(tn);
  for n in 1..40 loop r := core.submit_tip(tn, h2, 'other', 'Filling the daily allowance with a long enough message ' || n); end loop;
  perform t.eq(r, 'full', 'the daily cap stops floods');
  perform t.eq((select count(*) from core.tips where tenant_id = tn and received_on = current_date)::int, 30, 'no more than 30 a day');
  for n in 1..25 loop r := core.submit_tip(tn, sha256(('guess' || n)::bytea), 'other', 'A guessed secret should be counted and stopped'); end loop;
  perform t.eq(r, 'locked', 'repeated wrong secrets lock the door for an hour');
end $$;

-- The app roles hold no table rights and reach tips only through the functions.
do $$
declare a jsonb := t.company('Roles'); tn uuid := (a->>'tenant')::uuid;
begin
  perform core.use_tenant(tn);
  perform core.make_tip_link(tn, (a->>'owner')::uuid, sha256('r'::bytea), 'c');
  set local role oasward_app;
  perform t.expect_error('select * from core.tips', 'permission denied');
  perform t.expect_error('select * from core.tip_links', 'permission denied');
  perform t.expect_error(format('select core.submit_tip(%L,%L,''other'',''The app role may not submit tips directly'')', tn, sha256('r'::bytea)), 'permission denied');
  reset role;
  set local role oasward_auth;
  perform t.expect_error(format('select * from core.list_tips(%L,%L,''c'')', tn, (a->>'owner')::uuid), 'permission denied');
  perform t.ok(core.submit_tip(tn, sha256('r'::bytea), 'other', 'The sign-in role can submit and nothing else') = 'ok', 'the pre-sign-in role can submit');
  reset role;
end $$;
rollback;

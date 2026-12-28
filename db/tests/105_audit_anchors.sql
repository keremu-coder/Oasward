-- Test 105 (migration 082, R-04): audit-chain anchors. Tail deletion, multi-deletion, middle modification, consistent rewrite, reorder, replay,
-- an administrator who also wipes the anchors, interrupted anchoring, role limits, cross-company. Limits are tested too, so they are written down as facts.
begin;
create function t.logn(tn uuid, who uuid, n int, tag text) returns void language plpgsql as $$
begin
  for i in 1..n loop perform core.log(tn, who, 'test.event', 'thing', tag || '-' || i, jsonb_build_object('i', i), null); end loop;
end $$;
-- what a determined administrator can do: change rows, then make every hash after them consistent again
create function t.admin_rewrite_from(tn uuid, k bigint, new_payload jsonb) returns void language plpgsql as $$
declare r core.audit_events; expected bytea; h bytea;
begin
  alter table core.audit_events disable trigger audit_no_change;
  update core.audit_events set payload = new_payload where tenant_id = tn and seq = k;
  select hash into expected from core.audit_events where tenant_id = tn and seq = k - 1;
  expected := coalesce(expected, decode(repeat('00', 32), 'hex'));
  for r in select * from core.audit_events where tenant_id = tn and seq >= k order by seq loop
    r.prev_hash := expected; h := core.audit_hash(r);
    update core.audit_events set prev_hash = expected, hash = h where tenant_id = tn and seq = r.seq;
    expected := h;
  end loop;
  alter table core.audit_events enable trigger audit_no_change;
end $$;
create function t.admin_delete_tail(tn uuid, n int) returns void language plpgsql as $$
begin
  alter table core.audit_events disable trigger audit_no_change;
  delete from core.audit_events where tenant_id = tn and seq > (select max(seq) from core.audit_events where tenant_id = tn) - n;
  alter table core.audit_events enable trigger audit_no_change;
end $$;
create function t.admin_wipe_anchors(tn uuid) returns void language plpgsql as $$
begin
  alter table core.audit_anchors disable trigger audit_anchors_no_change;
  delete from core.audit_anchors where tenant_id = tn;
  alter table core.audit_anchors enable trigger audit_anchors_no_change;
end $$;
create function t.receipt(tn uuid, p_seq bigint) returns jsonb language sql as $$
  select jsonb_build_object('seq', seq, 'hash', encode(hash, 'hex')) from core.audit_events where tenant_id = tn and seq = p_seq
$$;
create function t.problem_codes(s jsonb) returns text language sql as $$
  select coalesce(string_agg(p ->> 'code', ',' order by p ->> 'code'), '') from jsonb_array_elements(s -> 'problems') p
$$;

do $$
declare a jsonb := t.company('AnchorCo'); b jsonb := t.company('AnchorOther'); tn uuid := (a->>'tenant')::uuid; tb uuid := (b->>'tenant')::uuid; own uuid := (a->>'owner')::uuid; aud uuid := (a->>'auditor')::uuid; fin uuid := (a->>'finance')::uuid;
  s jsonb; r record; h1 bigint; h2 bigint; rc jsonb; line text; n int;
begin
  perform core.use_tenant(tn);
  perform t.logn(tn, own, 12, 'base');

  -- baseline: consistent, never anchored (a warning, not a failure)
  s := core.audit_chain_status(tn);
  perform t.ok((s->>'ok')::boolean and s->'warnings'->0->>'code' = 'never_anchored', 'a consistent chain with no anchor says so');

  -- who may anchor
  perform t.expect_error(format('select * from core.record_audit_anchor(%L,%L,''automatic'',null,null)', tn, fin), 'permission_denied');
  perform t.expect_error(format('select * from core.record_audit_anchor(%L,%L,''owner_receipt'',null,null)', tn, aud), 'owner_authority_required');
  perform t.expect_error(format('select * from core.record_audit_anchor(%L,%L,''whatever'',null,null)', tn, own), 'bad_anchor_kind');
  select * into r from core.record_audit_anchor(tn, aud, 'automatic', null, 'c');
  h1 := r.seq; perform t.ok(r.created, 'an anchor is taken at the head');
  select * into r from core.record_audit_anchor(tn, aud, 'automatic', null, 'c');
  perform t.ok(not r.created and r.seq = h1, 'asking again at the same head is the same anchor');
  perform t.eq((select count(*)::int from core.audit_anchors where tenant_id = tn), 1, 'no duplicate row');
  perform t.logn(tn, own, 3, 'more');
  select * into r from core.record_audit_anchor(tn, own, 'owner_receipt', 'WhatsApp to myself', 'c');
  h2 := r.seq; perform t.ok(r.created and h2 = h1 + 3, 'the owner records a receipt at the new head');
  line := core.audit_receipt_line(tn, r.seq, r.hash_hex, r.recorded_at);
  perform t.ok(line ~ '^OASWARD-AUDIT v1 [0-9a-f]{8} seq=\d+ hash=[0-9a-f]{64} at=\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ check=[0-9a-f]{8}$', 'the receipt line has the agreed shape');

  -- application role: reads and calls only
  set local role oasward_app;
  perform t.expect_error('insert into core.audit_anchors (tenant_id, seq, hash, kind) values (gen_random_uuid(), 1, sha256(''x''::bytea), ''automatic'')', 'permission denied');
  perform t.expect_error('update core.audit_anchors set seq = 1', 'permission denied');
  perform t.expect_error('delete from core.audit_anchors', 'permission denied');
  perform t.expect_error('truncate core.audit_anchors', 'permission denied');
  perform t.ok((select count(*) from core.audit_anchors) = 2, 'the application role can read its anchors');
  perform t.ok((core.audit_chain_status(tn)->>'ok')::boolean, 'and ask for the status');
  reset role;
  perform t.expect_error('update core.audit_anchors set seq = 1', 'append_only');
  perform t.expect_error('delete from core.audit_anchors', 'append_only');
  perform t.expect_error('truncate core.audit_anchors', 'append_only');

  -- cross-company
  perform core.use_tenant(tb);
  perform t.logn(tb, (b->>'owner')::uuid, 4, 'other');
  perform t.eq((select count(*)::int from core.audit_anchors where tenant_id = tb), 0, 'another company sees none of these anchors');
  perform core.use_tenant(tn);
  perform t.ok(core.verify_audit_receipts(tn, jsonb_build_array(t.receipt(tb, 2)))->'receipts'->0->>'verdict' <> 'match', 'a receipt from another company is not a match here');
  perform core.use_tenant(tb);
  perform t.ok(core.verify_audit_receipts(tb, jsonb_build_array(t.receipt(tb, 2)))->'receipts'->0->>'verdict' = 'match', 'and is a match at home');
  perform core.use_tenant(tn);

  -- the old check cannot see a deleted tail; the new one can
  rc := jsonb_build_array(t.receipt(tn, h2));
  perform t.admin_delete_tail(tn, 1);
  perform t.ok(core.verify_audit_chain(tn) is null, 'the old chain check is blind to a deleted last event');
  s := core.audit_chain_status(tn);
  perform t.eq(t.problem_codes(s), 'tail_deleted', 'status sees it through the anchor');
  perform t.eq((s->'problems'->0->>'events_missing')::int, 1, 'and counts what is missing');
  perform t.expect_error(format('select * from core.record_audit_anchor(%L,%L,''automatic'',null,null)', tn, aud), 'audit_tail_missing');
  perform t.eq(core.verify_audit_receipts(tn, rc)->'receipts'->0->>'verdict', 'missing_tail', 'the owner''s receipt sees it too');

  -- several events deleted at once
  perform t.admin_delete_tail(tn, 4);
  s := core.audit_chain_status(tn);
  perform t.ok(not (s->>'ok')::boolean and (select max((x->>'events_missing')::int) from jsonb_array_elements(s->'problems') x) = 5, 'five missing in total, counted from the newest anchor');
  perform t.ok(core.verify_audit_chain(tn) is null, 'still invisible to the old check');
end $$;

create function t.mk(p_name text, n int) returns jsonb language plpgsql as $$
declare a jsonb := t.company(p_name);
begin
  perform core.use_tenant((a->>'tenant')::uuid);
  perform t.logn((a->>'tenant')::uuid, (a->>'owner')::uuid, n, 'e');
  return a;
end $$;

-- middle modification without fixing the hashes; and the same at an anchored event
do $$
declare a jsonb := t.mk('MidEdit', 20); tn uuid := (a->>'tenant')::uuid; own uuid := (a->>'owner')::uuid; aud uuid := (a->>'auditor')::uuid; s jsonb; hseq bigint;
begin
  select seq into hseq from core.record_audit_anchor(tn, aud, 'automatic', null, null);
  perform t.logn(tn, own, 5, 'after');
  alter table core.audit_events disable trigger audit_no_change;
  update core.audit_events set payload = '{"edited":true}' where tenant_id = tn and seq = 8;
  alter table core.audit_events enable trigger audit_no_change;
  s := core.audit_chain_status(tn);
  perform t.ok(not (s->>'ok')::boolean and t.problem_codes(s) like '%chain_broken%', 'an edit in the middle breaks the chain');
  perform t.eq((s->'problems'->0->>'at')::int, 8, 'and says where');
  perform t.expect_error(format('select * from core.record_audit_anchor(%L,%L,''automatic'',null,null)', tn, aud), 'audit_chain_broken_at_8');
  perform t.ok(core.verify_audit_chain(tn) = 8, 'the old check agrees on this one');
end $$;

-- a consistent rewrite: the administrator fixes every hash after the edit
do $$
declare a jsonb := t.mk('Rewrite', 20); tn uuid := (a->>'tenant')::uuid; own uuid := (a->>'owner')::uuid; aud uuid := (a->>'auditor')::uuid; s jsonb; rc jsonb; hseq bigint;
begin
  select seq into hseq from core.record_audit_anchor(tn, aud, 'automatic', null, null);
  rc := jsonb_build_array(t.receipt(tn, hseq));
  perform t.logn(tn, own, 6, 'after');
  perform t.admin_rewrite_from(tn, 5, '{"rewritten":"yes"}');
  perform t.ok(core.verify_audit_chain(tn) is null, 'a consistent rewrite passes the old check');
  s := core.audit_chain_status(tn);
  perform t.eq(t.problem_codes(s), 'rewritten_history', 'the anchor in the database shows it');
  perform t.eq((s->'problems'->0->>'at')::int, hseq::int, 'at the anchored event');
  perform t.eq(core.verify_audit_receipts(tn, rc)->'receipts'->0->>'verdict', 'rewritten', 'so does the owner''s receipt');
  perform t.expect_error(format('select * from core.record_audit_anchor(%L,%L,''automatic'',null,null)', tn, aud), 'audit_rewritten_at_anchor');
end $$;

-- the stated limit: a change newer than the newest copy outside the database is not detectable
do $$
declare a jsonb := t.mk('Limit', 15); tn uuid := (a->>'tenant')::uuid; own uuid := (a->>'owner')::uuid; aud uuid := (a->>'auditor')::uuid; s jsonb; rc jsonb; hseq bigint;
begin
  select seq into hseq from core.record_audit_anchor(tn, own, 'owner_receipt', 'paper', null);
  rc := jsonb_build_array(t.receipt(tn, hseq));
  perform t.logn(tn, own, 6, 'newer');
  perform t.admin_rewrite_from(tn, hseq + 2, '{"quietly":"changed"}');
  s := core.audit_chain_status(tn);
  perform t.ok((s->>'ok')::boolean, 'LIMIT: a rewrite after the newest anchor is not detected by anyone, which is why receipts must be taken often');
  perform t.eq((core.verify_audit_receipts(tn, rc)->>'events_after_newest_receipt')::int, 6, 'the receipt check reports how much is not covered');
  perform t.admin_delete_tail(tn, 2);
  perform t.ok((core.audit_chain_status(tn)->>'ok')::boolean, 'LIMIT: deleting events newer than the newest anchor is not detected either');
end $$;

-- reorder and replay
do $$
declare a jsonb := t.mk('Reorder', 12); tn uuid := (a->>'tenant')::uuid; s jsonb; copy core.audit_events;
begin
  alter table core.audit_events disable trigger audit_no_change;
  update core.audit_events set seq = 1000 where tenant_id = tn and seq = 5;
  update core.audit_events set seq = 5 where tenant_id = tn and seq = 6;
  update core.audit_events set seq = 6 where tenant_id = tn and seq = 1000;
  alter table core.audit_events enable trigger audit_no_change;
  s := core.audit_chain_status(tn);
  perform t.ok(not (s->>'ok')::boolean and t.problem_codes(s) like '%chain_broken%', 'swapping two events breaks the chain');
  perform t.eq((s->'problems'->0->>'at')::int, 5, 'at the first swapped place');
end $$;
do $$
declare a jsonb := t.mk('Replay', 12); tn uuid := (a->>'tenant')::uuid; s jsonb; e core.audit_events; nx bigint;
begin
  select * into e from core.audit_events where tenant_id = tn and seq = 3;
  select max(seq) + 1 into nx from core.audit_events where tenant_id = tn;
  alter table core.audit_events disable trigger audit_events_chain;
  perform t.expect_error(format('insert into core.audit_events (tenant_id, seq, actor, action, target_type, target_id, payload, prev_hash, hash, occurred_at, source, correlation_id, evidence_refs) select tenant_id, seq, actor, action, target_type, target_id, payload, prev_hash, hash, occurred_at, source, correlation_id, evidence_refs from core.audit_events where tenant_id = %L and seq = 3', tn), 'duplicate key');
  insert into core.audit_events (tenant_id, seq, actor, action, target_type, target_id, payload, prev_hash, hash, occurred_at, source, correlation_id, evidence_refs)
    values (tn, nx, e.actor, e.action, e.target_type, e.target_id, e.payload, e.prev_hash, e.hash, e.occurred_at, e.source, e.correlation_id, e.evidence_refs);
  alter table core.audit_events enable trigger audit_events_chain;
  s := core.audit_chain_status(tn);
  perform t.ok(not (s->>'ok')::boolean and (s->'problems'->0->>'at')::bigint = nx, 'an old event replayed at the end breaks the chain at the replay');
end $$;

-- an administrator who also wipes the anchors: only the owner's outside copy remains
do $$
declare a jsonb := t.mk('Wipe', 18); tn uuid := (a->>'tenant')::uuid; own uuid := (a->>'owner')::uuid; aud uuid := (a->>'auditor')::uuid; s jsonb; rc jsonb; hseq bigint; v jsonb;
begin
  select seq into hseq from core.record_audit_anchor(tn, own, 'owner_receipt', 'printed and filed', null);
  rc := jsonb_build_array(t.receipt(tn, hseq));
  perform t.logn(tn, own, 2, 'after');
  perform t.admin_wipe_anchors(tn);
  perform t.admin_delete_tail(tn, 4);
  s := core.audit_chain_status(tn);
  perform t.ok((s->>'ok')::boolean and s->'warnings'->0->>'code' = 'never_anchored', 'with the anchors wiped the database alone cannot see the deletion');
  v := core.verify_audit_receipts(tn, rc);
  perform t.ok(not (v->>'ok')::boolean and v->'receipts'->0->>'verdict' = 'missing_tail', 'the receipt the owner kept still does');
  -- the same with a consistent rewrite instead of a deletion
  perform t.logn(tn, own, 6, 'regrow');
  select seq into hseq from core.record_audit_anchor(tn, own, 'owner_receipt', 'second copy', null);
  rc := jsonb_build_array(t.receipt(tn, hseq));
  perform t.admin_wipe_anchors(tn);
  perform t.admin_rewrite_from(tn, 3, '{"history":"rewritten"}');
  perform t.ok((core.audit_chain_status(tn)->>'ok')::boolean, 'a consistent rewrite with the anchors wiped passes the database checks');
  perform t.eq(core.verify_audit_receipts(tn, rc)->'receipts'->0->>'verdict', 'rewritten', 'the receipt catches the rewrite');
end $$;

-- receipts: malformed, conflicting, too many, empty, upper case
do $$
declare a jsonb := t.mk('Receipts', 10); tn uuid := (a->>'tenant')::uuid; v jsonb; good jsonb;
begin
  good := t.receipt(tn, 4);
  v := core.verify_audit_receipts(tn, jsonb_build_array(jsonb_build_object('seq', 4, 'hash', upper(good->>'hash'))));
  perform t.ok((v->>'ok')::boolean, 'upper case hex is accepted');
  v := core.verify_audit_receipts(tn, jsonb_build_array(jsonb_build_object('seq', 'x', 'hash', 'zz'), good));
  perform t.ok(not (v->>'ok')::boolean and v->'receipts'->0->>'verdict' = 'malformed' and v->'receipts'->1->>'verdict' = 'match', 'a malformed receipt is reported, the good one still checks');
  v := core.verify_audit_receipts(tn, jsonb_build_array(good, jsonb_build_object('seq', 4, 'hash', repeat('0', 64))));
  perform t.ok(not (v->>'ok')::boolean and v->'receipts'->1->>'verdict' = 'conflicting_receipts', 'two different hashes for one event conflict');
  perform t.expect_error(format('select core.verify_audit_receipts(%L,''[]''::jsonb)', tn), 'bad_receipts');
  perform t.expect_error(format('select core.verify_audit_receipts(%L,''{}''::jsonb)', tn), 'bad_receipts');
  perform t.expect_error(format('select core.verify_audit_receipts(%L,(select jsonb_agg(%L::jsonb) from generate_series(1,201)))', tn, good::text), 'bad_receipts');
  -- an old receipt replayed as if it were current only covers what it covers
  perform t.logn(tn, (a->>'owner')::uuid, 8, 'later');
  v := core.verify_audit_receipts(tn, jsonb_build_array(good));
  perform t.ok((v->>'ok')::boolean and (v->>'events_after_newest_receipt')::int = (select max(seq)::int - 4 from core.audit_events where tenant_id = tn), 'an old receipt is valid but says how much it does not cover');
end $$;

-- staleness is a warning, not a failure
do $$
declare a jsonb := t.mk('Stale', 5); tn uuid := (a->>'tenant')::uuid; own uuid := (a->>'owner')::uuid; aud uuid := (a->>'auditor')::uuid; s jsonb;
begin
  perform core.record_audit_anchor(tn, aud, 'automatic', null, null);
  perform t.logn(tn, own, 201, 'many');
  s := core.audit_chain_status(tn);
  perform t.ok((s->>'ok')::boolean and s->'warnings'->0->>'code' = 'anchor_stale', 'more than 200 events since the last anchor is a warning');
  perform core.record_audit_anchor(tn, aud, 'automatic', null, null);
  perform t.eq(jsonb_array_length(core.audit_chain_status(tn)->'warnings'), 0, 'and a new anchor clears it');
end $$;

-- interrupted anchoring leaves nothing; a retry works
do $$
declare a jsonb := t.mk('Interrupted', 9); tn uuid := (a->>'tenant')::uuid; aud uuid := (a->>'auditor')::uuid; r record;
begin
  begin
    select * into r from core.record_audit_anchor(tn, aud, 'automatic', null, null);
    raise exception 'INTERRUPTED';
  exception when others then
    if sqlerrm <> 'INTERRUPTED' then raise; end if;
  end;
  perform t.eq((select count(*)::int from core.audit_anchors where tenant_id = tn), 0, 'a rolled-back anchor leaves no row');
  perform t.ok((select created from core.record_audit_anchor(tn, aud, 'automatic', null, null)), 'and the retry creates it');
end $$;
rollback;
select 'ok 105_audit_anchors' as result;

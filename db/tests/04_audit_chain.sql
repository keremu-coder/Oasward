begin;
do $$
declare a jsonb := t.company('Epsilon'); tn uuid; own uuid; h uuid; n bigint; broken bigint; cp bigint; top record;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid;
  perform core.use_tenant(tn);
  h := t.hold(a);
  perform core.release_hold(tn, h, own, 'reject', 'Chain test: vendor not verified', t.stepup(a, own), 'chain-0001', false, null);
  select count(*) into n from core.audit_events where tenant_id = tn;
  perform t.ok(n >= 12, 'every protected step wrote an audit event');
  perform t.eq((select min(seq) from core.audit_events where tenant_id = tn), 1::bigint, 'chain starts at 1');
  perform t.eq((select max(seq) from core.audit_events where tenant_id = tn), n, 'chain has no gaps');
  perform t.ok(core.verify_audit_chain(tn) is null, 'a fresh chain verifies');

  -- Append-only for everyone, including the table owner and a superuser, unless a trigger is switched off on purpose.
  perform t.expect_error('update core.audit_events set action = ''nothing happened''', 'append_only');
  perform t.expect_error('delete from core.audit_events where seq = 3', 'append_only');
  perform t.expect_error('truncate core.audit_events', 'append_only');

  -- A privileged operator who disables the guard and edits history is caught by verification.
  alter table core.audit_events disable trigger audit_no_change;
  update core.audit_events set payload = '{"reason":"edited later"}' where tenant_id = tn and seq = 5;
  alter table core.audit_events enable trigger audit_no_change;
  select core.verify_audit_chain(tn) into broken;
  perform t.eq(broken, 5::bigint, 'edited event is found at its position');

  -- Deleting an event is found too (the next event no longer links).
  alter table core.audit_events disable trigger audit_no_change;
  update core.audit_events set payload = '{}' where tenant_id = tn and seq = 5;  -- undo is not possible: the hash was computed from the old payload
  delete from core.audit_events where tenant_id = tn and seq = 2;
  alter table core.audit_events enable trigger audit_no_change;
  perform t.ok(core.verify_audit_chain(tn) is not null, 'a missing event is found');
end $$;
rollback;

begin;
do $$
declare a jsonb := t.company('Zeta'); b jsonb := t.company('Eta'); tn uuid; top record; cp bigint;
begin
  tn := (a->>'tenant')::uuid;
  perform core.use_tenant(tn);
  -- Each tenant has its own chain starting at 1.
  perform t.eq((select min(seq) from core.audit_events where tenant_id = tn), 1::bigint, 'zeta chain starts at 1');
  set local role oasward_app;
  perform t.eq((select min(seq) from core.audit_events where tenant_id = (b->>'tenant')::uuid), null::bigint, 'zeta context cannot even see eta rows');
  reset role;

  -- A checkpoint is signed outside the database. It must agree with the chain, and it cannot be edited.
  select seq, hash into top from core.audit_events where tenant_id = tn order by seq desc limit 1;
  insert into core.audit_checkpoints (tenant_id, seq, hash, signed_by, signature) values (tn, top.seq, top.hash, 'anchor-key-1', '\xdeadbeef') returning id into cp;
  perform t.ok(core.chain_matches_checkpoint(tn, cp), 'checkpoint matches the chain it covers');
  perform t.expect_error(format('update core.audit_checkpoints set hash = ''\x00'' where id = %L', cp), 'append_only');
  insert into core.audit_checkpoints (tenant_id, seq, hash, signed_by, signature) values (tn, top.seq, sha256('forged'::bytea), 'anchor-key-1', '\xdeadbeef') returning id into cp;
  perform t.ok(not core.chain_matches_checkpoint(tn, cp), 'a checkpoint that disagrees with the chain is detected');
end $$;
rollback;

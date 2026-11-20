begin;
do $$
declare a jsonb := t.company('Juliet'); tn uuid; own uuid; fin uuid; k bytea := sha256('a-long-random-recovery-key'::bytea); bad bytea := sha256('guess'::bytea);
  r jsonb; req uuid; su uuid; res jsonb; i int; newid uuid;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid;
  perform core.use_tenant(tn);
  -- only an owner, with fresh authentication, can set the key
  perform t.expect_error(format('select core.set_recovery_key(%L,%L,%L,%L,null)', tn, fin, k, t.stepup(a, fin)), 'owner_authority_required');
  perform t.expect_error(format('select core.set_recovery_key(%L,%L,%L,%L,null)', tn, own, k, gen_random_uuid()), 'fresh_authentication_required');
  perform core.set_recovery_key(tn, own, k, t.stepup(a, own), 'c');

  -- a wrong key starts nothing; five wrong keys lock attempts, even the right one
  r := core.start_recovery(tn, bad, 'lost all devices', 'c');
  perform t.ok((r->>'started')::boolean is false, 'wrong key starts nothing');
  for i in 1..4 loop perform core.start_recovery(tn, bad, '', 'c'); end loop;
  r := core.start_recovery(tn, k, 'lost all devices', 'c');
  perform t.eq(r->>'reason', 'locked', 'locked after five wrong guesses');
  delete from core.recovery_misses where tenant_id = tn;

  -- the right key opens a waiting period, not access; a second start returns the same request
  r := core.start_recovery(tn, k, 'lost all devices', 'c');
  perform t.ok((r->>'started')::boolean, 'right key starts the wait');
  req := (r->>'request')::uuid;
  perform t.eq(core.start_recovery(tn, k, 'again', 'c')->>'request', req::text, 'one waiting request only');
  perform t.expect_error(format('select core.complete_recovery(%L,%L,%L,''New Owner'',null)', tn, req, k), 'recovery_waiting');
  perform t.ok(exists (select 1 from core.outbox_events where tenant_id = tn and event_type = 'recovery.started'), 'every owner is alerted through the outbox');

  -- an owner can cancel; a non-owner cannot; after a cancel the same key can start again
  perform t.expect_error(format('select core.cancel_recovery(%L,%L,%L,''not me at all'',null)', tn, fin, req), 'owner_authority_required');
  perform core.cancel_recovery(tn, own, req, 'it was not me', 'c');
  perform t.eq((select state from core.recovery_requests where id = req), 'CANCELLED', 'cancelled');
  r := core.start_recovery(tn, k, 'lost all devices', 'c');
  req := (r->>'request')::uuid;

  -- after the wait, the wrong key fails and the right key hands over ownership
  update core.recovery_requests set ready_at = now() - interval '1 minute' where id = req;
  perform t.ok((core.complete_recovery(tn, req, bad, 'New Owner', 'c')->>'completed')::boolean is false, 'wrong key at the end fails');
  res := core.complete_recovery(tn, req, k, 'New Owner', 'c');
  perform t.ok((res->>'completed')::boolean, 'completed');
  newid := (res->>'identity')::uuid;
  perform t.ok(core.active_authority(tn, newid, null) is not null, 'the new owner holds authority');
  perform t.ok(core.active_authority(tn, own, null) is null, 'the owner who set the key no longer does');
  perform t.ok(not exists (select 1 from core.recovery_keys where tenant_id = tn and revoked_at is null), 'the key is used up');
  perform t.expect_error(format('select core.complete_recovery(%L,%L,%L,''Again'',null)', tn, req, k), 'recovery_not_waiting');
  perform t.ok(core.verify_audit_chain(tn) is null, 'chain verifies');
end $$;
rollback;

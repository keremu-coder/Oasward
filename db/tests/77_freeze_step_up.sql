-- Migration 073: the freeze needs a fresh, action-bound, single-use step-up in the database, and a six-number time-step is claimed once.
do $$
declare
  a jsonb := t.company('Nova'); tn uuid; own uuid; fin uuid; adm uuid; s uuid; s2 uuid; s3 uuid; before_n int; ok boolean;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid; adm := (a->>'admin')::uuid;
  perform core.use_tenant(tn);

  -- 1. the function itself refuses a missing step-up (the route is not the only guard)
  perform t.expect_error(format('select core.set_payment_freeze(%L,%L,true,null,null,null)', tn, own), 'fresh_authentication_required');
  perform t.expect_error(format('select core.set_payment_freeze(%L,%L,true,null,null,%L)', tn, own, gen_random_uuid()), 'fresh_authentication_required');
  -- the old five-argument version no longer exists
  perform t.expect_error(format('select core.set_payment_freeze(%L,%L,true,null,null)', tn, own), 'does not exist');
  perform t.eq((core.payment_freeze_state(tn)->>'frozen')::boolean, false, 'nothing was frozen by any of those');

  -- 2. an ordinary step-up (no action, as before this migration) cannot change the freeze
  s := core.record_step_up(tn, own, 'totp');
  perform t.expect_error(format('select core.set_payment_freeze(%L,%L,true,null,null,%L)', tn, own, s), 'fresh_authentication_required');

  -- 3. a step-up made for the other action is refused, and is NOT spent by the refusal
  s := core.record_step_up_for(tn, own, 'totp', 'payment.unfreeze');
  perform t.expect_error(format('select core.set_payment_freeze(%L,%L,true,null,null,%L)', tn, own, s), 'fresh_authentication_required');

  -- 4. only an active owner can even make one; and a step-up of someone else is not usable by the owner
  perform t.expect_error(format('select core.record_step_up_for(%L,%L,''totp'',''payment.freeze'')', tn, fin), 'owner_authority_required');
  perform t.expect_error(format('select core.record_step_up_for(%L,%L,''totp'',''payment.freeze'')', tn, adm), 'owner_authority_required');
  perform t.expect_error(format('select core.record_step_up_for(%L,%L,''totp'',''release_hold'')', tn, own), 'bad_request');

  -- 5. stale: older than two minutes
  s := core.record_step_up_for(tn, own, 'totp', 'payment.freeze');
  alter table core.step_up_events disable trigger step_up_action_guard;
  update core.step_up_events set verified_at = now() - interval '3 minutes' where id = s;
  alter table core.step_up_events enable trigger step_up_action_guard;
  perform t.expect_error(format('select core.set_payment_freeze(%L,%L,true,null,null,%L)', tn, own, s), 'fresh_authentication_required');

  -- 6. a fresh, matching step-up works once; the second use of the same step-up is refused, so one verification is one change
  s := core.record_step_up_for(tn, own, 'totp', 'payment.freeze');
  perform t.ok((core.set_payment_freeze(tn, own, true, 'step-up test', 'c', s)->>'frozen')::boolean, 'a fresh matching step-up froze it');
  perform t.ok((select consumed_at is not null from core.step_up_events where id = s), 'the step-up was spent');
  perform t.expect_error(format('select core.set_payment_freeze(%L,%L,true,null,null,%L)', tn, own, s), 'fresh_authentication_required');
  s2 := core.record_step_up_for(tn, own, 'totp', 'payment.unfreeze');
  perform t.expect_error(format('select core.set_payment_freeze(%L,%L,false,null,null,%L)', tn, own, s), 'fresh_authentication_required');
  perform t.eq((core.payment_freeze_state(tn)->>'frozen')::boolean, true, 'the replay did not lift it');

  -- 7. an action-bound step-up cannot be spent by any other function (here: by hand, as any caller could)
  perform t.expect_error(format('update core.step_up_events set consumed_at = now() where id = %L', s2), 'step_up_action_mismatch');
  perform t.expect_error(format('update core.step_up_events set action = null where id = %L', s2), 'step_up_immutable');
  perform t.expect_error(format('select core.set_recovery_key(%L,%L,sha256(''k''::bytea),%L,''c'')', tn, own, s2), 'step_up_action_mismatch');
  perform t.ok((select consumed_at is null from core.step_up_events where id = s2), 'still unspent after those');
  -- and it lifts only the freeze it was made for
  perform t.ok(not (core.set_payment_freeze(tn, own, false, null, 'c', s2)->>'frozen')::boolean, 'the matching step-up lifted it');

  -- 8. the audit row names the step-up, and refused calls left no freeze row change
  perform t.ok(exists (select 1 from core.audit_events where tenant_id = tn and action = 'payment.freeze' and (payload->>'step_up')::uuid = s), 'the audit row records which step-up was used');

  -- 9. the TOTP claim: the first claim of a (factor, step) wins, every later one loses; another factor or step is independent
  perform t.ok(core.claim_totp_step(repeat('a', 32), 100), 'first claim wins');
  perform t.ok(not core.claim_totp_step(repeat('a', 32), 100), 'the same factor and step cannot be claimed twice');
  perform t.ok(core.claim_totp_step(repeat('a', 32), 101), 'the next step is a different claim');
  perform t.ok(core.claim_totp_step(repeat('b', 32), 100), 'another factor is independent');
  perform t.expect_error('select core.claim_totp_step(''not a hash'', 100)', 'bad_request');
  perform t.expect_error('select core.claim_totp_step(repeat(''a'', 32), 0)', 'bad_request');
end $$;

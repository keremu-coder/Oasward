-- Test 85: while payments are frozen, a hire claim cannot be approved (migration 074).
-- Attack: approving a hire claim raises hire_payable_room(), which decides whether a later hire payment needs the "hire_above_certified" hold.
-- During a freeze that would let a payment requested after the freeze is lifted skip that hold. Prevention: the approval itself is refused.
begin;
do $$
declare a jsonb := t.company('Hire85'); b jsonb := t.company('Other85'); tn uuid; own uuid; fin uuid; proc uuid; sto uuid; aud uuid; dir uuid; btn uuid; bown uuid;
  pr uuid; s1 uuid := gen_random_uuid(); o1 uuid := gen_random_uuid(); h1 uuid; cl1 uuid; cl2 uuid; l1 bigint; l2 bigint;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid; proc := (a->>'procurement')::uuid; sto := (a->>'storekeeper')::uuid;
  aud := (a->>'auditor')::uuid; dir := (a->>'director')::uuid; btn := (b->>'tenant')::uuid; bown := (b->>'owner')::uuid;
  perform core.use_tenant(tn);
  pr := core.propose_project(tn, fin, 'HR85', 'Hire job', 100000000, proc, 'c'); perform core.decide_project(tn, own, pr, 'approve', 'budget looks right', 'c');
  set local session_replication_role = replica;
  insert into core.suppliers (id, tenant_id, name, status, proposed_by) values (s1, tn, 'Delta Cranes', 'verified', proc);
  insert into core.purchase_orders (id, tenant_id, requisition_id, supplier_id, bank_account_id, amount_minor, currency, state, created_by) values
    (o1, tn, gen_random_uuid(), s1, gen_random_uuid(), 50000000, 'NGN', 'APPROVED', proc);
  set local session_replication_role = origin;
  h1 := core.propose_hire(tn, proc, pr, s1, o1, 'EQUIPMENT', '50t crane', 'day', 5000000, 10, 'c');
  perform core.decide_hire(tn, dir, h1, 'approve', 'rate is fair for the market', 'c');
  l1 := core.log_hire_days(tn, sto, h1, current_date - 3, 1, 'crane on the jetty', 'c');
  l2 := core.log_hire_days(tn, sto, h1, current_date - 2, 1, 'crane on the jetty again', 'c');
  perform core.confirm_hire_days(tn, aud, l1, 'confirm', 'c');
  perform core.confirm_hire_days(tn, aud, l2, 'confirm', 'c');
  cl1 := core.submit_hire_claim(tn, fin, h1, 1, 'INV-85-1', 'c');
  cl2 := core.submit_hire_claim(tn, fin, h1, 1, 'INV-85-2', 'c');
  perform t.eq(core.hire_payable_room(tn, o1), 0::bigint, 'no approved claim yet, so no room to pay');

  -- the owner freezes payments
  perform t.freeze(tn, own, true, 'test freeze');

  -- ATTACK: the finance person who filed the claims and a director who certifies them approve a claim to raise the payable room
  perform t.expect_error(format('select core.decide_hire_claim(%L,%L,%L,''approve'',''days match the site log'',null)', tn, dir, cl1), 'payment_frozen');
  perform t.eq((select state from core.hire_claims where id = cl1), 'SUBMITTED', 'PREVENTED: the claim is still waiting');
  perform t.eq(core.hire_payable_room(tn, o1), 0::bigint, 'PREVENTED: the payable room did not grow during the freeze');
  perform t.eq(core.project_spent(tn, pr), 0::bigint, 'and the project was not charged (the refusal undid the whole step)');
  -- ATTACK by a direct write, with no function in the way
  perform t.expect_error(format('update core.hire_claims set state = ''APPROVED'' where id = %L', cl1), 'payment_frozen');
  perform t.eq((select state from core.hire_claims where id = cl1), 'SUBMITTED', 'PREVENTED: a direct write is refused too');
  -- a claim inserted already approved is refused as well
  perform t.expect_error(format('insert into core.hire_claims (tenant_id, agreement_id, units, rate_minor, amount_minor, invoice_ref, claimed_by, state) values (%L, %L, 0.1, 5000000, 500000, ''INV-85-9'', %L, ''APPROVED'')', tn, h1, fin), 'payment_frozen');

  -- still allowed while frozen: rejecting a claim moves nothing
  perform core.decide_hire_claim(tn, dir, cl2, 'reject', 'duplicate of the first claim', 'c');
  perform t.eq((select state from core.hire_claims where id = cl2), 'REJECTED', 'a claim can still be rejected while frozen');

  -- another company's freeze state is its own: company B (not frozen) is not affected by A's freeze, and A is not affected by B's
  perform t.freeze(btn, bown, true, 'other company freeze');
  perform t.freeze(btn, bown, false, 'other company lift');
  perform core.use_tenant(tn);
  perform t.expect_error(format('select core.decide_hire_claim(%L,%L,%L,''approve'',''days match the site log'',null)', tn, dir, cl1), 'payment_frozen');

  -- lifting the freeze: the claim can be approved, and only now does the room grow
  perform t.freeze(tn, own, false, 'test unfreeze');
  perform core.decide_hire_claim(tn, dir, cl1, 'approve', 'days match the site log', 'c');
  perform t.eq((select state from core.hire_claims where id = cl1), 'APPROVED', 'approved after the freeze was lifted');
  perform t.eq(core.hire_payable_room(tn, o1), 5000000::bigint, 'the payable room grew only after the lift');
end $$;
rollback;

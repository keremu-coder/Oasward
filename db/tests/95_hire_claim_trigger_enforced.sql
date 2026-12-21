-- Test 95: migration 074's trigger is installed and enforced for DIRECT writes by ordinary roles, not only through decide_hire_claim.
-- (A superuser session with session_replication_role = replica skips every trigger in PostgreSQL, the freeze guards from 071 included; that needs superuser and is outside this protection.)
begin;
do $$
declare a jsonb := t.company('Hire95'); b jsonb := t.company('Other95'); tn uuid; own uuid; fin uuid; proc uuid; sto uuid; aud uuid; dir uuid; btn uuid; bown uuid;
  pr uuid; s1 uuid := gen_random_uuid(); o1 uuid := gen_random_uuid(); h1 uuid; cl1 uuid; cl2 uuid; l1 bigint; l2 bigint;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid; fin := (a->>'finance')::uuid; proc := (a->>'procurement')::uuid; sto := (a->>'storekeeper')::uuid;
  aud := (a->>'auditor')::uuid; dir := (a->>'director')::uuid; btn := (b->>'tenant')::uuid; bown := (b->>'owner')::uuid;
  perform core.use_tenant(tn);
  pr := core.propose_project(tn, fin, 'HR95', 'Hire job', 100000000, proc, 'c'); perform core.decide_project(tn, own, pr, 'approve', 'budget looks right', 'c');
  set local session_replication_role = replica;
  insert into core.suppliers (id, tenant_id, name, status, proposed_by) values (s1, tn, 'Gamma Cranes', 'verified', proc);
  insert into core.purchase_orders (id, tenant_id, requisition_id, supplier_id, bank_account_id, amount_minor, currency, state, created_by) values
    (o1, tn, gen_random_uuid(), s1, gen_random_uuid(), 50000000, 'NGN', 'APPROVED', proc);
  set local session_replication_role = origin;
  h1 := core.propose_hire(tn, proc, pr, s1, o1, 'EQUIPMENT', '50t crane', 'day', 5000000, 10, 'c');
  perform core.decide_hire(tn, dir, h1, 'approve', 'rate is fair for the market', 'c');
  l1 := core.log_hire_days(tn, sto, h1, current_date - 3, 1, 'crane on the jetty', 'c');
  l2 := core.log_hire_days(tn, sto, h1, current_date - 2, 1, 'crane on the jetty again', 'c');
  perform core.confirm_hire_days(tn, aud, l1, 'confirm', 'c');
  perform core.confirm_hire_days(tn, aud, l2, 'confirm', 'c');
  cl1 := core.submit_hire_claim(tn, fin, h1, 1, 'INV-95-1', 'c');
  cl2 := core.submit_hire_claim(tn, fin, h1, 1, 'INV-95-2', 'c');
  perform t.eq(core.hire_payable_room(tn, o1), 0::bigint, 'no approved claim yet, so no room to pay');

  perform t.freeze(tn, own, true, 'test freeze');
  declare msg text; begin
    -- The trigger itself: installed, enabled for ordinary sessions, row level, BEFORE, on INSERT and UPDATE, calling the security-definer guard.
    perform t.eq((select count(*) from pg_trigger where tgrelid = 'core.hire_claims'::regclass and tgname = 'hire_claim_freeze_guard' and not tgisinternal)::int, 1, 'the hire claim guard trigger is installed');
    perform t.eq((select tgenabled::text from pg_trigger where tgrelid = 'core.hire_claims'::regclass and tgname = 'hire_claim_freeze_guard'), 'O', 'and enabled (fires for every ordinary session)');
    perform t.eq((select tgtype::int from pg_trigger where tgrelid = 'core.hire_claims'::regclass and tgname = 'hire_claim_freeze_guard'), 1 + 2 + 4 + 16, 'row level, BEFORE, INSERT and UPDATE');
    perform t.eq((select prosecdef from pg_proc where oid = 'core.hire_claim_freeze_guard()'::regprocedure), true, 'the guard runs as its owner, not as the caller');

    -- Direct writes by the table owner role (not the application function, not a superuser): refused by the trigger.
    set local role oasward_core;
    begin
      update core.hire_claims set state = 'APPROVED' where id = cl1;
      msg := 'NOT REFUSED';
    exception when others then msg := sqlerrm;
    end;
    reset role;
    perform t.ok(msg like 'payment_frozen%', 'a direct UPDATE by the table owner role is refused: ' || coalesce(msg, 'null'));
    set local role oasward_core;
    begin
      insert into core.hire_claims (tenant_id, agreement_id, units, rate_minor, amount_minor, invoice_ref, claimed_by, state) values (tn, h1, 0.1, 5000000, 500000, 'INV-95-9', fin, 'APPROVED');
      msg := 'NOT REFUSED';
    exception when others then msg := sqlerrm;
    end;
    reset role;
    perform t.ok(msg like 'payment_frozen%', 'a direct INSERT of an approved claim by the table owner role is refused: ' || coalesce(msg, 'null'));
    -- The application login cannot approve a claim by a direct write at all (no privilege); refusal for either reason keeps the claim waiting.
    set local role oasward_app;
    begin
      update core.hire_claims set state = 'APPROVED' where id = cl1;
      msg := 'NOT REFUSED';
    exception when others then msg := sqlerrm;
    end;
    reset role;
    perform t.ok(msg <> 'NOT REFUSED', 'the application login cannot approve a claim by a direct write: ' || coalesce(msg, 'null'));
    perform t.eq((select state from core.hire_claims where id = cl1), 'SUBMITTED', 'the claim is still waiting after every direct attempt');
    -- After the freeze is lifted the same direct write by the owner role works, so the refusals above were the freeze and nothing else.
    perform t.freeze(tn, own, false, 'lift');
    set local role oasward_core;
    update core.hire_claims set state = 'APPROVED' where id = cl1;
    reset role;
    perform t.eq((select state from core.hire_claims where id = cl1), 'APPROVED', 'once lifted, the same write goes through');
  end;
end $$;
rollback;

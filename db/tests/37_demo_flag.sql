-- Test 37: a demo company is marked once, stays marked, and cannot release, instruct, send, confirm or reconcile a payment.
begin;
do $$
declare real_co jsonb := t.company('RealCo'); demo jsonb := t.company('DemoCo'); rt uuid := (real_co->>'tenant')::uuid; dt uuid := (demo->>'tenant')::uuid;
  pay uuid := gen_random_uuid();
begin
  perform t.ok(not core.is_demo(rt) and not core.is_demo(dt), 'every company starts as a real one');
  perform t.expect_error(format('update core.organizations set is_demo = true where id = %L', dt), 'demo_flag_only_by_mark_demo');
  perform core.mark_demo(dt);
  perform t.ok(core.is_demo(dt) and not core.is_demo(rt), 'only the marked company is a demo');
  perform t.expect_error(format('update core.organizations set is_demo = false where id = %L', dt), 'demo_flag_permanent');
  perform t.expect_error(format('select core.mark_demo(%L)', gen_random_uuid()), 'company_not_found');

  -- a held payment on the demo company cannot be released
  perform core.use_tenant(dt);
  perform t.hold(demo);
  perform t.expect_error(format('insert into core.hold_decisions (tenant_id, hold_id, decision, decided_by, authority_id, step_up_id, reason, idempotency_key) select tenant_id, id, ''release'', %L, %L, gen_random_uuid(), ''A reason long enough'', ''demo-release-1'' from core.critical_holds where tenant_id = %L limit 1', demo->>'owner', demo->>'authority', dt), 'demo_company');

  -- the bank steps are refused on a demo company, and allowed on a real one. The fixture rows skip the other triggers; the demo guard is told to fire anyway.
  alter table core.payments enable always trigger a0_payments_demo_step;
  set local session_replication_role = replica;
  insert into core.payments (id, tenant_id, invoice_id, order_id, supplier_id, bank_account_id, amount_minor, currency, state, requested_by)
    values (pay, dt, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 100000, 'NGN', 'PENDING_APPROVAL', (demo->>'finance')::uuid);
  perform t.expect_error(format('update core.payments set state = ''INSTRUCTED'' where id = %L', pay), 'demo_company');
  perform t.expect_error(format('update core.payments set state = ''SUBMITTED'' where id = %L', pay), 'demo_company');
  perform t.expect_error(format('update core.payments set state = ''CONFIRMED'' where id = %L', pay), 'demo_company');
  perform t.expect_error(format('update core.payments set state = ''RECONCILED'' where id = %L', pay), 'demo_company');
  update core.payments set state = 'REJECTED' where id = pay;
  perform t.eq((select state from core.payments where id = pay), 'REJECTED', 'a demo payment can still be rejected');

  -- a company with a payment on record can never be made a demo
  perform core.use_tenant(rt);
  insert into core.payments (tenant_id, invoice_id, order_id, supplier_id, bank_account_id, amount_minor, currency, state, requested_by)
    values (rt, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 100000, 'NGN', 'APPROVED', (real_co->>'finance')::uuid);
  perform t.expect_error(format('select core.mark_demo(%L)', rt), 'company_has_payments');
  update core.payments set state = 'INSTRUCTED' where tenant_id = rt;
  perform t.eq((select count(*)::int from core.payments where tenant_id = rt and state = 'INSTRUCTED'), 1, 'a real company still instructs its payment');
end $$;
rollback;

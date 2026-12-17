-- Test 52: migration 051 widens detection (value in company currency, wider just-under band inside 90 days, new split shapes,
-- wider near-duplicate) and keeps the quiet cases quiet.
begin;
create temp table ctx on commit drop as select t.company('Wider') as co;
create function pg_temp.sup(p_name text, p_acct text) returns uuid language plpgsql as $$
declare c jsonb := (select co from ctx); i uuid := gen_random_uuid();
begin
  insert into core.suppliers (id, tenant_id, name, status, proposed_by) values (i, (c->>'tenant')::uuid, p_name, 'verified', (c->>'procurement')::uuid);
  insert into core.supplier_bank_accounts (tenant_id, supplier_id, bank_name, account_no, account_name, status, proposed_by, verified_by, verified_at)
    values ((c->>'tenant')::uuid, i, 'GTBank', p_acct, 'Acct ' || p_name, 'verified', (c->>'procurement')::uuid, (c->>'finance')::uuid, now() - interval '300 days');
  return i;
end $$;
create temp sequence seq;
create function pg_temp.inv(p_sup uuid, p_amount bigint, p_days_ago numeric, p_cur text default 'NGN') returns void language plpgsql as $$
declare c jsonb := (select co from ctx);
begin
  insert into core.invoices (tenant_id, order_id, supplier_id, invoice_no, quantity, amount_minor, currency, account_no, evidence_id, submitted_by, created_at)
    values ((c->>'tenant')::uuid, gen_random_uuid(), p_sup, 'W-' || nextval('seq'), 1, p_amount, p_cur, (select account_no from core.supplier_bank_accounts where supplier_id = p_sup limit 1),
            gen_random_uuid(), (c->>'procurement')::uuid, now() - p_days_ago * interval '1 day');
end $$;

do $$
declare c jsonb := (select co from ctx); tn uuid := (c->>'tenant')::uuid; aud uuid := (c->>'auditor')::uuid; fin uuid := (c->>'finance')::uuid;
  usd uuid; nousd uuid; far uuid; near uuid; pair uuid; uneven uuid; smallp uuid; wide uuid; smalldup uuid; n int; r uuid;
begin
  perform core.use_tenant(tn);
  set local session_replication_role = replica;
  with r as (insert into core.fx_rates (tenant_id, currency, kobo_per_unit, source_note, recorded_by) values (tn, 'USD', 158000, 'bank rate sheet', fin) returning id)
    insert into core.fx_confirmations (rate_id, tenant_id, confirmed_by) select id, tn, aud from r;
  usd := pg_temp.sup('Dollar Ltd', '8000000001');
  perform pg_temp.inv(usd, 60100, 40, 'USD'); perform pg_temp.inv(usd, 60120, 20, 'USD'); perform pg_temp.inv(usd, 60090, 3, 'USD');
  nousd := pg_temp.sup('Euro Ltd', '8000000002');   -- no EUR rate on file: cannot be judged
  perform pg_temp.inv(nousd, 60100, 40, 'EUR'); perform pg_temp.inv(nousd, 60120, 20, 'EUR'); perform pg_temp.inv(nousd, 60090, 3, 'EUR');
  far := pg_temp.sup('Far Apart Ltd', '8000000003');  -- near the limit, but 180 days apart
  perform pg_temp.inv(far, 92000000, 180); perform pg_temp.inv(far, 94500000, 3);
  near := pg_temp.sup('Lower Band Ltd', '8000000004'); -- 890k, inside the new 80 percent band, 3 weeks apart
  perform pg_temp.inv(near, 89000000, 25); perform pg_temp.inv(near, 89100000, 3);
  pair := pg_temp.sup('Two Pieces Ltd', '8000000005'); -- two even pieces in a day, together over the limit
  perform pg_temp.inv(pair, 60000000, 1.0); perform pg_temp.inv(pair, 60500000, 0.2);
  uneven := pg_temp.sup('Uneven Pieces Ltd', '8000000006'); -- two uneven pieces: not seen, by design
  perform pg_temp.inv(uneven, 45000000, 1.0); perform pg_temp.inv(uneven, 80000000, 0.2);
  smallp := pg_temp.sup('Small Change Ltd', '8000000007'); -- tiny near-duplicates: left alone
  perform pg_temp.inv(smallp, 80000, 5); perform pg_temp.inv(smallp, 80400, 1);
  wide := pg_temp.sup('Half Percent Ltd', '8000000008'); -- 0.5 percent apart, 5 days apart, big
  perform pg_temp.inv(wide, 80000000, 6); perform pg_temp.inv(wide, 80400000, 1);
  smalldup := pg_temp.sup('Same Size Later Ltd', '8000000009'); -- 0.01 percent apart, 30 days apart
  perform pg_temp.inv(smalldup, 80000000, 35); perform pg_temp.inv(smalldup, 80008000, 5);
  set local session_replication_role = origin;
  create temp table fl on commit drop as select supplier_id, flag from core.supplier_flags(tn, aud);

  perform t.ok(exists (select 1 from fl where supplier_id = usd and flag = 'invoices_just_under_limit'), 'dollar invoices are judged by their naira value');
  perform t.ok(not exists (select 1 from fl where supplier_id = nousd and flag in ('invoices_just_under_limit', 'invoices_split_under_limit')), 'invoices with no confirmed rate are not guessed at');
  perform t.ok(not exists (select 1 from fl where supplier_id = far and flag = 'invoices_just_under_limit'), 'two invoices near the limit months apart are quiet');
  perform t.ok(exists (select 1 from fl where supplier_id = near and flag = 'invoices_just_under_limit'), 'the 80 percent band catches 890k invoices close in time');
  perform t.ok(exists (select 1 from fl where supplier_id = pair and flag = 'invoices_split_under_limit'), 'two even pieces in a day are seen');
  perform t.ok(exists (select 1 from fl where supplier_id = uneven and flag = 'invoices_split_under_limit'), 'two uneven pieces are asked about when they are most of what this supplier billed');
  perform t.ok(not exists (select 1 from fl where supplier_id = smallp and flag = 'near_duplicate_invoice'), 'tiny near-duplicates are left alone');
  perform t.ok(exists (select 1 from fl where supplier_id = wide and flag = 'near_duplicate_invoice'), 'big invoices under 1 percent apart within a week are seen');
  perform t.ok(exists (select 1 from fl where supplier_id = smalldup and flag = 'near_duplicate_invoice'), 'a 0.01 percent difference 30 days apart is seen');
  set local role oasward_app;
  perform t.expect_error(format('select core.detect_value(%L, 100, %L)', tn, 'USD'), 'permission denied');
  reset role;
end $$;
rollback;

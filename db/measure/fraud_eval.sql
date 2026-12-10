-- Fraud detection measurement. Run by db/measure/run.sh against a throwaway database built from the migrations.
-- Every supplier below has a known label (fraud, legitimate look-alike, or ordinary background). The detection functions are run
-- exactly as the product runs them (core.supplier_flags) and each supplier is scored against its label.
--   fraud:      detected = at least one of the flags written as that scenario's target is raised.
--   legit:      false alarm = any flag at all (a flag is a question put to a person, so any flag costs someone's time).
--   background: ordinary suppliers with seeded random invoices, to measure how often the rules speak up when nothing is wrong.
-- Scenarios marked EVASION are variants written to slip past the rule on purpose. The set is synthetic and written by the engineer who knows
-- the rules, so a high recall here means "the rules do what they were written to do", not "this finds fraud in the world".
begin;
select setseed(0.4242) \g /dev/null
create temp table ctx as select t.company('Eval') as co;
create temp table scen (supplier_id uuid primary key, pattern text, variant text, kind text, targets text[]);
set local session_replication_role = replica;

create function pg_temp.sup(p_name text, p_acct text, p_pattern text, p_variant text, p_kind text, p_targets text[], p_verified_days int default 200) returns uuid
language plpgsql as $$
declare c jsonb := (select co from ctx); id uuid := gen_random_uuid();
begin
  insert into core.suppliers (id, tenant_id, name, status, proposed_by) values (id, (c->>'tenant')::uuid, p_name, 'verified', (c->>'procurement')::uuid);
  insert into core.supplier_bank_accounts (tenant_id, supplier_id, bank_name, account_no, account_name, status, proposed_by, verified_by, verified_at)
    values ((c->>'tenant')::uuid, id, 'GTBank', p_acct, 'Acct ' || p_name, 'verified', (c->>'procurement')::uuid, (c->>'finance')::uuid, now() - make_interval(days => p_verified_days));
  if p_kind <> 'helper' then insert into scen values (id, p_pattern, p_variant, p_kind, p_targets); end if;
  return id;
end $$;

create function pg_temp.inv(p_sup uuid, p_amount bigint, p_days_ago numeric, p_cur text default 'NGN') returns void
language plpgsql as $$
declare c jsonb := (select co from ctx); n bigint := nextval('pg_temp.invseq');
begin
  insert into core.invoices (tenant_id, order_id, supplier_id, invoice_no, quantity, amount_minor, currency, account_no, evidence_id, submitted_by, created_at)
    values ((c->>'tenant')::uuid, gen_random_uuid(), p_sup, 'E-' || n, 1, p_amount, p_cur, (select account_no from core.supplier_bank_accounts where supplier_id = p_sup order by verified_at desc limit 1),
            gen_random_uuid(), (c->>'procurement')::uuid, now() - p_days_ago * interval '1 day');
end $$;
create temp sequence invseq;

do $$
declare s uuid; h uuid; k int; a text; tn uuid := (select (co->>'tenant')::uuid from ctx); pr uuid := (select (co->>'procurement')::uuid from ctx); fin uuid := (select (co->>'finance')::uuid from ctx);
begin
  -- a confirmed USD rate on file (NGN 1,580 per dollar), as a company paying in dollars must have
  with r as (insert into core.fx_rates (tenant_id, currency, kobo_per_unit, source_note, recorded_by) values (tn, 'USD', 158000, 'bank rate sheet', fin) returning id)
    insert into core.fx_confirmations (rate_id, tenant_id, confirmed_by) select id, tn, (select (co->>'auditor')::uuid from ctx) from r;
  -- ===== FRAUD: shell suppliers sharing one bank account
  s := pg_temp.sup('A1 shared account', '5000000001', 'shared account', 'A1 two suppliers, same account', 'fraud', '{shared_bank_account}');
  h := pg_temp.sup('A1 partner', '5000000001', '', '', 'helper', '{}');
  h := pg_temp.sup('A3 first holder', '5000000003', '', '', 'helper', '{}');
  update core.supplier_bank_accounts set status = 'superseded' where supplier_id = h;
  insert into core.supplier_bank_accounts (tenant_id, supplier_id, bank_name, account_no, account_name, status, proposed_by, verified_by, verified_at)
    values (tn, h, 'GTBank', '5000000098', 'moved', 'verified', pr, fin, now() - interval '200 days');
  s := pg_temp.sup('A3 old account reused', '5000000003', 'shared account', 'A3 EVASION: the account was first another supplier''s, who then moved bank', 'fraud', '{shared_bank_account}');
  -- ===== FRAUD: bank details swapped before a payment
  s := pg_temp.sup('F1 account swapped', '5100000001', 'account swap', 'F1 replaced and re-verified 5 days ago', 'fraud', '{account_changed_before,account_recently_verified}', 5);
  update core.supplier_bank_accounts set status = 'superseded' where supplier_id = s;
  insert into core.supplier_bank_accounts (tenant_id, supplier_id, bank_name, account_no, account_name, status, proposed_by, verified_by, verified_at)
    values (tn, s, 'Access', '5100000002', 'new', 'verified', pr, fin, now() - interval '5 days');
  s := pg_temp.sup('F2 swap, aged out', '5100000003', 'account swap', 'F2 replaced 100 days ago', 'fraud', '{account_changed_before}', 200);
  update core.supplier_bank_accounts set status = 'superseded' where supplier_id = s;
  insert into core.supplier_bank_accounts (tenant_id, supplier_id, bank_name, account_no, account_name, status, proposed_by, verified_by, verified_at)
    values (tn, s, 'Access', '5100000004', 'new', 'verified', pr, fin, now() - interval '100 days');
  -- ===== FRAUD: invoices just under the owner-approval limit (NGN 1,000,000)
  s := pg_temp.sup('B1 just under', '5200000001', 'just under limit', 'B1 three invoices at 950k', 'fraud', '{invoices_just_under_limit}');
  perform pg_temp.inv(s, 95000000, 40); perform pg_temp.inv(s, 95010000, 20); perform pg_temp.inv(s, 94990000, 3);
  s := pg_temp.sup('B2 just under, lower band', '5200000002', 'just under limit', 'B2 EVASION: three invoices at 890k', 'fraud', '{invoices_just_under_limit,invoices_split_under_limit}');
  perform pg_temp.inv(s, 89000000, 40); perform pg_temp.inv(s, 89100000, 20); perform pg_temp.inv(s, 88900000, 3);
  s := pg_temp.sup('B3 just under, USD', '5200000003', 'just under limit', 'B3 EVASION: invoiced in USD, naira value about 950k each', 'fraud', '{invoices_just_under_limit,invoices_split_under_limit}');
  perform pg_temp.inv(s, 60100, 40, 'USD'); perform pg_temp.inv(s, 60120, 20, 'USD'); perform pg_temp.inv(s, 60090, 3, 'USD');
  s := pg_temp.sup('B4 below the band', '5200000004', 'just under limit', 'B4 EVASION (harder): three invoices at 780k, below 80 percent of the limit', 'fraud', '{invoices_just_under_limit,invoices_split_under_limit,invoices_clustered_large}');
  perform pg_temp.inv(s, 78000000, 40); perform pg_temp.inv(s, 78100000, 20); perform pg_temp.inv(s, 77900000, 3);
  -- ===== FRAUD: identical invoices
  s := pg_temp.sup('C1 same amount', '5300000001', 'repeated amount', 'C1 two invoices identical to the kobo', 'fraud', '{repeated_invoice_amount}');
  perform pg_temp.inv(s, 31250075, 30); perform pg_temp.inv(s, 31250075, 2);
  -- ===== FRAUD: one purchase cut into pieces
  s := pg_temp.sup('D1 split', '5400000001', 'split purchase', 'D1 three pieces in 3 days, varied', 'fraud', '{invoices_split_under_limit}');
  perform pg_temp.inv(s, 40000000, 2.5); perform pg_temp.inv(s, 41230000, 1.5); perform pg_temp.inv(s, 42460000, 0.5);
  s := pg_temp.sup('D2 split, slower', '5400000002', 'split purchase', 'D2 EVASION: same three pieces spread over 5 days', 'fraud', '{invoices_split_under_limit}');
  perform pg_temp.inv(s, 40000000, 5.5); perform pg_temp.inv(s, 41230000, 2.5); perform pg_temp.inv(s, 42460000, 0.5);
  s := pg_temp.sup('D3 split, many small', '5400000003', 'split purchase', 'D3 EVASION: six pieces of 200k in 2 days (1.2m)', 'fraud', '{invoices_split_under_limit}');
  for k in 1..6 loop perform pg_temp.inv(s, 20000000 + k * 10000, 2.0 - k * 0.3); end loop;
  s := pg_temp.sup('D4 split in two', '5400000004', 'split purchase', 'D4 EVASION: two pieces of 600k in one day (1.2m)', 'fraud', '{invoices_split_under_limit}');
  perform pg_temp.inv(s, 60000000, 1.0); perform pg_temp.inv(s, 60500000, 0.2);
  s := pg_temp.sup('D5 split, uneven', '5400000005', 'split purchase', 'D5 EVASION (harder): two pieces of 450k and 800k in one day (1.25m)', 'fraud', '{invoices_split_under_limit}');
  perform pg_temp.inv(s, 45000000, 1.0); perform pg_temp.inv(s, 80000000, 0.2);
  -- ===== FRAUD: duplicate billed with a small change
  s := pg_temp.sup('E1 near duplicate', '5500000001', 'near duplicate', 'E1 amounts 0.01 percent apart', 'fraud', '{near_duplicate_invoice}');
  perform pg_temp.inv(s, 80000000, 6); perform pg_temp.inv(s, 80008000, 1);
  s := pg_temp.sup('E2 near duplicate, wider', '5500000002', 'near duplicate', 'E2 EVASION: amounts 0.5 percent apart', 'fraud', '{near_duplicate_invoice}');
  perform pg_temp.inv(s, 80000000, 6); perform pg_temp.inv(s, 80400000, 1);
  s := pg_temp.sup('E3 near duplicate, later', '5500000003', 'near duplicate', 'E3 EVASION: 0.01 percent apart, 30 days apart', 'fraud', '{near_duplicate_invoice}');
  perform pg_temp.inv(s, 80000000, 35); perform pg_temp.inv(s, 80008000, 5);

  s := pg_temp.sup('E4 near duplicate, 2 percent', '5500000004', 'near duplicate', 'E4 EVASION (harder): amounts 2 percent apart, 5 days apart', 'fraud', '{near_duplicate_invoice}');
  perform pg_temp.inv(s, 80000000, 6); perform pg_temp.inv(s, 81600000, 1);

  -- ===== LEGITIMATE look-alikes
  s := pg_temp.sup('L1 rent', '6000000001', 'look-alike', 'L1 three equal monthly rent invoices', 'legit', '{}');
  perform pg_temp.inv(s, 45000000, 60); perform pg_temp.inv(s, 45000000, 30); perform pg_temp.inv(s, 45000000, 1);
  s := pg_temp.sup('L2 one near the limit', '6000000002', 'look-alike', 'L2 one invoice at 960k', 'legit', '{}');
  perform pg_temp.inv(s, 96000000, 10);
  s := pg_temp.sup('L3 varied', '6000000003', 'look-alike', 'L3 ordinary varied invoices', 'legit', '{}');
  perform pg_temp.inv(s, 17777700, 70); perform pg_temp.inv(s, 25555400, 35); perform pg_temp.inv(s, 33333100, 4);
  s := pg_temp.sup('L4 sister company', '6000000004', 'look-alike', 'L4 two real sister companies, one paying account', 'legit', '{}');
  h := pg_temp.sup('L4 sister', '6000000004', '', '', 'helper', '{}');
  s := pg_temp.sup('L5 new supplier', '6000000005', 'look-alike', 'L5 genuinely new supplier, account verified 10 days ago', 'legit', '{}', 10);
  perform pg_temp.inv(s, 12000000, 3);
  s := pg_temp.sup('L6 changed bank', '6000000006', 'look-alike', 'L6 supplier really moved bank, 90 days ago', 'legit', '{}');
  update core.supplier_bank_accounts set status = 'superseded' where supplier_id = s;
  insert into core.supplier_bank_accounts (tenant_id, supplier_id, bank_name, account_no, account_name, status, proposed_by, verified_by, verified_at)
    values (tn, s, 'Access', '6000000016', 'new', 'verified', pr, fin, now() - interval '90 days');
  s := pg_temp.sup('L7 three mid invoices', '6000000007', 'look-alike', 'L7 three invoices of 285k to 310k in 3 days (885k total)', 'legit', '{}');
  perform pg_temp.inv(s, 29000000, 2.5); perform pg_temp.inv(s, 31000000, 1.5); perform pg_temp.inv(s, 28500000, 0.5);
  s := pg_temp.sup('L8 big regular supplier', '6000000008', 'look-alike', 'L8 two invoices near 950k, six months apart', 'legit', '{}');
  perform pg_temp.inv(s, 92000000, 180); perform pg_temp.inv(s, 94500000, 3);
  s := pg_temp.sup('L9 subscription', '6000000009', 'look-alike', 'L9 six monthly fixed subscription invoices', 'legit', '{}');
  for k in 0..5 loop perform pg_temp.inv(s, 15000000, k * 30 + 1); end loop;

  -- ===== BACKGROUND: ordinary suppliers, seeded random amounts and dates, none paid in the just-under-limit band on purpose.
  -- Two assumed profiles, because the false-alarm rate depends on how big ordinary invoices are. Neither is measured from a real company.
  --   background mid-size: 60 suppliers, 3 to 25 invoices each in 180 days, NGN 50,000 to 800,000 each (a trading company buying materials)
  --   background small:    60 suppliers, 3 to 25 invoices each in 180 days, NGN 5,000 to 200,000 each (day-to-day purchases)
  for k in 1..60 loop
    s := pg_temp.sup('Background mid ' || k, lpad((7000000000 + k)::text, 10, '0'), 'background mid-size', 'ordinary supplier, mid-size invoices', 'background', '{}');
    for a in select g from generate_series(1, 3 + floor(random() * 23)::int) g loop
      perform pg_temp.inv(s, floor(5000000 + random() * 75000000)::bigint + floor(random() * 10000)::bigint, (floor(random() * 180) + random())::numeric);
    end loop;
    s := pg_temp.sup('Background small ' || k, lpad((7100000000 + k)::text, 10, '0'), 'background small', 'ordinary supplier, small invoices', 'background', '{}');
    for a in select g from generate_series(1, 3 + floor(random() * 23)::int) g loop
      perform pg_temp.inv(s, floor(500000 + random() * 19500000)::bigint + floor(random() * 10000)::bigint, (floor(random() * 180) + random())::numeric);
    end loop;
  end loop;
end $$;

set local session_replication_role = origin;
create temp table flagged as select supplier_id, flag, detail from core.supplier_flags((select (co->>'tenant')::uuid from ctx), (select (co->>'auditor')::uuid from ctx));
create temp table scored as
select c.*, coalesce((select array_agg(distinct f.flag order by f.flag) from flagged f where f.supplier_id = c.supplier_id), '{}') as raised,
       case when c.kind = 'fraud' then coalesce((select array_agg(distinct f.flag) from flagged f where f.supplier_id = c.supplier_id) && c.targets, false)
            else exists (select 1 from flagged f where f.supplier_id = c.supplier_id) end as hit
  from scen c;

\echo
\echo === Scenario by scenario (hit = fraud detected / look-alike or background flagged)
select kind, variant, case when kind = 'fraud' then case when hit then 'DETECTED' else 'MISSED' end else case when hit then 'flagged (false alarm)' else 'quiet' end end as result, array_to_string(raised, ',') as flags_raised
  from scored where kind <> 'background' order by kind desc, pattern, variant;
\echo
\echo === Detection by pattern
select pattern, count(*) as scenarios, count(*) filter (where hit) as detected, round(100.0 * count(*) filter (where hit) / count(*), 0) as pct from scored where kind = 'fraud' group by pattern order by pattern;
\echo
\echo === Background suppliers that were flagged (nothing is wrong with them)
select s.pattern as profile, flag, regexp_replace(regexp_replace(detail, '^[0-9]+ ', 'n '), 'NGN [0-9,]+', 'NGN x', 'g') as shape, count(distinct f.supplier_id) as suppliers from flagged f join scored s on s.supplier_id = f.supplier_id where s.kind = 'background' group by 1, 2, 3 order by 1, 4 desc;
\echo
\echo === Summary
select format('fraud_scenarios=%s detected=%s evasion_scenarios=%s evasion_detected=%s legit_lookalikes=%s legit_flagged=%s background_mid=%s background_mid_flagged=%s background_small=%s background_small_flagged=%s',
  count(*) filter (where kind = 'fraud'), count(*) filter (where kind = 'fraud' and hit),
  count(*) filter (where kind = 'fraud' and variant like '%EVASION%'), count(*) filter (where kind = 'fraud' and variant like '%EVASION%' and hit),
  count(*) filter (where kind = 'legit'), count(*) filter (where kind = 'legit' and hit),
  count(*) filter (where pattern = 'background mid-size'), count(*) filter (where pattern = 'background mid-size' and hit),
  count(*) filter (where pattern = 'background small'), count(*) filter (where pattern = 'background small' and hit)) as summary from scored;
rollback;

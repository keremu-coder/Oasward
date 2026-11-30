-- Test 35: the demo company seed runs end to end on a fresh demo-style company, through the real functions, and shows what it should.
begin;
\ir ../demo/yard_seed.sql
do $$
declare o jsonb := core.legacy_org('seedtest', 'Seed Test Yard', 'The owner', 'c'); tn uuid := (o->>'tenant_id')::uuid; own uuid := (o->>'owner_identity_id')::uuid; r jsonb; v jsonb; f jsonb; rules text[];
begin
  perform core.use_tenant(tn);
  r := pg_temp.seed_yard(tn);
  perform t.ok(core.is_demo(tn), 'the seeded company is marked as a demo by the database');
  perform t.eq((select count(*)::int from core.projects where tenant_id = tn and state = 'ACTIVE'), 2, 'two projects are live');
  perform t.eq((select count(*)::int from core.projects where tenant_id = tn and state = 'PROPOSED'), 1, 'one project waits for the owner');
  perform t.eq((select count(*)::int from core.suppliers where tenant_id = tn and status = 'verified'), 4, 'four verified suppliers');
  perform t.eq((select count(*)::int from core.casual_workers where tenant_id = tn and state = 'VERIFIED'), 6, 'six casual workers are confirmed');
  perform t.eq((select count(*)::int from core.crew_sheets where tenant_id = tn and state = 'APPROVED'), 3, 'three crew sheets approved');
  perform t.eq((select count(*)::int from core.hire_claims where tenant_id = tn and state = 'APPROVED'), 1, 'one hire claim certified');
  -- the story shows up in the owner's morning view
  v := core.morning_view(tn, own);
  perform t.ok(v->'waiting' @> '[{"kind": "crew_sheets_to_approve", "count": 1}]'::jsonb, 'today''s crew sheet waits');
  perform t.ok(v->'waiting' @> '[{"kind": "projects_to_approve", "count": 1}]'::jsonb, 'the barge project waits');
  perform t.ok(v->'waiting' @> '[{"kind": "hires_to_approve", "count": 1}]'::jsonb, 'the truck hire waits');
  perform t.ok(v->'waiting' @> '[{"kind": "hire_days_to_confirm", "count": 1}]'::jsonb, 'a crane day waits for confirmation');
  perform t.ok(v->'waiting' @> '[{"kind": "payments_on_hold", "count": 1}]'::jsonb, 'the large payment is on hold');
  perform t.ok((v->'projects'->0->>'used_pct')::int > 0, 'the flowline project shows spend');
  -- the traps the story promises are really found
  select array_agg(rule) into rules from core.insider_flags(tn, own);
  perform t.ok('worker_paid_to_supplier_account' = any(rules), 'the store hand sharing a supplier account is found');
  perform t.ok(exists (select 1 from core.insider_flags(tn, own) where rule = 'asset_without_invoice' and detail like '%WM-014%'), 'the welding machine without an invoice is found');
  -- it will not run twice
  perform t.expect_error(format('select pg_temp.seed_yard(%L)', tn), 'already_seeded');
end $$;
rollback;

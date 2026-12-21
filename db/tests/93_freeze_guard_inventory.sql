-- Test 93: the list of money paths under the payment freeze is pinned. If someone adds a money-bearing table with a state, or removes a guard, this
-- fails and a person must decide which side of the freeze it belongs on.
do $$
declare guarded text; unguarded text; users text;
begin
  select string_agg(c.relname || '.' || t.tgname, ', ' order by c.relname) into guarded
    from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid
   where not t.tgisinternal and c.relnamespace = 'core'::regnamespace
     and p.proname in ('payment_freeze_guard','hold_freeze_guard','dispatch_freeze_guard','payroll_freeze_guard','crew_freeze_guard','hire_claim_freeze_guard');
  perform t.eq(guarded, 'bank_dispatches.dispatch_freeze_guard, crew_sheets.crew_freeze_guard, critical_holds.hold_freeze_guard, hire_claims.hire_claim_freeze_guard, payments.payment_freeze_guard, payroll_runs.payroll_freeze_guard', 'the six money-out guards are exactly these triggers');

  -- Only the guard functions (and the freeze itself) may call the freeze check.
  select string_agg(p.proname, ', ' order by p.proname) into users from pg_proc p
   where p.pronamespace = 'core'::regnamespace and pg_get_functiondef(p.oid) like '%assert_not_frozen(%' and p.proname <> 'assert_not_frozen';
  perform t.eq(users, 'crew_freeze_guard, dispatch_freeze_guard, hire_claim_freeze_guard, hold_freeze_guard, payment_freeze_guard, payroll_freeze_guard', 'only the guard functions call assert_not_frozen');

  -- Tables that carry an amount and a state but have no guard. Each is allowed while frozen BY DESIGN because no money leaves through it
  -- (requests, orders, invoices and sheet lines are paperwork; the step that releases money is a guarded table above).
  select string_agg(c.relname, ', ' order by c.relname) into unguarded
    from pg_class c
   where c.relnamespace = 'core'::regnamespace and c.relkind = 'r'
     and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname in ('amount_minor','net_minor','gross_minor','total_minor') and not a.attisdropped)
     and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'state' and not a.attisdropped)
     and not exists (select 1 from pg_trigger t join pg_proc p on p.oid = t.tgfoid where t.tgrelid = c.oid and not t.tgisinternal and p.proname like '%freeze_guard');
  perform t.eq(unguarded, 'crew_lines, invoices, purchase_orders, requisitions', 'money-bearing tables without a guard are exactly the reviewed paperwork tables; a new one must be reviewed');
end $$;

begin;
-- Only an active owner authority can decide, finish or cancel the release of a critical hold. Every other role is refused
-- on every path, and a refused attempt changes nothing.
do $$
declare
  a jsonb := t.company('Kilo'); tn uuid; own uuid; h uuid; h2 uuid; ent uuid; r jsonb; s uuid; audits int; decisions int;
  roles text[] := array['finance','admin','director','auditor','system','procurement','storekeeper','employee'];
  who text;
begin
  tn := (a->>'tenant')::uuid; own := (a->>'owner')::uuid;
  perform core.use_tenant(tn);
  h := t.hold(a, 120000000, '{}', 'KL-1');
  audits := (select count(*) from core.audit_events where tenant_id = tn and action like 'hold.%');
  decisions := (select count(*) from core.hold_decisions);

  foreach who in array roles loop
    ent := (a->>who)::uuid;
    perform t.ok(ent is not null, who || ' exists in the fixture');
    s := t.stepup(a, ent);
    perform t.expect_error(format('select core.release_hold(%L,%L,%L,''release'',''Releasing this because I say so'',%L,%L,false,null)', tn, h, ent, s, 'rel-' || who || '-0001'), 'owner_authority_required');
    perform t.expect_error(format('select core.release_hold(%L,%L,%L,''reject'',''Rejecting this because I say so'',%L,%L,false,null)', tn, h, ent, t.stepup(a, ent), 'rej-' || who || '-0001'), 'owner_authority_required');
    perform t.expect_error(format('select core.release_hold(%L,%L,%L,''release'',''Releasing this because I say so'',%L,%L,true,null)', tn, h, ent, t.stepup(a, ent), 'ovr-' || who || '-0001'), 'owner_authority_required');
  end loop;
  perform t.eq((select state from core.critical_holds where id = h), 'ACTIVE', 'hold unchanged after every refused attempt');
  perform t.eq((select count(*) from core.hold_decisions)::int, decisions, 'no decision recorded by a refused attempt');
  -- KNOWN GAP (reported, not fixed here): a refused attempt rolls back with its transaction, so it leaves no audit row.
  perform t.eq((select count(*) from core.audit_events where tenant_id = tn and action like 'hold.%')::int, audits, 'KNOWN GAP: refused attempts leave no hold audit row (they roll back with the transaction)');

  -- A release that is waiting out its cooling-off: nobody but an owner can finish or cancel it.
  h2 := t.hold(a, 900000000, '{}', 'KL-2');
  -- (A real very large payment would reach this state through release_hold; the fixture sets it the way that function does.)
  perform set_config('core.owner_decision', 'on', true);
  update core.critical_holds set state = 'RELEASE_PENDING', release_after = now() - interval '1 hour', release_requested_by = own where id = h2;
  perform set_config('core.owner_decision', 'off', true);
  foreach who in array roles loop
    ent := (a->>who)::uuid;
    perform t.expect_error(format('select core.finish_release(%L,%L,%L,''completing the release'',%L,%L,null)', tn, h2, ent, t.stepup(a, ent), 'fin-' || who || '-0001'), 'owner_authority_required');
    perform t.expect_error(format('select core.cancel_release(%L,%L,%L,''cancelling this release now'',null)', tn, h2, ent), 'owner_authority_required');
  end loop;
  perform t.eq((select state from core.critical_holds where id = h2), 'RELEASE_PENDING', 'pending release unchanged');

  -- No side door: a direct write to the hold, even by a privileged writer, is refused, and so is removing it.
  perform t.expect_error(format('update core.critical_holds set state = ''RELEASED_BY_OWNER'' where id = %L', h), 'owner_authority_required');
  perform t.expect_error(format('update core.critical_holds set state = ''REJECTED_BY_OWNER'' where id = %L', h2), 'owner_authority_required');
  perform t.expect_error(format('delete from core.critical_holds where id = %L', h), 'append_only');
  perform t.eq((select state from core.critical_holds where id = h), 'ACTIVE', 'still active');

  -- Creating a hold (hold.create) does not give the right to release it.
  perform t.expect_error(format('select core.release_hold(%L,%L,%L,''release'',''I created it so I release it'',%L,''creator-0001'',false,null)', tn, h, (a->>'finance')::uuid, t.stepup(a, (a->>'finance')::uuid)), 'owner_authority_required');
end $$;
rollback;

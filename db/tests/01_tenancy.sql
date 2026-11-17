begin;
do $$
declare a jsonb := t.company('Alpha'); b jsonb := t.company('Beta'); ha uuid; hb uuid; n int;
begin
  ha := t.hold(a); hb := t.hold(b);
  perform t.stepup(a, (a->>'owner')::uuid);
  perform t.ok(core.verify_audit_chain((a->>'tenant')::uuid) is null, 'alpha chain is valid');

  -- Reading: the app role sees only the tenant it named.
  set local role oasward_app;
  perform core.use_tenant((a->>'tenant')::uuid);
  select count(*) into n from core.critical_holds; perform t.eq(n, 1, 'alpha sees its own one hold');
  select count(*) into n from core.critical_holds where id = hb; perform t.eq(n, 0, 'alpha cannot read beta''s hold by id');
  select count(*) into n from core.audit_events where tenant_id = (b->>'tenant')::uuid; perform t.eq(n, 0, 'alpha cannot read beta''s audit');
  select count(*) into n from core.memberships where tenant_id = (b->>'tenant')::uuid; perform t.eq(n, 0, 'alpha cannot read beta''s members');
  select count(*) into n from core.organizations; perform t.eq(n, 1, 'alpha sees only its own organisation');

  -- No tenant named: nothing is visible at all.
  perform set_config('app.tenant_id', '', true);
  select count(*) into n from core.critical_holds; perform t.eq(n, 0, 'no tenant context sees nothing');
  select count(*) into n from core.audit_events; perform t.eq(n, 0, 'no tenant context sees no audit');
  perform core.use_tenant((a->>'tenant')::uuid);

  -- Writing directly is not allowed for the app role, even to its own tenant.
  perform t.expect_error('insert into core.critical_holds (tenant_id, subject_type, subject_ref, amount_minor, currency, reason, raised_by) values (''' || (a->>'tenant') || ''', ''x'', ''y'', 5, ''NGN'', ''direct insert'', ''' || (a->>'finance') || ''')', 'permission denied');
  perform t.expect_error('update core.critical_holds set state = ''RELEASED_BY_OWNER''', 'permission denied');
  perform t.expect_error('delete from core.audit_events', 'permission denied');
  perform t.expect_error('update core.owner_authorities set revoked_at = null', 'permission denied');
  perform t.expect_error('insert into core.owner_authorities (tenant_id, identity_id, kind, legal_basis, granted_by) values (''' || (a->>'tenant') || ''', ''' || (a->>'admin') || ''', ''owner'', ''I say so'', ''' || (a->>'admin') || ''')', 'permission denied');
  perform t.expect_error('select * from core.step_up_events', 'permission denied');
  perform t.expect_error('select core.record_step_up(''' || (a->>'tenant') || ''', ''' || (a->>'admin') || ''', ''passkey'')', 'permission denied');
  perform t.expect_error('select core.log(''' || (a->>'tenant') || ''', null, ''x'', ''x'', ''x'', ''{}'', null)', 'permission denied');

  -- Functions: a tenant that was not resolved for this request is refused.
  perform t.expect_error('select core.create_hold(''' || (b->>'tenant') || ''', ''' || (b->>'finance') || ''', null, ''invoice'', ''X'', 100, ''NGN'', ''critical'', ''cross tenant try'', ''{}'', null)', 'tenant_context_mismatch');
  perform t.expect_error('select core.add_member(''' || (b->>'tenant') || ''', ''' || (b->>'owner') || ''', ''Mole'', ''finance'', null)', 'tenant_context_mismatch');
  -- A real member of A naming B's hold inside A's own context finds nothing.
  perform t.expect_error('select core.release_hold(''' || (a->>'tenant') || ''', ''' || hb || ''', ''' || (a->>'owner') || ''', ''release'', ''cross tenant release try'', gen_random_uuid(), ''cross-key-0001'', false, null)', 'hold_not_found');
  -- B's owner is not an owner of A, even with a valid-looking request in A's context.
  perform t.expect_error('select core.grant_owner_authority(''' || (a->>'tenant') || ''', ''' || (b->>'owner') || ''', ''' || (a->>'finance') || ''', ''owner'', ''forged papers'', null, null)', 'owner_authority_required');
  reset role;

  -- Authority is not a role: admin and an owner-role-by-name cannot hand it out.
  perform core.use_tenant((a->>'tenant')::uuid);
  perform t.expect_error('select core.grant_owner_authority(''' || (a->>'tenant') || ''', ''' || (a->>'admin') || ''', ''' || (a->>'admin') || ''', ''owner'', ''my own papers'', null, null)', 'owner_authority_required');
  perform t.expect_error('select core.grant_owner_authority(''' || (a->>'tenant') || ''', ''' || (a->>'admin') || ''', ''' || (a->>'finance') || ''', ''owner'', ''my own papers'', null, null)', 'owner_authority_required');
  perform t.expect_error('select core.grant_owner_authority(''' || (a->>'tenant') || ''', ''' || (a->>'owner') || ''', ''' || (a->>'owner') || ''', ''owner'', ''to myself'', null, null)', 'self_grant_refused');
  perform t.expect_error('select core.add_member(''' || (a->>'tenant') || ''', ''' || (a->>'admin') || ''', ''Sneaky'', ''owner'', null)', 'owner_role_is_not_granted_here');
  perform t.expect_error('select core.add_member(''' || (a->>'tenant') || ''', ''' || (a->>'finance') || ''', ''Another'', ''employee'', null)', 'permission_denied');
  perform t.expect_error('select core.create_hold(''' || (a->>'tenant') || ''', ''' || (a->>'storekeeper') || ''', null, ''invoice'', ''X'', 100, ''NGN'', ''critical'', ''no permission'', ''{}'', null)', 'permission_denied');

  -- Money is whole positive minor units with a real currency code.
  perform t.expect_error('select core.create_hold(''' || (a->>'tenant') || ''', ''' || (a->>'finance') || ''', null, ''invoice'', ''X'', 0, ''NGN'', ''critical'', ''zero amount'', ''{}'', null)', 'check constraint');
  perform t.expect_error('select core.create_hold(''' || (a->>'tenant') || ''', ''' || (a->>'finance') || ''', null, ''invoice'', ''X'', -5, ''NGN'', ''critical'', ''negative amount'', ''{}'', null)', 'check constraint');
  perform t.expect_error('select core.create_hold(''' || (a->>'tenant') || ''', ''' || (a->>'finance') || ''', null, ''invoice'', ''X'', 100, ''ng1'', ''critical'', ''bad currency'', ''{}'', null)', 'check constraint');
  -- A hold's amount is not a float anywhere.
  perform t.ok((select data_type from information_schema.columns where table_schema = 'core' and table_name = 'critical_holds' and column_name = 'amount_minor') = 'bigint', 'hold amount is bigint');
  perform t.ok(not exists (select 1 from information_schema.columns where table_schema = 'core' and data_type in ('real', 'double precision')), 'no floating point column in core');
end $$;
rollback;

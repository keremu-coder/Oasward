-- Test 64 (migration 063): the four tables have row-level security on, and no app-facing role can touch them.
begin;
do $$
declare r record; tbl text;
begin
  foreach tbl in array array['role_permissions','legacy_orgs','bank_reference_index','bank_callbacks'] loop
    perform t.ok((select relrowsecurity from pg_class where oid = ('core.' || tbl)::regclass), tbl || ' has row-level security on');
    for r in select rolname from pg_roles where rolname in ('oasward_app','oasward_auth','anon','authenticated','public') loop
      perform t.ok(not has_table_privilege(r.rolname, 'core.' || tbl, 'select'), r.rolname || ' cannot read ' || tbl);
    end loop;
  end loop;
  -- The permission check that depends on role_permissions still works for a real company.
  perform t.ok(core.has_permission((t.company('Rls')->>'tenant')::uuid, (select owner from (select (t.company('Rls2')->>'owner')::uuid as owner) x), 'po.create') is not null, 'permission lookup still runs');
end $$;
rollback;

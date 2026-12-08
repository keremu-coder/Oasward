-- Test 65: a sweep over every tenant table. As the app login, with company A named, no table shows any row of company B,
-- no table shows anything when no company is named, and the app login cannot write tenant tables directly.
begin;
do $$
declare a jsonb := t.company('SweepA'); b jsonb := t.company('SweepB'); ta uuid := (a->>'tenant')::uuid; tb uuid := (b->>'tenant')::uuid;
  r record; n bigint; checked int := 0; seen_b int := 0; seen_none int := 0; writable text := ''; unprotected text := '';
begin
  -- Tenant tables without row-level security would show everything to any role that can read them.
  for r in select c.relname, c.relrowsecurity from pg_class c join pg_namespace s on s.oid = c.relnamespace
            join pg_attribute at on at.attrelid = c.oid and at.attname = 'tenant_id' and not at.attisdropped
            where s.nspname = 'core' and c.relkind = 'r' loop
    if not r.relrowsecurity and (has_table_privilege('oasward_app', 'core.' || quote_ident(r.relname), 'select') or has_table_privilege('oasward_auth', 'core.' || quote_ident(r.relname), 'select')) then
      unprotected := unprotected || r.relname || ' ';
    end if;
    if has_table_privilege('oasward_app', 'core.' || quote_ident(r.relname), 'insert,update,delete') then writable := writable || r.relname || ' '; end if;
  end loop;
  perform t.eq(unprotected, '', 'no readable tenant table lacks row-level security');
  perform t.eq(writable, '', 'the app login cannot write any tenant table directly');

  set local role oasward_app;
  perform core.use_tenant(ta);
  for r in select c.relname from pg_class c join pg_namespace s on s.oid = c.relnamespace
            join pg_attribute at on at.attrelid = c.oid and at.attname = 'tenant_id' and not at.attisdropped
            where s.nspname = 'core' and c.relkind = 'r' and has_table_privilege('oasward_app', c.oid, 'select') order by 1 loop
    checked := checked + 1;
    execute format('select count(*) from core.%I where tenant_id = %L', r.relname, tb) into n;
    if n > 0 then seen_b := seen_b + 1; raise warning 'company A can read company B rows in %', r.relname; end if;
  end loop;
  perform set_config('app.tenant_id', '', true);
  for r in select c.relname from pg_class c join pg_namespace s on s.oid = c.relnamespace
            join pg_attribute at on at.attrelid = c.oid and at.attname = 'tenant_id' and not at.attisdropped
            where s.nspname = 'core' and c.relkind = 'r' and has_table_privilege('oasward_app', c.oid, 'select') order by 1 loop
    execute format('select count(*) from core.%I', r.relname) into n;
    if n > 0 then seen_none := seen_none + 1; raise warning 'rows visible with no company named in %', r.relname; end if;
  end loop;
  reset role;
  perform t.ok(checked > 40, 'the sweep covered many tables (' || checked || ')');
  perform t.eq(seen_b, 0, 'company A reads no row of company B in any table');
  perform t.eq(seen_none, 0, 'no table shows rows when no company is named');
end $$;
rollback;

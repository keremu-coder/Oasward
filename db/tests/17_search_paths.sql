-- Every function in `core` has a pinned search path (so a look-alike object on the path cannot be used against it).
do $$
declare n int; names text;
begin
  select count(*), string_agg(p.proname, ', ') into n, names
    from pg_proc p join pg_namespace s on s.oid = p.pronamespace
   where s.nspname = 'core' and p.prokind = 'f' and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%');
  if n > 0 then raise exception 'unpinned search path in core: %', names; end if;
end $$;

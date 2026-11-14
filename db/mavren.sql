-- Mavren's sealed records. The body is ciphertext made by the app; the database never sees plain text.
-- Only the server key (service_role) can touch these tables or call these functions.

create table if not exists public.mavren_records (
  name text primary key,
  body text not null,
  version bigint not null default 1,
  updated_at timestamptz not null default now()
);
alter table public.mavren_records enable row level security;
revoke all on table public.mavren_records from public, anon, authenticated;
grant select, insert, update, delete on table public.mavren_records to service_role;

create table if not exists public.mavren_lease (
  id int primary key check (id = 1),
  token text not null,
  until timestamptz not null
);
alter table public.mavren_lease enable row level security;
revoke all on table public.mavren_lease from public, anon, authenticated;
grant select, insert, update, delete on table public.mavren_lease to service_role;

-- One lease for the whole database: changes run one at a time across every server.
create or replace function public.mavren_acquire(p_token text, p_seconds int)
returns boolean
language plpgsql
set search_path = public, pg_temp
as $$
declare got int;
begin
  insert into mavren_lease (id, token, until)
  values (1, p_token, now() + make_interval(secs => p_seconds))
  on conflict (id) do update set token = excluded.token, until = excluded.until
  where mavren_lease.until <= now();
  get diagnostics got = row_count;
  return got = 1;
end;
$$;

create or replace function public.mavren_release(p_token text)
returns void
language sql
set search_path = public, pg_temp
as $$
  update mavren_lease set until = now() where token = p_token;
$$;

-- Replaces a record only if it is still the version the caller read. A new record is created only if none exists.
create or replace function public.mavren_put(p_name text, p_body text, p_expected bigint)
returns bigint
language plpgsql
set search_path = public, pg_temp
as $$
declare v bigint;
begin
  if p_expected is null then
    insert into mavren_records (name, body, version) values (p_name, p_body, 1)
    on conflict (name) do nothing
    returning version into v;
  else
    update mavren_records set body = p_body, version = version + 1, updated_at = now()
    where name = p_name and version = p_expected
    returning version into v;
  end if;
  if v is null then
    raise exception 'mavren_conflict';
  end if;
  return v;
end;
$$;

revoke execute on function public.mavren_acquire(text, int) from public, anon, authenticated;
revoke execute on function public.mavren_release(text) from public, anon, authenticated;
revoke execute on function public.mavren_put(text, text, bigint) from public, anon, authenticated;
grant execute on function public.mavren_acquire(text, int) to service_role;
grant execute on function public.mavren_release(text) to service_role;
grant execute on function public.mavren_put(text, text, bigint) to service_role;

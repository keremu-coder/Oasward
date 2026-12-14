-- Shared request counter for the sign-in routes. NOT APPLIED TO PRODUCTION: it needs the owner's explicit approval.
-- The application works without it (it falls back to a per-server count) and starts using it as soon as it exists.
-- Safe to run twice. Adds one table and one function. Changes nothing that exists.
create table if not exists public.mavren_rate (
  key text primary key,
  window_start timestamptz not null default now(),
  n integer not null default 0
);
alter table public.mavren_rate enable row level security;
revoke all on table public.mavren_rate from public, anon, authenticated;
grant select, insert, update, delete on table public.mavren_rate to service_role;

-- Counts one request for p_key in a fixed window and returns how many have been counted in this window, this one included.
-- One atomic statement, so servers sharing the database cannot lose a count. The key is a hash chosen by the caller, never a person or an address.
create or replace function public.mavren_rate_hit(p_key text, p_window_seconds int)
returns integer
language plpgsql
set search_path = public, pg_temp
as $$
declare counted integer;
begin
  if p_key is null or length(p_key) < 8 or length(p_key) > 128 or p_window_seconds < 1 or p_window_seconds > 3600 then
    raise exception 'mavren_rate_bad_input';
  end if;
  insert into mavren_rate as r (key, window_start, n)
  values (p_key, now(), 1)
  on conflict (key) do update set
    n = case when r.window_start <= now() - make_interval(secs => p_window_seconds) then 1 else r.n + 1 end,
    window_start = case when r.window_start <= now() - make_interval(secs => p_window_seconds) then now() else r.window_start end
  returning n into counted;
  -- Old rows are swept now and then so the table stays small.
  if random() < 0.01 then delete from mavren_rate where window_start < now() - interval '1 day'; end if;
  return counted;
end;
$$;

revoke execute on function public.mavren_rate_hit(text, int) from public, anon, authenticated;
grant execute on function public.mavren_rate_hit(text, int) to service_role;

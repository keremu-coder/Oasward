-- Run once in the Supabase SQL editor. Safe to run again.
-- Mavren keeps its sealed records here. The server key is the only thing that may touch these tables.

create table if not exists public.mavren_records (
  name        text primary key,
  body        text not null,
  updated_at  timestamptz not null default now()
);

create table if not exists public.mavren_locks (
  name   text primary key,
  owner  text not null,
  until  timestamptz not null
);

-- Row level security on, with no policy: the public (anon) key and signed-in app users see nothing.
-- The service role key bypasses row level security, and it only ever lives in the Vercel settings.
alter table public.mavren_records enable row level security;
alter table public.mavren_locks   enable row level security;
revoke all on public.mavren_records from anon, authenticated;
revoke all on public.mavren_locks   from anon, authenticated;

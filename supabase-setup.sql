-- NORTH YARD PICKLEBALL: Supabase setup
-- Run this entire script once in Supabase > SQL Editor.

create table if not exists public.ny_user_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  role text not null check (role in ('Super Admin','Tournament Staff','Player')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.ny_workspace (
  id integer primary key check (id = 1),
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);

alter table public.ny_user_profiles enable row level security;
alter table public.ny_workspace enable row level security;

create or replace function public.ny_current_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role from public.ny_user_profiles
  where user_id = auth.uid() and active = true
  limit 1;
$$;

drop policy if exists "Users can read own North Yard profile" on public.ny_user_profiles;
create policy "Users can read own North Yard profile"
on public.ny_user_profiles for select to authenticated
using (user_id = auth.uid());

drop policy if exists "Active North Yard users can read workspace" on public.ny_workspace;
create policy "Active North Yard users can read workspace"
on public.ny_workspace for select to authenticated
using (public.ny_current_role() is not null);

drop policy if exists "Staff can create workspace" on public.ny_workspace;
create policy "Staff can create workspace"
on public.ny_workspace for insert to authenticated
with check (public.ny_current_role() in ('Super Admin','Tournament Staff'));

drop policy if exists "Staff can update workspace" on public.ny_workspace;
create policy "Staff can update workspace"
on public.ny_workspace for update to authenticated
using (public.ny_current_role() in ('Super Admin','Tournament Staff'))
with check (public.ny_current_role() in ('Super Admin','Tournament Staff'));

-- Enable Postgres Changes for the shared workspace row.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'ny_workspace'
  ) then
    alter publication supabase_realtime add table public.ny_workspace;
  end if;
end $$;

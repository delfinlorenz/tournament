-- NORTH YARD PICKLEBALL: Supabase setup / migration
-- Run the entire script in Supabase SQL Editor. Safe to re-run.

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

-- A user can only read their own role profile. Profile creation/role changes
-- should be performed by an administrator in the Supabase SQL editor.
drop policy if exists "Users can read own North Yard profile" on public.ny_user_profiles;
create policy "Users can read own North Yard profile"
on public.ny_user_profiles for select to authenticated
using (user_id = (select auth.uid()));

create or replace function public.ny_current_role()
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select p.role
  from public.ny_user_profiles p
  where p.user_id = (select auth.uid())
    and p.active = true
  limit 1;
$$;

revoke all on function public.ny_current_role() from public, anon;
grant execute on function public.ny_current_role() to authenticated;

drop policy if exists "Active North Yard users can read workspace" on public.ny_workspace;
create policy "Active North Yard users can read workspace"
on public.ny_workspace for select to authenticated
using (public.ny_current_role() is not null);

-- Keep table policies as a second layer of protection for direct table access.
drop policy if exists "Staff can create workspace" on public.ny_workspace;
create policy "Staff can create workspace"
on public.ny_workspace for insert to authenticated
with check (public.ny_current_role() in ('Super Admin','Tournament Staff'));

drop policy if exists "Staff can update workspace" on public.ny_workspace;
create policy "Staff can update workspace"
on public.ny_workspace for update to authenticated
using (public.ny_current_role() in ('Super Admin','Tournament Staff'))
with check (public.ny_current_role() in ('Super Admin','Tournament Staff'));

grant select on public.ny_user_profiles to authenticated;
grant select, insert, update on public.ny_workspace to authenticated;

-- Optimistic concurrency: reject stale full-workspace writes instead of silently
-- allowing one device to overwrite newer data from another device.
create or replace function public.ny_save_workspace(
  p_payload jsonb,
  p_expected_updated_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_role text;
  v_row public.ny_workspace%rowtype;
begin
  v_role := public.ny_current_role();
  if v_role is null or v_role not in ('Super Admin','Tournament Staff') then
    raise exception 'Permission denied: staff access required.' using errcode = '42501';
  end if;

  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'Invalid workspace payload.' using errcode = '22023';
  end if;

  if p_expected_updated_at is null then
    insert into public.ny_workspace (id, payload, updated_at, updated_by)
    values (1, p_payload, clock_timestamp(), auth.uid())
    on conflict (id) do nothing
    returning * into v_row;
  else
    update public.ny_workspace
       set payload = p_payload,
           updated_at = clock_timestamp(),
           updated_by = auth.uid()
     where id = 1
       and updated_at = p_expected_updated_at
    returning * into v_row;
  end if;

  if v_row.id is null then
    raise exception 'CONFLICT: workspace changed on another device. Reload before saving.'
      using errcode = '40001';
  end if;

  return jsonb_build_object(
    'id', v_row.id,
    'updated_at', v_row.updated_at,
    'updated_by', v_row.updated_by
  );
end;
$$;

revoke all on function public.ny_save_workspace(jsonb, timestamptz) from public, anon;
grant execute on function public.ny_save_workspace(jsonb, timestamptz) to authenticated;

-- Enable Supabase Realtime for cross-device workspace updates.
alter table public.ny_workspace replica identity full;
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'ny_workspace'
  ) then
    alter publication supabase_realtime add table public.ny_workspace;
  end if;
end $$;

-- Helpful verification:
-- select * from public.ny_user_profiles;
-- select id, updated_at, updated_by from public.ny_workspace;

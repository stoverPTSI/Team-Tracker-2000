-- Team Tracker 2000: schema, row-level security and admin functions.
-- Access model:
--   user       -> own profile and trips (read/write own trips)
--   supervisor -> own data + read-only view of directly assigned users
--   admin      -> everything, and the only role that can change profiles
-- The first account ever created becomes admin; every later account starts as "user".

create type public.app_role as enum ('user', 'supervisor', 'admin');

create table public.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  email         text not null unique,
  full_name     text not null default '',
  role          public.app_role not null default 'user',
  supervisor_id uuid references public.profiles (id) on delete set null,
  created_at    timestamptz not null default now(),
  constraint profiles_no_self_supervisor check (supervisor_id is null or supervisor_id <> id)
);
create index profiles_supervisor_idx on public.profiles (supervisor_id);

create table public.trips (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  event_name  text check (char_length(event_name) <= 200),
  address     text check (char_length(address) <= 300),
  city        text not null check (char_length(btrim(city)) between 1 and 120),
  state       text not null check (state ~ '^[A-Z]{2}$'),
  postal_code text check (postal_code ~ '^[0-9]{5}(-[0-9]{4})?$'),
  latitude    double precision not null check (latitude between -90 and 90),
  longitude   double precision not null check (longitude between -180 and 180),
  start_date  date not null,
  end_date    date not null,
  notes       text check (char_length(notes) <= 2000),
  created_by  uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint trips_end_after_start check (end_date >= start_date)
);
create index trips_user_idx on public.trips (user_id);
create index trips_dates_idx on public.trips (start_date, end_date);

-- ---------- Helper functions (security definer so policies don't recurse) ----------

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select role = 'admin' from public.profiles where id = auth.uid()), false);
$$;

create or replace function public.supervises(target uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = target and supervisor_id = auth.uid());
$$;

-- ---------- Profile creation and sync from auth.users ----------

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- Serialize so two simultaneous first sign-ups can't both become admin.
  perform pg_advisory_xact_lock(hashtext('team_tracker_first_admin'));
  insert into public.profiles (id, email, full_name, role)
  values (
    new.id,
    lower(new.email),
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    case when exists (select 1 from public.profiles where role = 'admin')
         then 'user'::public.app_role else 'admin'::public.app_role end
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.handle_user_email_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles set email = lower(new.email) where id = new.id;
  return new;
end;
$$;

create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row when (old.email is distinct from new.email)
  execute function public.handle_user_email_change();

create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger trips_touch_updated_at
  before update on public.trips
  for each row execute function public.touch_updated_at();

-- ---------- Row-level security ----------

alter table public.profiles enable row level security;
alter table public.trips enable row level security;

create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or supervisor_id = (select auth.uid()) or (select public.is_admin()));
-- No insert/update/delete policies: profiles change only through the trigger above
-- and the security-definer functions below.
revoke insert, update, delete on public.profiles from anon, authenticated;

create policy trips_select on public.trips for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()) or public.supervises(user_id));

create policy trips_insert on public.trips for insert to authenticated
  with check (user_id = (select auth.uid()) or (select public.is_admin()));

create policy trips_update on public.trips for update to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()))
  with check (user_id = (select auth.uid()) or (select public.is_admin()));

create policy trips_delete on public.trips for delete to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

revoke all on public.trips from anon;

-- ---------- Admin-only profile changes ----------

create or replace function public.admin_update_profile(
  p_id uuid,
  p_full_name text,
  p_role public.app_role,
  p_supervisor_id uuid
) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can change users.' using errcode = '42501';
  end if;
  if p_id = auth.uid() and p_role <> 'admin' then
    raise exception 'You can''t remove your own admin role.';
  end if;
  if p_supervisor_id = p_id then
    raise exception 'A person can''t be their own supervisor.';
  end if;
  if p_supervisor_id is not null and not exists (
    select 1 from public.profiles where id = p_supervisor_id and role in ('supervisor', 'admin')
  ) then
    raise exception 'The chosen supervisor must have the Supervisor or Admin role.';
  end if;

  update public.profiles
     set full_name = btrim(coalesce(p_full_name, '')),
         role = p_role,
         supervisor_id = p_supervisor_id
   where id = p_id;
  if not found then
    raise exception 'User not found.';
  end if;

  -- A demoted supervisor no longer supervises anyone.
  if p_role = 'user' then
    update public.profiles set supervisor_id = null where supervisor_id = p_id;
  end if;
end;
$$;

revoke execute on function public.admin_update_profile(uuid, text, public.app_role, uuid) from public, anon;
grant execute on function public.admin_update_profile(uuid, text, public.app_role, uuid) to authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.handle_user_email_change() from public, anon, authenticated;

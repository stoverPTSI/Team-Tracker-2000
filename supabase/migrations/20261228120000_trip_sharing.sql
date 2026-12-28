-- Sharing a trip with teammates. Off unless the trip's owner (or an admin) turns it on.
-- Supervisors and admins keep seeing trips exactly as before, shared or not.
-- Teammates never read public.trips for a shared trip. They get a trimmed copy from
-- shared_trips(): no street address, no notes, and a pin that is only roughly placed.

alter table public.trips add column share_all boolean not null default false;

create table public.trip_shares (
  trip_id uuid not null references public.trips (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  primary key (trip_id, user_id)
);
create index trip_shares_user_idx on public.trip_shares (user_id);

alter table public.trip_shares enable row level security;
revoke all on public.trip_shares from anon, authenticated;

-- Only the people who can edit a trip can see who it is shared with.
create policy trip_shares_select on public.trip_shares for select to authenticated
  using ((select public.is_admin()) or exists (
    select 1 from public.trips t where t.id = trip_id and t.user_id = (select auth.uid())));
grant select on public.trip_shares to authenticated;
grant select, insert, update, delete on public.trip_shares to service_role;

-- Replaces the whole list of people a trip is shared with.
create function public.set_trip_sharing(p_trip_id uuid, p_everyone boolean, p_people uuid[])
returns void language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid;
begin
  select user_id into owner_id from public.trips
   where id = p_trip_id and (user_id = auth.uid() or public.is_admin()) for update;
  if owner_id is null then
    raise exception 'You can only share your own trips.' using errcode = '42501';
  end if;
  update public.trips set share_all = coalesce(p_everyone, false) where id = p_trip_id;
  delete from public.trip_shares where trip_id = p_trip_id;
  if not coalesce(p_everyone, false) then
    insert into public.trip_shares (trip_id, user_id)
    select p_trip_id, p.id from public.profiles p where p.id = any (p_people) and p.id <> owner_id;
  end if;
end;
$$;

-- Names only (no email, role or supervisor), so people can pick who to share with.
create function public.team_directory()
returns table (id uuid, first_name text, last_name text, full_name text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.first_name, p.last_name, coalesce(nullif(p.full_name, ''), split_part(p.email, '@', 1))
    from public.profiles p
   where exists (select 1 from public.profiles where profiles.id = auth.uid());
$$;

-- Trips shared with the caller that they couldn't already see.
create function public.shared_trips()
returns table (id uuid, user_id uuid, event_name text, city text, state text,
               latitude double precision, longitude double precision, start_date date, end_date date)
language sql stable security definer set search_path = '' as $$
  select t.id, t.user_id, t.event_name, t.city, t.state,
         round(t.latitude::numeric, 1)::double precision, round(t.longitude::numeric, 1)::double precision,
         t.start_date, t.end_date
    from public.trips t
   where exists (select 1 from public.profiles me where me.id = auth.uid())
     and t.user_id <> auth.uid()
     and not public.is_admin()
     and not public.supervises(t.user_id)
     and (t.share_all or exists (
       select 1 from public.trip_shares s where s.trip_id = t.id and s.user_id = auth.uid()))
   order by t.start_date;
$$;

revoke execute on function public.set_trip_sharing(uuid, boolean, uuid[]), public.team_directory(), public.shared_trips() from public, anon;
grant execute on function public.set_trip_sharing(uuid, boolean, uuid[]), public.team_directory(), public.shared_trips() to authenticated;

-- Team calendar import. People add the team's Google account as a guest on a travel event, and
-- the event becomes a trip for whoever organized it (matched by email address).
--   team_calendar   the calendar's private link. No one can read it through the app, not even admins.
--   calendar_items  events found for each person. Only that person can see their own.

create table public.team_calendar (
  only_row       boolean primary key default true check (only_row),
  feed_url       text not null check (feed_url like 'https://%'),
  address        text not null, -- the email address people invite
  last_synced_at timestamptz,
  last_error     text
);

create table public.calendar_items (
  user_id     uuid not null references public.profiles (id) on delete cascade,
  uid         text not null, -- the event's own ID, which stays the same when it changes
  name        text not null,
  place       text not null default '',
  address     text,
  city        text,
  state       text,
  postal_code text,
  start_date  date not null,
  end_date    date not null,
  status      text not null default 'new' check (status in ('new', 'added', 'skipped')),
  -- Why a person needs to look at it: no usable location, not on the map, looks like a trip
  -- already entered, repeats, or an added trip whose new location couldn't be used.
  reason      text check (reason in ('place', 'not_found', 'duplicate', 'repeats', 'moved')),
  trip_id     uuid references public.trips (id) on delete set null,
  misses      int not null default 0, -- checks in a row in which the event was gone
  primary key (user_id, uid)
);
create index calendar_items_trip_idx on public.calendar_items (trip_id);

alter table public.trips add column from_calendar boolean not null default false;

alter table public.team_calendar enable row level security;
alter table public.calendar_items enable row level security;
revoke all on public.team_calendar, public.calendar_items from anon, authenticated;

-- team_calendar deliberately has no policy and no grant for signed-in people.
create policy calendar_items_select_own on public.calendar_items for select to authenticated
  using (user_id = (select auth.uid()));
grant select on public.calendar_items to authenticated;
grant select, insert, update, delete on public.team_calendar, public.calendar_items to service_role;

-- Turns an event into a trip once, however many times it is called.
create function private.calendar_make_trip(
  p_user uuid, p_uid text, p_address text, p_city text, p_state text, p_postal text,
  p_latitude double precision, p_longitude double precision
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  item public.calendar_items;
  new_id uuid;
begin
  select * into item from public.calendar_items where user_id = p_user and uid = p_uid for update;
  if not found then
    raise exception 'That event was not found. It may have been canceled.';
  end if;
  if item.status = 'added' and item.trip_id is not null then
    return item.trip_id;
  end if;
  insert into public.trips (user_id, created_by, event_name, address, city, state, postal_code, latitude, longitude, start_date, end_date, from_calendar)
  values (p_user, p_user, item.name, p_address, p_city, p_state, p_postal, p_latitude, p_longitude, item.start_date, item.end_date, true)
  returning id into new_id;
  update public.calendar_items set status = 'added', reason = null, trip_id = new_id, misses = 0
   where user_id = p_user and uid = p_uid;
  return new_id;
end;
$$;
revoke execute on function private.calendar_make_trip(uuid, text, text, text, text, text, double precision, double precision) from public, anon, authenticated;

-- Used by the calendar check. Leaves alone anything the person skipped or deleted.
create function public.calendar_auto_add(p_user uuid, p_uid text, p_latitude double precision, p_longitude double precision)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  item public.calendar_items;
begin
  select * into item from public.calendar_items where user_id = p_user and uid = p_uid and status = 'new' for update;
  if not found then return null; end if;
  return private.calendar_make_trip(p_user, p_uid, item.address, item.city, item.state, item.postal_code, p_latitude, p_longitude);
end;
$$;

-- ---------- What signed-in people can do (always and only for themselves) ----------

-- Uses the event's own address unless the person typed a different city.
create function public.calendar_add(p_uid text, p_city text, p_state text, p_latitude double precision, p_longitude double precision)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  item public.calendar_items;
  same boolean;
begin
  select * into item from public.calendar_items where user_id = auth.uid() and uid = p_uid;
  if not found then
    raise exception 'That event was not found. It may have been canceled.';
  end if;
  same := item.city is not distinct from btrim(p_city) and item.state is not distinct from p_state;
  return private.calendar_make_trip(auth.uid(), p_uid, case when same then item.address end, btrim(p_city), p_state,
    case when same then item.postal_code end, p_latitude, p_longitude);
end;
$$;

-- Skips a waiting event, or clears the notice on one already added.
create function public.calendar_dismiss(p_uid text)
returns void language sql security definer set search_path = '' as $$
  update public.calendar_items
     set status = case when status = 'new' then 'skipped' else status end, reason = null
   where user_id = auth.uid() and uid = p_uid;
$$;

create function public.calendar_status()
returns table (connected boolean, address text, last_synced_at timestamptz, last_error text)
language sql stable security definer set search_path = '' as $$
  select c.only_row is not null, c.address, c.last_synced_at, c.last_error
    from (select 1 from public.profiles where id = auth.uid()) me
    left join public.team_calendar c on true;
$$;

create function public.calendar_disconnect()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can disconnect the team calendar.' using errcode = '42501';
  end if;
  -- Trips stay. What was added or skipped is remembered in case the same calendar is reconnected.
  delete from public.team_calendar where only_row;
  delete from public.calendar_items where status = 'new';
end;
$$;

revoke execute on function public.calendar_auto_add(uuid, text, double precision, double precision),
  public.calendar_add(text, text, text, double precision, double precision), public.calendar_dismiss(text),
  public.calendar_status(), public.calendar_disconnect() from public, anon, authenticated;
grant execute on function public.calendar_auto_add(uuid, text, double precision, double precision) to service_role;
grant execute on function public.calendar_add(text, text, text, double precision, double precision), public.calendar_dismiss(text),
  public.calendar_status(), public.calendar_disconnect() to authenticated;

-- ---------- Check every 15 minutes, using the same secret as the TripIt check ----------

create function private.calendar_check()
returns void language sql security definer set search_path = '' as $$
  select net.http_post(
    url := c.base_url || '/functions/v1/calendar-sync',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', c.secret),
    body := '{"action":"scheduled"}'::jsonb,
    timeout_milliseconds := 120000
  )
  from private.tripit_config c
  where c.base_url is not null and exists (select 1 from public.team_calendar);
$$;
revoke execute on function private.calendar_check() from public, anon, authenticated;

select cron.schedule('calendar-check', '*/15 * * * *', 'select private.calendar_check()');

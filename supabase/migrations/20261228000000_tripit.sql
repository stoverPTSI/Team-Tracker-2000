-- TripIt import. Each person can connect their own private TripIt calendar link.
--   tripit_feeds  the links. No one can read them through the app, not even admins or the owner.
--   tripit_items  trips found in a person's feed. Only that person can see them (not admins or
--                 supervisors), because a feed can include personal travel. A trip becomes
--                 visible to others only when its owner adds it to public.trips.

create extension if not exists pg_net;
create extension if not exists pg_cron;

create table public.tripit_feeds (
  user_id        uuid primary key references public.profiles (id) on delete cascade,
  feed_url       text not null unique check (feed_url like 'https://%'),
  last_synced_at timestamptz,
  last_error     text,
  created_at     timestamptz not null default now()
);

create table public.tripit_items (
  user_id     uuid not null references public.profiles (id) on delete cascade,
  tripit_id   text not null,
  name        text not null,
  place       text not null default '',
  address     text,
  city        text,
  state       text,
  postal_code text,
  start_date  date not null,
  end_date    date not null,
  status      text not null default 'new' check (status in ('new', 'added', 'skipped')),
  trip_id     uuid references public.trips (id) on delete set null,
  missing     boolean not null default false, -- added earlier, but no longer in TripIt
  primary key (user_id, tripit_id)
);
create index tripit_items_trip_idx on public.tripit_items (trip_id);

alter table public.tripit_feeds enable row level security;
alter table public.tripit_items enable row level security;
revoke all on public.tripit_feeds, public.tripit_items from anon, authenticated;

-- tripit_feeds deliberately has no policy and no grant for signed-in people.
create policy tripit_items_select_own on public.tripit_items for select to authenticated
  using (user_id = (select auth.uid()));
grant select on public.tripit_items to authenticated;

grant select, insert, update, delete on public.tripit_feeds, public.tripit_items to service_role;

-- ---------- What signed-in people can do (always and only for themselves) ----------

create function public.tripit_status()
returns table (connected boolean, last_synced_at timestamptz, last_error text)
language sql stable security definer set search_path = '' as $$
  select f.user_id is not null, f.last_synced_at, f.last_error
    from (select auth.uid() as id) me
    left join public.tripit_feeds f on f.user_id = me.id;
$$;

create function public.tripit_add(p_tripit_id text, p_latitude double precision, p_longitude double precision)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  item public.tripit_items;
  new_id uuid;
begin
  select * into item from public.tripit_items
   where user_id = auth.uid() and tripit_id = p_tripit_id for update;
  if not found then
    raise exception 'That TripIt trip was not found. Click Sync now and try again.';
  end if;
  if item.status = 'added' and item.trip_id is not null then
    return item.trip_id; -- a double click adds it once
  end if;
  if item.city is null or item.state is null then
    raise exception 'Only trips in the United States can be added.';
  end if;

  insert into public.trips (user_id, event_name, address, city, state, postal_code, latitude, longitude, start_date, end_date)
  values (item.user_id, item.name, item.address, item.city, item.state, item.postal_code, p_latitude, p_longitude, item.start_date, item.end_date)
  returning id into new_id;

  update public.tripit_items set status = 'added', trip_id = new_id, missing = false
   where user_id = item.user_id and tripit_id = item.tripit_id;
  return new_id;
end;
$$;

create function public.tripit_skip(p_tripit_id text)
returns void language sql security definer set search_path = '' as $$
  update public.tripit_items set status = 'skipped'
   where user_id = auth.uid() and tripit_id = p_tripit_id and status = 'new';
$$;

create function public.tripit_disconnect()
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.tripit_feeds where user_id = auth.uid();
  -- Trips already added stay, along with their TripIt number in case the person reconnects.
  delete from public.tripit_items
   where user_id = auth.uid() and not (status = 'added' and trip_id is not null);
end;
$$;

revoke execute on function public.tripit_status(), public.tripit_add(text, double precision, double precision),
  public.tripit_skip(text), public.tripit_disconnect() from public, anon;
grant execute on function public.tripit_status(), public.tripit_add(text, double precision, double precision),
  public.tripit_skip(text), public.tripit_disconnect() to authenticated;

-- ---------- Daily check ----------
-- pg_cron calls the tripit-sync function once a day, proving who it is with a random secret
-- that is created here and never leaves the database and the function.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table private.tripit_config (
  only_row boolean primary key default true check (only_row),
  base_url text, -- filled in by the function the first time someone connects
  secret   text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
);
insert into private.tripit_config default values;

create function public.tripit_check_secret(p_secret text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.tripit_config where secret = p_secret);
$$;

create function public.tripit_set_base_url(p_url text)
returns void language sql security definer set search_path = '' as $$
  update private.tripit_config set base_url = p_url where base_url is distinct from p_url;
$$;

revoke execute on function public.tripit_check_secret(text), public.tripit_set_base_url(text) from public, anon, authenticated;
grant execute on function public.tripit_check_secret(text), public.tripit_set_base_url(text) to service_role;

create function private.tripit_daily()
returns void language sql security definer set search_path = '' as $$
  select net.http_post(
    url := c.base_url || '/functions/v1/tripit-sync',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', c.secret),
    body := '{"action":"daily"}'::jsonb,
    timeout_milliseconds := 120000
  )
  from private.tripit_config c
  where c.base_url is not null and exists (select 1 from public.tripit_feeds);
$$;
revoke execute on function private.tripit_daily() from public, anon, authenticated;

select cron.schedule('tripit-daily', '0 9 * * *', 'select private.tripit_daily()'); -- 9:00 UTC, early morning Eastern

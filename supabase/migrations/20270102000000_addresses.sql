-- Optional home and office addresses. One of them can be the person's default location:
-- where the map shows them when they have no trip.
-- The full addresses are readable only by the person and admins. Everyone else who may see
-- the person's trips (their supervisor) gets default_locations(), where a home is only a
-- city and a rough pin.

create table public.addresses (
  user_id     uuid not null references public.profiles (id) on delete cascade,
  kind        text not null check (kind in ('home', 'office')),
  address     text check (char_length(address) <= 300),
  city        text not null check (char_length(btrim(city)) between 1 and 120),
  state       text not null check (state ~ '^[A-Z]{2}$'),
  postal_code text check (postal_code ~ '^[0-9]{5}(-[0-9]{4})?$'),
  latitude    double precision not null check (latitude between -90 and 90),
  longitude   double precision not null check (longitude between -180 and 180),
  is_default  boolean not null default false,
  updated_at  timestamptz not null default now(),
  primary key (user_id, kind)
);
create unique index addresses_one_default on public.addresses (user_id) where is_default;

alter table public.addresses enable row level security;
revoke all on public.addresses from anon, authenticated;
create policy addresses_select on public.addresses for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));
grant select on public.addresses to authenticated;
grant select, insert, update, delete on public.addresses to service_role;

-- Replaces both addresses at once. A null address removes it. p_default is 'home', 'office' or null.
create function public.save_addresses(p_user_id uuid, p_home jsonb, p_office jsonb, p_default text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or p_user_id is null or not (p_user_id = auth.uid() or public.is_admin()) then
    raise exception 'You can only change your own addresses.' using errcode = '42501';
  end if;
  -- Lock the person so two saves at once can't mix.
  perform 1 from public.profiles where id = p_user_id for update;
  if not found then
    raise exception 'User not found.';
  end if;
  delete from public.addresses where user_id = p_user_id;
  insert into public.addresses (user_id, kind, address, city, state, postal_code, latitude, longitude, is_default)
  select p_user_id, x.kind, nullif(btrim(x.a ->> 'address'), ''), btrim(x.a ->> 'city'), x.a ->> 'state',
         nullif(btrim(x.a ->> 'postal_code'), ''), (x.a ->> 'latitude')::double precision,
         (x.a ->> 'longitude')::double precision, x.kind is not distinct from p_default
    from (values ('home', p_home), ('office', p_office)) as x (kind, a)
   where jsonb_typeof(x.a) = 'object';
  if p_default is not null and not exists (
    select 1 from public.addresses where user_id = p_user_id and is_default
  ) then
    raise exception 'Enter that address before making it the default location.';
  end if;
end;
$$;

-- Default locations of the people whose trips the caller can see in full.
create function public.default_locations()
returns table (user_id uuid, kind text, address text, city text, state text,
               latitude double precision, longitude double precision)
language sql stable security definer set search_path = '' as $$
  select a.user_id, a.kind, case when a.kind = 'office' then a.address end, a.city, a.state,
         case when a.kind = 'office' then a.latitude else round(a.latitude::numeric, 1)::double precision end,
         case when a.kind = 'office' then a.longitude else round(a.longitude::numeric, 1)::double precision end
    from public.addresses a
   where a.is_default
     and (a.user_id = auth.uid() or public.is_admin() or public.supervises(a.user_id));
$$;

revoke execute on function public.save_addresses(uuid, jsonb, jsonb, text), public.default_locations() from public, anon;
grant execute on function public.save_addresses(uuid, jsonb, jsonb, text), public.default_locations() to authenticated;

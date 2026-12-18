-- Hosted Supabase projects no longer grant table access to the API roles by default.
-- Grant only what the app needs; row-level security policies still decide which rows each person sees.

grant usage on schema public to authenticated, service_role;

-- Signed-in people read profiles (RLS limits rows); all profile changes go through
-- admin_update_profile() or the admin-users Edge Function.
grant select on table public.profiles to authenticated;

-- Trips: RLS limits reads and writes to own trips (or all, for admins).
grant select, insert, update, delete on table public.trips to authenticated;

-- The admin-users Edge Function runs as service_role.
grant select, insert, update, delete on table public.profiles, public.trips to service_role;

-- Signed-out visitors (anon) get nothing.

-- Store first and last names separately. full_name stays, kept in sync by a trigger, so
-- anything that still reads or writes full_name (including an already-open copy of the
-- previous site) keeps working.

alter table public.profiles
  add column first_name text not null default '',
  add column last_name  text not null default '';

create or replace function public.sync_profile_names()
returns trigger language plpgsql set search_path = '' as $$
declare
  words text[];
  n int;
  suffix text := '';
  s int;
begin
  new.first_name := btrim(new.first_name);
  new.last_name  := btrim(new.last_name);
  new.full_name  := btrim(new.full_name);

  -- First/last were given: they win, and full_name is built from them.
  if (tg_op = 'INSERT' and (new.first_name <> '' or new.last_name <> ''))
     or (tg_op = 'UPDATE' and (new.first_name, new.last_name) is distinct from (old.first_name, old.last_name)) then
    new.full_name := btrim(new.first_name || ' ' || new.last_name);
    return new;
  end if;

  -- full_name didn't change and is already split: nothing to do.
  if tg_op = 'UPDATE' and new.full_name = old.full_name
     and (new.first_name <> '' or new.last_name <> '') then
    return new;
  end if;

  -- Only full_name was given: make a best guess at the split.
  words := regexp_split_to_array(new.full_name, '\s+');
  n := array_length(words, 1);
  while n > 1 and words[n] ~* '^(jr|sr|ii|iii|iv|v|phd|md|esq|cpa|pe)\.?$' loop
    suffix := ' ' || words[n] || suffix;
    n := n - 1;
  end loop;
  if suffix <> '' then
    words[n] := rtrim(words[n], ',');
  end if;

  if array_to_string(words[1:n], ' ') like '%,%' then
    -- Typed as "Last, First"
    new.last_name  := btrim(split_part(array_to_string(words[1:n], ' '), ',', 1)) || suffix;
    new.first_name := btrim(split_part(array_to_string(words[1:n], ' '), ',', 2));
    new.full_name  := btrim(new.first_name || ' ' || new.last_name);
  elsif n < 2 then
    new.first_name := new.full_name;
    new.last_name  := '';
  else
    s := n;
    while s > 2 and words[s - 1] ~* '^(van|von|der|den|de|del|della|di|da|la|le|st)\.?$' loop
      s := s - 1;
    end loop;
    new.first_name := array_to_string(words[1:s - 1], ' ');
    new.last_name  := array_to_string(words[s:n], ' ') || suffix;
  end if;
  return new;
end;
$$;
revoke execute on function public.sync_profile_names() from public, anon, authenticated;

create trigger profiles_sync_names
  before insert or update of first_name, last_name, full_name on public.profiles
  for each row execute function public.sync_profile_names();

-- Split the names already on file (the trigger does the work).
update public.profiles set full_name = full_name where btrim(full_name) <> '';

-- Replace the admin update function with one that takes first and last names.
-- p_full_name is still accepted from the previous version of the site.
drop function public.admin_update_profile(uuid, text, public.app_role, uuid);

create function public.admin_update_profile(
  p_id uuid,
  p_role public.app_role,
  p_supervisor_id uuid,
  p_first_name text default null,
  p_last_name text default null,
  p_full_name text default null
) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can change users.' using errcode = '42501';
  end if;
  if p_full_name is null and (btrim(coalesce(p_first_name, '')) = '' or btrim(coalesce(p_last_name, '')) = '') then
    raise exception 'Enter both a first and a last name.';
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
     set first_name = case when p_full_name is null then p_first_name else first_name end,
         last_name  = case when p_full_name is null then p_last_name else last_name end,
         full_name  = coalesce(p_full_name, full_name),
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

revoke execute on function public.admin_update_profile(uuid, public.app_role, uuid, text, text, text) from public, anon;
grant execute on function public.admin_update_profile(uuid, public.app_role, uuid, text, text, text) to authenticated;

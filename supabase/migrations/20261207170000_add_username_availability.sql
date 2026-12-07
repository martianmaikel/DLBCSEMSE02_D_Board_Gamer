-- Auth registration needs a preflight before an authenticated session exists.
-- Match the profile trigger's trimming and the unique index on lower(username).
create function private.is_username_available(candidate_username text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  normalized_username text := pg_catalog.regexp_replace(
    candidate_username, '^[[:space:]]+|[[:space:]]+$', '', 'g'
  );
begin
  if normalized_username is null or normalized_username = '' then
    raise exception 'Username must not be empty' using errcode = '22023', hint = 'username_empty';
  end if;

  return not exists (
    select 1
    from public.profiles as profile
    where pg_catalog.lower(profile.username) = pg_catalog.lower(normalized_username)
  );
end;
$$;

revoke all on function private.is_username_available(text) from public, anon, authenticated;
grant execute on function private.is_username_available(text) to anon, authenticated;

create function public.is_username_available(candidate_username text)
returns boolean
language sql
stable
security invoker
set search_path = ''
-- Resolve the private function at definition time without granting schema usage.
return private.is_username_available(candidate_username);

revoke all on function public.is_username_available(text) from public, anon, authenticated;
grant execute on function public.is_username_available(text) to anon, authenticated;

create or replace function private.confirm_session(
  target_session_id uuid,
  expected_session jsonb
)
returns public.sessions
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_session public.sessions%rowtype;
  confirmed_session public.sessions%rowtype;
  caller_membership_id uuid;
begin
  current_session := private.lock_session_for_member(
    target_session_id,
    expected_session
  );

  if current_session.status <> 'scheduled' then
    raise exception 'Only scheduled sessions can be confirmed'
      using errcode = '22023', hint = 'session_not_scheduled';
  end if;

  select membership.id
  into caller_membership_id
  from public.memberships as membership
  where membership.group_id = current_session.group_id
    and membership.user_id = auth.uid()
    and membership.is_active = true
  for update;

  if not found then
    raise exception 'Active group membership required'
      using errcode = '42501';
  end if;

  -- An existing designation takes precedence over the planned host.
  if caller_membership_id is distinct from coalesce(
    current_session.actual_host_membership_id,
    current_session.planned_host_membership_id
  ) then
    raise exception 'Only the authorized host may confirm this session'
      using errcode = '42501';
  end if;

  -- A lock wait can cross the start time, so read the clock after locking.
  if pg_catalog.clock_timestamp() < current_session.starts_at then
    raise exception 'Session has not started yet'
      using errcode = '22023', hint = 'session_not_started';
  end if;

  update public.sessions
  set
    actual_host_membership_id = caller_membership_id,
    status = 'completed'
  where id = target_session_id
  returning * into confirmed_session;

  return confirmed_session;
end;
$$;

comment on function public.confirm_session(uuid, jsonb) is
  'Confirms a scheduled session at or after its start as its designated actual host, or its planned host when no actual host is designated. Saves actual host and completion together without changing planned host or hosting order.';

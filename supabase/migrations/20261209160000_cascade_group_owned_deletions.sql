alter table public.sessions
  drop constraint sessions_group_id_fkey,
  add constraint sessions_group_id_fkey
    foreign key (group_id) references public.groups (id) on delete cascade;

alter table public.locations
  drop constraint locations_group_id_fkey,
  add constraint locations_group_id_fkey
    foreign key (group_id) references public.groups (id) on delete cascade;

alter table public.memberships
  drop constraint memberships_group_id_fkey,
  add constraint memberships_group_id_fkey
    foreign key (group_id) references public.groups (id) on delete cascade;

-- Delete opt-outs in the same cascade step as memberships so the immediate
-- same-group membership check does not depend on cascade trigger order.
-- Deleting a session by itself still cascades through its existing foreign key.
alter table public.session_opt_outs
  add constraint session_opt_outs_group_id_fkey
    foreign key (group_id) references public.groups (id) on delete cascade;

create or replace function private.leave_group(
  target_group_id uuid,
  expected_joined_at timestamptz,
  expected_admin_id uuid,
  successor_membership_id uuid default null
)
returns table (
  group_deleted boolean,
  membership public.memberships,
  affected_session_ids uuid[]
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  current_admin_id uuid;
  current_membership public.memberships%rowtype;
  departed_membership public.memberships%rowtype;
  has_remaining_members boolean;
  departure_cutoff timestamptz;
begin
  if current_user_id is null then
    raise exception 'Authentication required'
      using errcode = '42501';
  end if;

  if expected_joined_at is null then
    raise exception 'Current membership joining time is required'
      using errcode = '22023', hint = 'expected_joined_at_required';
  end if;

  if not private.is_active_group_member(target_group_id) then
    raise exception 'Active group membership required'
      using errcode = '42501';
  end if;

  select group_row.admin_membership_id
  into current_admin_id
  from public.groups as group_row
  where group_row.id = target_group_id
  for update;

  if not found then
    raise exception 'Group unavailable'
      using errcode = '42501';
  end if;

  select member_row.*
  into current_membership
  from public.memberships as member_row
  where member_row.group_id = target_group_id
    and member_row.user_id = current_user_id
    and member_row.is_active = true
  for update;

  if not found then
    raise exception 'Active group membership required'
      using errcode = '42501';
  end if;

  if current_membership.joined_at
      is distinct from expected_joined_at
    or current_admin_id
      is distinct from expected_admin_id then
    raise exception 'Membership or administrator changed; reload and retry'
      using errcode = 'PT409';
  end if;

  -- Admission and departure share the group lock; inactive history does not count.
  select exists (
    select 1
    from public.memberships as member_row
    where member_row.group_id = target_group_id
      and member_row.is_active = true
      and member_row.id <> current_membership.id
  ) into has_remaining_members;

  if current_membership.id = current_admin_id then
    if successor_membership_id is null then
      if has_remaining_members then
        raise exception 'A successor is required while other members remain'
          using errcode = '22023', hint = 'successor_required';
      end if;
    else
      if not exists (
        select 1
        from public.memberships as member_row
        where member_row.id = successor_membership_id
          and member_row.group_id = target_group_id
          and member_row.is_active = true
          and member_row.id <> current_membership.id
      ) then
        raise exception 'Successor must be another active group member'
          using errcode = '22023', hint = 'successor_invalid';
      end if;
    end if;

    if has_remaining_members then
      update public.groups
      set admin_membership_id = successor_membership_id
      where id = target_group_id;
    end if;
  elsif successor_membership_id is not null then
    raise exception 'Only the departing administrator may supply a successor'
      using errcode = '42501';
  end if;

  if not has_remaining_members then
    -- Deleting the group removes its administrator reference before the
    -- membership cascade runs.
    delete from public.groups where id = target_group_id;

    return query select true, null::public.memberships, array[]::uuid[];
    return;
  end if;

  -- Sample the server clock once with the group and membership locks held.
  departure_cutoff := pg_catalog.clock_timestamp();

  delete from public.session_opt_outs as opt_out
  using public.sessions as session
  where opt_out.group_id = target_group_id
    and opt_out.membership_id = current_membership.id
    and session.group_id = opt_out.group_id
    and session.id = opt_out.session_id
    and session.status = 'scheduled'
    and session.starts_at > departure_cutoff;

  update public.memberships
  set
    is_active = false,
    host_position = null
  where id = current_membership.id
  returning * into departed_membership;

  -- Session writes share the group lock. Read each matching row once, without editing it.
  return query
  select false, departed_membership, array(
    select session.id
    from public.sessions as session
    where session.group_id = target_group_id
      and session.status = 'scheduled'
      and (
        session.planned_host_membership_id = current_membership.id
        or session.actual_host_membership_id = current_membership.id
      )
    order by session.id
  );
end;
$$;

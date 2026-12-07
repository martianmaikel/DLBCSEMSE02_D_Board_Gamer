-- Change only the host membership checks in the existing locked write paths.
do $migration$
declare
  function_signature text;
  function_definition text;
  group_reference text;
  old_check text;
  new_check text;
begin
  function_definition := pg_catalog.pg_get_functiondef(
    'private.save_host_positions(uuid,jsonb)'::pg_catalog.regprocedure
  );
  old_check := $old$
  -- Positions can be assigned only to active, willing group members.
  if exists (
    select 1
    from pg_catalog.jsonb_to_recordset(position_changes)
      as assignment(
        membership_id uuid,
        expected_position integer,
        new_position integer
      )
    left join public.memberships as membership
      on membership.id = assignment.membership_id
      and membership.group_id = target_group_id
    where membership.id is null
      or membership.is_active = false
      or membership.willing_to_host = false
  ) then
    raise exception 'Positions require active willing members of this group'
      using errcode = '42501';
  end if;
$old$;
  new_check := $new$
  -- Validate group ownership before checking eligibility or expected positions.
  if exists (
    select 1
    from pg_catalog.jsonb_to_recordset(position_changes)
      as assignment(membership_id uuid)
    left join public.memberships as membership
      on membership.id = assignment.membership_id
      and membership.group_id = target_group_id
    where membership.id is null
  ) then
    raise exception 'Position memberships must belong to this group'
      using errcode = '22023';
  end if;

  if exists (
    select 1
    from pg_catalog.jsonb_to_recordset(position_changes)
      as assignment(membership_id uuid)
    join public.memberships as membership
      on membership.id = assignment.membership_id
      and membership.group_id = target_group_id
    where not membership.is_active or not membership.willing_to_host
  ) then
    raise exception 'Position membership is inactive or unwilling to host; reload and retry'
      using errcode = 'PT409';
  end if;
$new$;
  if pg_catalog.strpos(function_definition, old_check) = 0 then
    raise exception 'Expected host membership check not found in private.save_host_positions';
  end if;
  execute pg_catalog.replace(function_definition, old_check, new_check);

  for function_signature, group_reference in
    select * from (values
      ('private.create_session(uuid,uuid,timestamptz,integer,uuid,text,jsonb)', 'target_group_id'),
      ('private.update_session(uuid,jsonb,uuid,timestamptz,integer,uuid,text,jsonb)', 'current_session.group_id')
    ) as functions(signature, group_reference)
  loop
    function_definition := pg_catalog.pg_get_functiondef(function_signature::pg_catalog.regprocedure);
    old_check := pg_catalog.format($old$
  if not exists (
    select 1
    from public.memberships as membership
    where membership.id = planned_host_id
      and membership.group_id = %s
      and membership.is_active = true
      and membership.willing_to_host = true
  ) then
    raise exception 'Planned host must be an active willing group member'
      using errcode = '22023';
  end if;
$old$, group_reference);
    new_check := pg_catalog.format($new$
  if not exists (
    select 1
    from public.memberships as membership
    where membership.id = planned_host_id
      and membership.group_id = %1$s
  ) then
    raise exception 'Planned host membership must belong to this group'
      using errcode = '22023';
  end if;

  if exists (
    select 1
    from public.memberships as membership
    where membership.id = planned_host_id
      and membership.group_id = %1$s
      and (not membership.is_active or not membership.willing_to_host)
  ) then
    raise exception 'Planned host is inactive or unwilling to host; reload and retry'
      using errcode = 'PT409';
  end if;
$new$, group_reference);
    if pg_catalog.strpos(function_definition, old_check) = 0 then
      raise exception 'Expected host membership check not found in %', function_signature;
    end if;
    execute pg_catalog.replace(function_definition, old_check, new_check);
  end loop;
end;
$migration$;

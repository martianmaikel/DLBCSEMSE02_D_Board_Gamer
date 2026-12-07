-- Patch only existing 22023 RAISE statements, including the item 1 checks.
-- Replacing each function in place preserves its grants and dependencies.
do $migration$
declare
  function_signature text;
  expected_raises integer;
  matched_raises integer;
  function_definition text;
  raise_match text[];
  error_hint text;
begin
  for function_signature, expected_raises in
    select * from (values
      ('private.create_group(text)', 1),
      ('private.set_hosting_willingness(uuid,boolean,boolean)', 1),
      ('private.save_host_positions(uuid,jsonb)', 6),
      ('private.admit_group_member(uuid,uuid,jsonb)', 3),
      ('private.leave_group(uuid,timestamptz,uuid,uuid)', 3),
      ('private.create_session(uuid,uuid,timestamptz,integer,uuid,text,jsonb)', 7),
      ('private.lock_session_for_member(uuid,jsonb)', 2),
      ('private.update_session(uuid,jsonb,uuid,timestamptz,integer,uuid,text,jsonb)', 8),
      ('private.cancel_session(uuid,jsonb,jsonb)', 2),
      ('private.designate_actual_host(uuid,jsonb,uuid)', 2),
      ('private.confirm_session(uuid,jsonb)', 1),
      ('private.opt_out_of_session(uuid)', 1),
      ('private.create_profile_for_new_user()', 1),
      ('private.save_own_profile(text)', 1)
    ) as functions(signature, raise_count)
  loop
    function_definition := pg_catalog.pg_get_functiondef(function_signature::pg_catalog.regprocedure);
    matched_raises := 0;

    for raise_match in
      select pg_catalog.regexp_matches(
        function_definition,
        $pattern$(raise exception '([^']+)'[[:space:]]+using errcode = '22023');$pattern$,
        'g'
      )
    loop
      error_hint := case raise_match[2]
        when 'Group name must not be empty' then 'group_name_empty'
        when 'Willingness values must not be null' then 'hosting_willingness_required'
        when 'Position changes must be an array' then 'position_changes_not_array'
        when 'Position changes must not be empty' then 'position_changes_empty'
        when 'Invalid position change structure' then 'position_change_invalid'
        when 'Membership IDs must be unique and not null' then 'position_membership_ids_invalid'
        when 'Positions must be positive or null' then 'host_position_invalid'
        when 'Position memberships must belong to this group' then 'membership_foreign'
        when 'Planned host membership must belong to this group' then 'membership_foreign'
        when 'Target user ID is required' then 'target_user_required'
        when 'Expected membership must be an object or null' then 'expected_membership_not_object'
        when 'Expected membership state is incomplete' then 'expected_membership_incomplete'
        when 'Current membership joining time is required' then 'expected_joined_at_required'
        when 'A successor is required while other members remain' then 'successor_required'
        when 'Successor must be another active group member' then 'successor_invalid'
        when 'Session start time is required' then 'session_start_required'
        when 'Session duration must be between 30 and 1440 minutes' then 'session_duration_invalid'
        when 'Provide either an existing location or a new address' then 'location_selection_invalid'
        when 'Location must belong to this group' then 'location_foreign'
        when 'Location address must not be empty' then 'location_address_empty'
        when 'Expected session state must be an object' then 'expected_session_not_object'
        when 'Expected session state is incomplete' then 'expected_session_incomplete'
        when 'Only scheduled sessions can be edited' then 'session_not_scheduled'
        when 'Only scheduled sessions can be cancelled' then 'session_not_scheduled'
        when 'Actual host can only be designated for a scheduled session' then 'session_not_scheduled'
        when 'Only scheduled sessions can be confirmed' then 'session_not_scheduled'
        when 'Only scheduled sessions allow personal opt-outs' then 'session_not_scheduled'
        when 'Actual host must be an active group member' then 'actual_host_invalid'
        when 'Username must not be empty' then 'username_empty'
      end;

      if error_hint is null then
        raise exception 'Unexpected 22023 error in %: %', function_signature, raise_match[2];
      end if;

      function_definition := pg_catalog.replace(
        function_definition,
        raise_match[1] || ';',
        raise_match[1] || pg_catalog.format(', hint = %L;', error_hint)
      );
      matched_raises := matched_raises + 1;
    end loop;

    if matched_raises <> expected_raises then
      raise exception 'Expected % explicit 22023 errors in %, found %',
        expected_raises, function_signature, matched_raises;
    end if;

    execute function_definition;
  end loop;
end;
$migration$;

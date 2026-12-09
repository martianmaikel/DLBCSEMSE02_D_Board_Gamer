-- Replace only the position logic in the existing locked write paths.
-- Replacing the functions in place preserves their grants and dependencies.
do $migration$
declare
  function_signature text;
  function_definition text;
  old_fragment text;
  new_fragment text;
begin
  for function_signature, old_fragment, new_fragment in
    select * from (values
      (
        'private.set_hosting_willingness(uuid,boolean,boolean)',
        $old$
    host_position = case
      when new_willingness then membership.host_position
      else null
    end
$old$,
        $new$
    host_position = case
      when not new_willingness then null
      when membership.host_position is not null then membership.host_position
      else (
        select coalesce(max(host.host_position), 0) + 1
        from public.memberships as host
        where host.group_id = target_group_id
      )
    end
$new$
      ),
      (
        'private.admit_group_member(uuid,uuid,jsonb)',
        $old$
      joined_at = pg_catalog.now(),
      host_position = null
$old$,
        $new$
      joined_at = pg_catalog.now(),
      host_position = case when existing_membership.willing_to_host then (
        select coalesce(max(host.host_position), 0) + 1
        from public.memberships as host
        where host.group_id = target_group_id
      ) end
$new$
      ),
      (
        'private.save_host_positions(uuid,jsonb)',
        $old$
    where assignment.expected_position <= 0
      or assignment.new_position <= 0
  ) then
    raise exception 'Positions must be positive or null'
      using errcode = '22023', hint = 'host_position_invalid';
$old$,
        $new$
    where assignment.expected_position <= 0
      or assignment.new_position is null
      or assignment.new_position <= 0
  ) then
    raise exception 'Expected positions must be positive or null; new positions must be positive'
      using errcode = '22023', hint = 'host_position_invalid';
$new$
      )
    ) as changes(signature, before, after)
  loop
    function_definition := pg_catalog.pg_get_functiondef(function_signature::pg_catalog.regprocedure);
    if pg_catalog.strpos(function_definition, old_fragment) = 0 then
      raise exception 'Expected position logic not found in %', function_signature;
    end if;
    execute pg_catalog.replace(function_definition, old_fragment, new_fragment);
  end loop;
end;
$migration$;

comment on function public.set_hosting_willingness(uuid, boolean, boolean) is
  'Updates the caller''s own active membership using the expected willingness. Opting in appends an unpositioned member; opting out clears its position.';

comment on function public.admit_group_member(uuid, uuid, jsonb) is
  'Administrator-only admission. New members are unwilling and unpositioned. Reactivation preserves willingness and appends willing members. Existing active memberships remain unchanged.';

comment on function public.save_host_positions(uuid, jsonb) is
  'Administrator-only atomic position changes. Expected positions may be null; new positions must be positive. Unlisted memberships remain unchanged.';

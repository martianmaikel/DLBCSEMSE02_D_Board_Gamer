-- Database operators can rerun this audit without modifying historical data.
create or replace function private.check_session_host_opt_out_conflicts()
returns void
language plpgsql
set search_path = ''
as $audit$
declare
  scheduled_conflicts jsonb;
  historical_conflicts jsonb;
begin
  -- A replaced planned host may already have opted out. Only consider
  -- conflicts with the responsible host.
  with conflicts as (
    select session.id, session.status, pg_catalog.jsonb_build_object(
      'group_id', session.group_id,
      'session_id', session.id,
      'status', session.status,
      'membership_id', opt_out.membership_id
    ) as conflict
    from public.sessions as session
    join public.session_opt_outs as opt_out
      on opt_out.session_id = session.id
      and opt_out.membership_id = coalesce(
        session.actual_host_membership_id,
        session.planned_host_membership_id
      )
  )
  select
    pg_catalog.jsonb_agg(conflict order by id) filter (where status = 'scheduled'),
    pg_catalog.jsonb_agg(conflict order by id) filter (where status <> 'scheduled')
  into scheduled_conflicts, historical_conflicts
  from conflicts;

  if historical_conflicts is not null then
    raise warning 'Historical sessions with a responsible host opt-out'
      using detail = historical_conflicts::text;
  end if;

  if scheduled_conflicts is not null then
    raise exception 'Scheduled sessions with a responsible host opt-out require review'
      using errcode = '23514', detail = scheduled_conflicts::text;
  end if;
end;
$audit$;

revoke all on function private.check_session_host_opt_out_conflicts()
  from public, anon, authenticated;

select private.check_session_host_opt_out_conflicts();

-- Patch the protected write paths in place, preserving their grants and locks.
do $migration$
declare
  function_signature text;
  function_definition text;
  write_statement text;
  guard_clause text;
begin
  -- All checks run after authorization and the group and session locks.
  for function_signature, write_statement, guard_clause in
    select * from (values
      (
        'private.opt_out_of_session(uuid)',
        '  insert into public.session_opt_outs (session_id, membership_id, group_id)',
        $guard$
  if exists (
    select 1
    from public.sessions as session
    where session.id = target_session_id
      and own_membership_id = coalesce(
        session.actual_host_membership_id,
        session.planned_host_membership_id
      )
  ) then
    raise exception 'The responsible host cannot opt out of this session'
      using errcode = '22023', hint = 'responsible_host_cannot_opt_out';
  end if;

$guard$
      ),
      (
        'private.update_session(uuid,jsonb,uuid,timestamptz,integer,uuid,text,jsonb)',
        '      and (not membership.is_active or not membership.willing_to_host)',
        $guard$
      -- A distinct actual host makes this unchanged planned host historical.
      and not (
        planned_host_id is not distinct from current_session.planned_host_membership_id
        and current_session.actual_host_membership_id is not null
        and current_session.actual_host_membership_id <> planned_host_id
      )
$guard$
      ),
      (
        'private.update_session(uuid,jsonb,uuid,timestamptz,integer,uuid,text,jsonb)',
        E'  update public.sessions\n  set\n    starts_at = session_starts_at,',
        $guard$
  -- Retaining the original planned host after a replacement is not an assignment.
  if planned_host_id is distinct from current_session.planned_host_membership_id
      and exists (
        select 1
        from public.session_opt_outs as opt_out
        where opt_out.session_id = target_session_id
          and opt_out.membership_id = planned_host_id
      ) then
    raise exception 'The proposed host has opted out of this session'
      using errcode = '22023', hint = 'host_has_opted_out';
  end if;

$guard$
      ),
      (
        'private.designate_actual_host(uuid,jsonb,uuid)',
        E'  update public.sessions\n  set actual_host_membership_id = actual_host_id',
        $guard$
  if exists (
    select 1
    from public.session_opt_outs as opt_out
    where opt_out.session_id = target_session_id
      and opt_out.membership_id = actual_host_id
  ) then
    raise exception 'The proposed host has opted out of this session'
      using errcode = '22023', hint = 'host_has_opted_out';
  end if;

$guard$
      )
    ) as guards(signature, statement, body)
  loop
    function_definition := pg_catalog.pg_get_functiondef(function_signature::pg_catalog.regprocedure);
    if pg_catalog.strpos(function_definition, guard_clause || write_statement) > 0 then
      continue;
    end if;
    if pg_catalog.strpos(function_definition, write_statement) = 0 then
      raise exception 'Expected write statement not found in %', function_signature;
    end if;

    execute pg_catalog.replace(function_definition, write_statement, guard_clause || write_statement);
  end loop;
end;
$migration$;

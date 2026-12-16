begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(2);

insert into auth.users (id, raw_user_meta_data)
values (gen_random_uuid(), jsonb_build_object('username', 'confirmation-test-' || gen_random_uuid()))
returning id as user_id \gset

insert into public.groups (name)
values ('Session confirmation start test')
returning id as group_id \gset

insert into public.memberships (group_id, user_id)
values (:'group_id', :'user_id')
returning id as host_id \gset

insert into public.locations (group_id, address)
values (:'group_id', 'Confirmation test location')
returning id as location_id \gset

insert into public.sessions (group_id, location_id, starts_at, planned_host_membership_id)
values (:'group_id', :'location_id', clock_timestamp(), :'host_id')
returning id as session_id \gset

set local "request.jwt.claim.sub" = :'user_id';

select lives_ok(
  format($test$
    do $block$
    declare
      scheduled_session public.sessions%%rowtype;
    begin
      update public.sessions
      set starts_at = clock_timestamp() + interval '250 milliseconds'
      where id = %L
      returning * into strict scheduled_session;

      -- Cross the start time without starting a new statement or transaction.
      perform pg_sleep_until(scheduled_session.starts_at);
      perform public.confirm_session(scheduled_session.id, to_jsonb(scheduled_session));
    end;
    $block$;
  $test$, :'session_id'),
  'Confirmation uses the current server time even when the statement began before the start'
);

select ok(
  (select status = 'completed' and actual_host_membership_id = :'host_id'
   from public.sessions
   where id = :'session_id'),
  'Confirmation stores completion and the actual host together'
);

select * from finish();
rollback;

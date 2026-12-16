begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(3);

insert into auth.users (id, raw_user_meta_data)
values (gen_random_uuid(), jsonb_build_object('username', 'migration-test-' || gen_random_uuid()))
returning id as user_id \gset

insert into public.groups (name)
values ('Host opt-out migration test')
returning id as group_id \gset

insert into public.memberships (group_id, user_id)
values (:'group_id', :'user_id')
returning id as host_id \gset

insert into public.locations (group_id, address)
values (:'group_id', 'Migration test location')
returning id as location_id \gset

insert into public.sessions (
  group_id, location_id, starts_at, planned_host_membership_id, actual_host_membership_id, status
) values
  (:'group_id', :'location_id', now(), :'host_id', :'host_id', 'completed'),
  (:'group_id', :'location_id', now(), :'host_id', null, 'cancelled');

insert into public.session_opt_outs (session_id, group_id, membership_id)
select id, group_id, :'host_id' from public.sessions where group_id = :'group_id';

create temporary view migration_test_rows as
select session.id, to_jsonb(session) as session, to_jsonb(opt_out) as opt_out
from public.sessions as session
left join public.session_opt_outs as opt_out on opt_out.session_id = session.id
where session.group_id = :'group_id';

create temporary table historical_before as select * from migration_test_rows;

select lives_ok(
  'select private.check_session_host_opt_out_conflicts()',
  'Completed and cancelled conflicts do not block migration'
);

select results_eq(
  'select * from migration_test_rows order by id',
  'select * from historical_before order by id',
  'Historical sessions and personal opt-outs are unchanged'
);

insert into public.sessions (group_id, location_id, starts_at, planned_host_membership_id)
values (:'group_id', :'location_id', now(), :'host_id')
returning id as scheduled_id \gset

insert into public.session_opt_outs (session_id, group_id, membership_id)
values (:'scheduled_id', :'group_id', :'host_id');

select throws_ok(
  'select private.check_session_host_opt_out_conflicts()',
  '23514',
  'Scheduled sessions with a responsible host opt-out require review',
  'A conflicting scheduled session blocks migration'
);

select * from finish();
rollback;

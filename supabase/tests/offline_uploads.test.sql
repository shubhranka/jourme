-- Offline uploads: an entry is dated from when it was written (written_at, sent by the app), not
-- when it reached the server, within limits. Run with `npx supabase test db`; rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

insert into auth.users (id, email) values ('aaaaaaaa-8888-0000-0000-000000000001', 'offline@example.com');
insert into public.profiles (id, display_name, native_language, learning_goal, timezone)
values ('aaaaaaaa-8888-0000-0000-000000000001', 'Writer', 'Hindi', 'Sound natural', 'Asia/Kolkata');

-- Rows made directly with a fixed arrival time: 00:00 UTC on 11 December is 05:30 in Kolkata,
-- journal day 11 December. Written at 17:00 UTC the day before (22:30 Kolkata) is 10 December.
create function pg_temp.add(label text, written timestamptz) returns void language sql as $$
  insert into public.entries (id, user_id, created_at, written_at)
  values (md5(label)::uuid, 'aaaaaaaa-8888-0000-0000-000000000001', '2026-12-11 00:00+00', written);
$$;
create function pg_temp.day(label text) returns date language sql as $$
  select local_date from public.entries where id = md5(label)::uuid;
$$;
create function pg_temp.written(label text) returns timestamptz language sql as $$
  select written_at from public.entries where id = md5(label)::uuid;
$$;

select pg_temp.add('evening', '2026-12-10 17:00+00');
select pg_temp.add('future', '2026-12-11 01:00+00');
select pg_temp.add('too-old', '2026-11-10 23:00+00');
select pg_temp.add('29-days', '2026-11-12 12:00+00');
select pg_temp.add('none', null);

select is(pg_temp.day('evening'), date '2026-12-10', 'written last night, uploaded after 4 AM: dated last night');
select is(pg_temp.written('evening'), '2026-12-10 17:00+00'::timestamptz, '… and written_at is kept');
select is(pg_temp.written('future'), '2026-12-11 00:00+00'::timestamptz, 'a time in the future falls back to the arrival time');
select is(pg_temp.day('future'), date '2026-12-11', '… and its day');
select is(pg_temp.written('too-old'), '2026-12-11 00:00+00'::timestamptz, 'more than 30 days back falls back to the arrival time');
select is(pg_temp.day('29-days'), date '2026-11-12', '29 days back still counts');
select is(pg_temp.written('none'), '2026-12-11 00:00+00'::timestamptz, 'no written_at: the arrival time, as before');

-- The app may send written_at, but still not created_at.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "aaaaaaaa-8888-0000-0000-000000000001", "role": "authenticated"}', true);
insert into public.entries (written_at) values (now() - interval '2 days');
select is(
  (select local_date from public.entries where created_at = now()),
  public.journal_date(now() - interval '2 days', 'Asia/Kolkata'),
  'the app can date an entry two days back'
);
select throws_ok(
  $$ insert into public.entries (created_at) values (now() - interval '2 days') $$,
  '42501', null, 'but can''t set created_at'
);
reset role;

select is_empty($$ select id from public.entries where written_at is null $$, 'every entry has written_at, the old ones too');

select * from finish();
rollback;

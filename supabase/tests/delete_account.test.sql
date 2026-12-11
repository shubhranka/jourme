-- Delete account: the photo list the delete-account function works from, and that deleting the
-- auth user removes every row of the writer's data (and nobody else's). Run with
-- `npx supabase test db`; everything is rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

-- Every table that holds a writer's data goes when their auth user does --------------------------
select is_empty(
  $$select c.conrelid::regclass::text from pg_constraint c
    where c.confrelid = 'auth.users'::regclass and c.contype = 'f'
      and c.connamespace = 'public'::regnamespace and c.confdeltype <> 'c'$$,
  'every public foreign key to auth.users is on delete cascade'
);
select is_empty(
  $$select col.table_name::text from information_schema.columns col
    join information_schema.tables t on t.table_schema = col.table_schema and t.table_name = col.table_name
    where col.table_schema = 'public' and col.column_name = 'user_id' and t.table_type = 'BASE TABLE'
      and not exists (
        select 1 from pg_constraint c
        where c.conrelid = format('public.%I', col.table_name)::regclass and c.contype = 'f'
          and c.confrelid = 'auth.users'::regclass
      )$$,
  'every public table with a user_id references auth.users'
);

-- Two writers, A (deleted) and B (kept), with a bit of everything --------------------------------
insert into auth.users (id, email) values
  ('aaaaaaaa-7777-0000-0000-000000000001', 'delete-a@example.com'),
  ('aaaaaaaa-7777-0000-0000-000000000002', 'delete-b@example.com');

create function pg_temp.u(n int) returns uuid language sql immutable as $$
  select ('aaaaaaaa-7777-0000-0000-00000000000' || n)::uuid;
$$;

insert into public.profiles (id, display_name, native_language, learning_goal, timezone)
select pg_temp.u(n), 'Writer', 'Hindi', 'Sound natural', 'Asia/Kolkata' from generate_series(1, 2) as n;

create temp table ids (name text primary key, id uuid);
insert into ids values
  ('a1', gen_random_uuid()), ('a2', gen_random_uuid()), ('b1', gen_random_uuid());
insert into public.entries (id, user_id, status)
select id, case when name like 'a%' then pg_temp.u(1) else pg_temp.u(2) end, 'ready' from ids;

insert into public.entry_pages (entry_id, page_index, storage_path)
select i.id, p, (case when i.name like 'a%' then pg_temp.u(1) else pg_temp.u(2) end)::text || '/' || i.id || '/' || p || '.jpg'
from ids i, generate_series(0, 1) as p
where i.name in ('a1', 'b1');
insert into public.entry_pages (entry_id, page_index, storage_path)
select id, 0, pg_temp.u(1)::text || '/' || id || '/0.jpg' from ids where name = 'a2';

-- Photos: A has 3 (two entries), B has 2. Storage rows only; the files themselves are the
-- function's business.
insert into storage.objects (bucket_id, name) select 'pages', storage_path from public.entry_pages join ids on ids.id = entry_id;

insert into public.daily_prompts (user_id, local_date, prompt_id)
select pg_temp.u(n), '2026-12-11', (select min(id) from public.prompts) from generate_series(1, 2) as n;
insert into public.mistakes (user_id, entry_id, error_type, original, corrected)
select e.user_id, e.id, (select min(slug) from public.error_types), 'goed', 'went' from public.entries e join ids using (id);
insert into public.crutch_uses (user_id, entry_id, word, count)
select e.user_id, e.id, 'very', 2 from public.entries e join ids using (id);
insert into public.coach_runs (user_id, entry_id, local_date, model, ok)
select e.user_id, e.id, '2026-12-11', 'groq:test', true from public.entries e join ids using (id);
insert into public.nudges (user_id, local_date, token)
select pg_temp.u(n), '2026-12-11', 'ExponentPushToken[delete-' || n || ']' from generate_series(1, 2) as n;

-- account_photo_paths ---------------------------------------------------------------------------
select results_eq(
  $$select * from public.account_photo_paths(pg_temp.u(1))$$,
  $$select storage_path from public.entry_pages p join ids i on i.id = p.entry_id where i.name like 'a%' order by 1$$,
  'lists all of A''s photos, in name order'
);
select is((select count(*) from public.account_photo_paths(pg_temp.u(1), 2)), 2::bigint, 'a batch stops at the limit');
select is((select count(*) from public.account_photo_paths(pg_temp.u(2))), 2::bigint, 'B''s photos are B''s alone');
select is_empty(
  $$select * from public.account_photo_paths('aaaaaaaa-7777-0000-0000-000000000003')$$,
  'nothing for a writer with no photos'
);

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(1), 'role', 'authenticated')::text, true);
select throws_ok(
  $$select * from public.account_photo_paths(pg_temp.u(1))$$,
  '42501', null, 'the app can''t list photos this way, not even its own'
);
reset role;
set local role anon;
select throws_ok($$select * from public.account_photo_paths(pg_temp.u(1))$$, '42501', null, 'nor can anyone signed out');
reset role;

-- Deleting A's auth user (what auth.admin.deleteUser does) --------------------------------------
-- Storage rows are removed by the function through the Storage API first; do the same here.
set local storage.allow_delete_query = 'true';
delete from storage.objects where bucket_id = 'pages' and name like pg_temp.u(1)::text || '/%';
reset storage.allow_delete_query;
delete from auth.users where id = pg_temp.u(1);

create function pg_temp.rows_of(p_user uuid) returns table (tbl text, n bigint) language sql as $$
  select 'profiles', count(*) from public.profiles where id = p_user
  union all select 'entries', count(*) from public.entries where user_id = p_user
  union all select 'entry_pages', count(*) from public.entry_pages p
    where p.storage_path like p_user::text || '/%'
  union all select 'daily_prompts', count(*) from public.daily_prompts where user_id = p_user
  union all select 'mistakes', count(*) from public.mistakes where user_id = p_user
  union all select 'crutch_uses', count(*) from public.crutch_uses where user_id = p_user
  union all select 'coach_runs', count(*) from public.coach_runs where user_id = p_user
  union all select 'nudges', count(*) from public.nudges where user_id = p_user
  union all select 'identities', count(*) from auth.identities where user_id = p_user
  union all select 'sessions', count(*) from auth.sessions where user_id = p_user
$$;

select is_empty(
  $$select tbl from pg_temp.rows_of(pg_temp.u(1)) where n > 0$$,
  'nothing of A is left in any table'
);
select is_empty($$select * from public.account_photo_paths(pg_temp.u(1))$$, 'and no photo rows');
select results_eq(
  $$select tbl, n from pg_temp.rows_of(pg_temp.u(2)) where tbl not in ('identities', 'sessions')$$,
  $$values ('profiles', 1::bigint), ('entries', 1), ('entry_pages', 2), ('daily_prompts', 1),
    ('mistakes', 1), ('crutch_uses', 1), ('coach_runs', 1), ('nudges', 1)$$,
  'B keeps everything'
);
select is((select count(*) from public.account_photo_paths(pg_temp.u(2))), 2::bigint, 'B keeps their photos');

-- Entry numbers and streaks are per writer, so B's are untouched by construction; the prompts
-- shared by everyone stay.
select ok((select count(*) from public.prompts) > 0, 'the shared prompts stay');
select ok((select count(*) from public.error_types) > 0, 'the shared error types stay');

select * from finish();
rollback;

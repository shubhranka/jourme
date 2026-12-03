-- Progress and Journal read models. Run with `npx supabase test db`; everything is rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(37);

-- P: score weeks and crutch words. Q: the grammar tracker. R: month calendar and search.
-- S: a second account with almost nothing. O: On this day. All in UTC.
insert into auth.users (id, email) values
  ('aaaaaaaa-5555-0000-0000-000000000001', 'progress-p@example.com'),
  ('bbbbbbbb-5555-0000-0000-000000000002', 'progress-q@example.com'),
  ('cccccccc-5555-0000-0000-000000000003', 'progress-r@example.com'),
  ('dddddddd-5555-0000-0000-000000000004', 'progress-s@example.com'),
  ('eeeeeeee-5555-0000-0000-000000000005', 'progress-o@example.com');
insert into public.profiles (id, display_name, native_language, learning_goal, persona, timezone)
select id, 'Writer', 'Hindi', 'Sound natural', 'cheerleader', 'UTC' from auth.users where email like 'progress-%';

-- t = today's journal date, m = this week's Monday.
create temp table d as
select public.journal_date(now(), 'UTC') as t, public.journal_date(now(), 'UTC') - (extract(isodow from public.journal_date(now(), 'UTC'))::int - 1) as m;
grant select on d to authenticated;

-- P ------------------------------------------------------------------------------------------
insert into public.entries (id, user_id, status)
select ('a0000000-5555-0000-0000-00000000000' || n)::uuid, 'aaaaaaaa-5555-0000-0000-000000000001', s::public.entry_status
from (values (1, 'ready'), (2, 'ready'), (3, 'ready'), (4, 'ready'), (5, 'ready'), (6, 'ready'), (7, 'failed')) as v(n, s);
update public.entries e set local_date = d.m - v.days, native_score = v.score, just_listen = v.jl, mood = 'calm'
from d, (values
  (1, 0, 70, false),     -- this week
  (2, 0, 75, false),     -- this week
  (3, 7, 60, false),     -- last week
  (4, 49, 50, false),    -- the oldest of the 8 weeks
  (5, 56, 99, false),    -- before the 8 weeks
  (6, 0, null, true),    -- Just Listen: not scored
  (7, 7, 10, false)      -- failed after an earlier run: doesn't count
) as v(n, days, score, jl)
where e.id = ('a0000000-5555-0000-0000-00000000000' || v.n)::uuid;

insert into public.crutch_uses (user_id, entry_id, word, count, alternatives) values
  ('aaaaaaaa-5555-0000-0000-000000000001', 'a0000000-5555-0000-0000-000000000001', 'very', 3, '{really,so}'),
  ('aaaaaaaa-5555-0000-0000-000000000001', 'a0000000-5555-0000-0000-000000000003', 'very', 2, '{truly}'),
  ('aaaaaaaa-5555-0000-0000-000000000001', 'a0000000-5555-0000-0000-000000000003', 'good', 4, '{great,lovely}'),
  ('aaaaaaaa-5555-0000-0000-000000000001', 'a0000000-5555-0000-0000-000000000002', 'just', 2, '{only}'),
  ('aaaaaaaa-5555-0000-0000-000000000001', 'a0000000-5555-0000-0000-000000000002', 'nice', 1, '{lovely}'),
  ('aaaaaaaa-5555-0000-0000-000000000001', 'a0000000-5555-0000-0000-000000000004', 'then', 10, '{afterwards}');

-- Q: scored entries 0–5 days ago (the last 6), 20 and 40 days ago -------------------------------
insert into public.entries (id, user_id, status)
select ('b0000000-5555-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'bbbbbbbb-5555-0000-0000-000000000002', 'ready'
from unnest(array[0, 1, 2, 3, 4, 5, 20, 40]) as n;
update public.entries e set
  local_date = d.t - right(e.id::text, 2)::int,
  native_score = 60,
  mood = 'calm',
  correct_patterns = case right(e.id::text, 2)
    when '00' then '{past_tense}' when '01' then '{past_tense}' when '02' then '{past_tense}'
    when '03' then '{articles}' when '20' then '{articles}' else '{}' end::text[]
from d
where e.user_id = 'bbbbbbbb-5555-0000-0000-000000000002';

insert into public.mistakes (user_id, entry_id, error_type, original, corrected)
select 'bbbbbbbb-5555-0000-0000-000000000002', ('b0000000-5555-0000-0000-0000000000' || v.day)::uuid, v.type, 'x', 'y'
from (values
  ('20', 'past_tense'), ('20', 'past_tense'), ('40', 'past_tense'), ('40', 'past_tense'),
  ('00', 'articles'), ('01', 'articles'), ('01', 'articles'), ('20', 'articles'),
  ('00', 'possessive'),
  ('00', 'other')
) as v(day, type);

-- R: March 2025, plus entries around it --------------------------------------------------------
insert into public.entries (id, user_id, status, created_at)
select ('c0000000-5555-0000-0000-00000000000' || n)::uuid, 'cccccccc-5555-0000-0000-000000000003', s::public.entry_status, now() - make_interval(hours => h)
from (values (1, 'ready', 5), (2, 'ready', 3), (3, 'ready', 2), (4, 'ready', 1), (5, 'uploading', 1), (6, 'uploaded', 1), (7, 'uploaded', 1)) as v(n, s, h);
update public.entries e set local_date = v.day::date, transcript = v.text, mood = v.mood::public.mood, just_listen = v.jl
from (values
  (1, '2025-03-02', 'Today I cooked rajma chawal with my grandmother.', 'happy', false),
  (2, '2025-03-31', 'We went to a cooking class after work. It was very good.', 'calm', false),
  (3, '2025-03-31', repeat('Nothing about food here, only the rain. ', 10), 'stressed', false),
  (4, '2025-04-01', 'I miss my grandmother so much.', 'grateful', true),
  (5, '2025-03-05', null, null, false),   -- still uploading
  (6, '2025-02-28', null, null, false),   -- February
  (7, '2025-03-20', null, null, false)    -- saved, not read yet
) as v(n, day, text, mood, jl)
where e.id = ('c0000000-5555-0000-0000-00000000000' || v.n)::uuid;

-- S: one read entry in March 2025, and a long one.
insert into public.entries (id, user_id, status) values
  ('d0000000-5555-0000-0000-000000000001', 'dddddddd-5555-0000-0000-000000000004', 'ready'),
  ('d0000000-5555-0000-0000-000000000002', 'dddddddd-5555-0000-0000-000000000004', 'ready');
update public.entries set local_date = '2025-03-10', transcript = 'I cooked rajma too.', mood = 'happy' where id = 'd0000000-5555-0000-0000-000000000001';
update public.entries set local_date = '2025-03-11', mood = 'calm', transcript =
  'Yesterday was a long day at the office and I was very tired when I came home. My manager gave me a new project '
  || 'about the payment system and I am nervous about it. In the evening I forgot my umbrella at the station and walked '
  || 'home in the rain. My mother told me not to worry so much about work and to sleep early tonight.'
where id = 'd0000000-5555-0000-0000-000000000002';

-- O: a year ago, two years ago, a year ago but never read, and today.
insert into public.entries (id, user_id, status)
select ('e0000000-5555-0000-0000-00000000000' || n)::uuid, 'eeeeeeee-5555-0000-0000-000000000005', s::public.entry_status
from (values (1, 'ready'), (2, 'ready'), (3, 'uploaded'), (4, 'ready')) as v(n, s);
update public.entries e set local_date = (d.t - v.ago)::date, transcript = v.text, mood = v.mood::public.mood, created_at = now() - make_interval(mins => v.n)
from d, (values
  (1, interval '1 year', 'One year ago.', 'stressed'),
  (2, interval '2 years', 'Two years ago.', 'happy'),
  (3, interval '1 year', null, null),
  (4, interval '0 days', 'Today.', 'happy')
) as v(n, ago, text, mood)
where e.id = ('e0000000-5555-0000-0000-00000000000' || v.n)::uuid;
-- The unread one is the newest of that day; it still mustn't win.
update public.entries set created_at = now() where id = 'e0000000-5555-0000-0000-000000000003';

set local role authenticated;

-- Progress: weeks -------------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-5555-0000-0000-000000000001","role":"authenticated"}', true);

select is(jsonb_array_length(public.get_progress() -> 'weeks'), 8, 'progress has 8 weeks');
select is(
  public.get_progress() -> 'weeks' -> 7,
  (select jsonb_build_object('start', m, 'score', 73, 'entries', 2) from d),
  'this week: the rounded average of its scored entries (Just Listen and failed entries left out)'
);
select is(
  public.get_progress() -> 'weeks' -> 6,
  (select jsonb_build_object('start', m - 7, 'score', 60, 'entries', 1) from d),
  'last week'
);
select is(
  public.get_progress() -> 'weeks' -> 0,
  (select jsonb_build_object('start', m - 49, 'score', 50, 'entries', 1) from d),
  'the oldest week starts 7 weeks before this Monday'
);
select is(
  (select count(*)::int from jsonb_array_elements(public.get_progress() -> 'weeks') w where w -> 'score' = 'null'::jsonb and (w ->> 'entries')::int = 0),
  5,
  'weeks without scored entries have a null score'
);
select is((public.get_progress() ->> 'scored')::int, 5, 'scored counts every scored entry, also before the 8 weeks');
select is(public.get_progress() ->> 'today', (select t::text from d), 'progress says which day it counts from');

-- Progress: vocabulary vault ------------------------------------------------------------------------
select is(
  public.get_progress() -> 'crutch',
  '[{"word": "very", "uses": 5, "alternatives": ["really", "so"]},
    {"word": "good", "uses": 4, "alternatives": ["great", "lovely"]},
    {"word": "just", "uses": 2, "alternatives": ["only"]}]'::jsonb,
  'vault: top 3 crutch words of the last 30 days, with the latest alternatives'
);
select is(public.get_progress() -> 'tracker', '[]'::jsonb, 'no mistakes, no tracker rows');

-- Progress: tracker ----------------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-5555-0000-0000-000000000002","role":"authenticated"}', true);

select results_eq(
  $$ select x.slug, x.name, x.total, x.first_seen, x.last_30, x.last_14, x.prev_14, x.in_last_6, x.correct_in_last_6
     from jsonb_to_recordset(public.get_progress() -> 'tracker') as x(
       slug text, name text, total int, first_seen date, last_30 int, last_14 int, prev_14 int, in_last_6 int, correct_in_last_6 int) $$,
  $$ select * from (values
       ('articles', 'Articles (a / the)', 4, (select t - 20 from d), 4, 3, 1, 2, 1),
       ('past_tense', 'Past tense', 4, (select t - 40 from d), 2, 0, 2, 0, 3),
       ('possessive', 'Possessive ’s', 1, (select t from d), 1, 1, 0, 1, 0)
     ) as v(slug, name, total, first_seen, last_30, last_14, prev_14, in_last_6, correct_in_last_6) $$,
  'tracker: counts per error type (no "other"), most frequent in 30 days first'
);
select is(public.get_progress() -> 'crutch', '[]'::jsonb, 'no crutch words, empty vault');
select is((public.get_progress() ->> 'scored')::int, 8, 'Q has 8 scored entries');

-- An account with nothing scored.
select set_config('request.jwt.claims', '{"sub":"eeeeeeee-5555-0000-0000-000000000005","role":"authenticated"}', true);
select is((public.get_progress() ->> 'scored')::int, 0, 'no scored entries');
select is(
  (select count(*)::int from jsonb_array_elements(public.get_progress() -> 'weeks') w where w -> 'score' = 'null'::jsonb),
  8,
  'every week is empty'
);

-- Month calendar -----------------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"cccccccc-5555-0000-0000-000000000003","role":"authenticated"}', true);

select results_eq(
  $$ select id, local_date, status::text, mood::text, just_listen from public.get_month_entries('2025-03-15') $$,
  $$ values
       ('c0000000-5555-0000-0000-000000000001'::uuid, '2025-03-02'::date, 'ready', 'happy', false),
       ('c0000000-5555-0000-0000-000000000007'::uuid, '2025-03-20'::date, 'uploaded', null, false),
       ('c0000000-5555-0000-0000-000000000002'::uuid, '2025-03-31'::date, 'ready', 'calm', false),
       ('c0000000-5555-0000-0000-000000000003'::uuid, '2025-03-31'::date, 'ready', 'stressed', false) $$,
  'month: saved entries of that month, oldest first (no uploads in progress, no other months or users)'
);
select is((select count(*)::int from public.get_month_entries('2025-03-01')), 4, 'the first of the month finds the same month');
select is((select count(*)::int from public.get_month_entries('2025-03-31')), 4, 'so does the last');
select is(
  (select length(excerpt) from public.get_month_entries('2025-03-01') where id = 'c0000000-5555-0000-0000-000000000003'),
  200,
  'the excerpt is the first 200 characters'
);
select is(
  (select excerpt from public.get_month_entries('2025-03-01') where id = 'c0000000-5555-0000-0000-000000000007'),
  null,
  'an entry not read yet has no excerpt'
);

-- Search -------------------------------------------------------------------------------------------
select results_eq(
  $$ select id, total from public.search_entries('cook') $$,
  $$ values ('c0000000-5555-0000-0000-000000000002'::uuid, 2), ('c0000000-5555-0000-0000-000000000001'::uuid, 2) $$,
  'search: a prefix finds every form, newest first, with the total'
);
select results_eq(
  $$ select id from public.search_entries('Cooking') $$,
  $$ values ('c0000000-5555-0000-0000-000000000002'::uuid), ('c0000000-5555-0000-0000-000000000001'::uuid) $$,
  'search: stemming, any case'
);
select results_eq(
  $$ select id from public.search_entries('rajm') $$,
  $$ values ('c0000000-5555-0000-0000-000000000001'::uuid) $$,
  'search: a word still being typed matches, and another user''s entries don''t'
);
select results_eq(
  $$ select id from public.search_entries('grandmother, rajma!') $$,
  $$ values ('c0000000-5555-0000-0000-000000000001'::uuid) $$,
  'search: every word must match; punctuation is ignored'
);
select results_eq(
  $$ select id from public.search_entries('grandmother') $$,
  $$ values ('c0000000-5555-0000-0000-000000000004'::uuid), ('c0000000-5555-0000-0000-000000000001'::uuid) $$,
  'search: Just Listen entries are found too'
);
select is(
  (select snippet from public.search_entries('cook') where id = 'c0000000-5555-0000-0000-000000000001'),
  'Today I ' || chr(57344) || 'cooked' || chr(57345) || ' rajma chawal with my grandmother.',
  'search: a short page comes whole, with the match marked'
);
select is_empty($$ select * from public.search_entries('the and') $$, 'search: only stop words finds nothing');
select is_empty($$ select * from public.search_entries('') $$, 'search: an empty query finds nothing');
select is_empty($$ select * from public.search_entries(null) $$, 'search: a null query finds nothing');
select is_empty($$ select * from public.search_entries('!!! ...') $$, 'search: punctuation alone finds nothing');

select set_config('request.jwt.claims', '{"sub":"dddddddd-5555-0000-0000-000000000004","role":"authenticated"}', true);
select results_eq(
  $$ select id from public.search_entries('rajma') $$,
  $$ values ('d0000000-5555-0000-0000-000000000001'::uuid) $$,
  'search: each writer finds only their own entries'
);
select ok(
  (select snippet like '… %' and snippet like '% …' and position(chr(57344) || 'umbrella' || chr(57345) in snippet) > 0
   from public.search_entries('umbrella')),
  'search: a long page comes as a fragment around the match, with … where it was cut'
);

-- On this day ----------------------------------------------------------------------------------------
select is_empty($$ select * from public.get_on_this_day() $$, 'on this day: nothing from earlier years, no row');

select set_config('request.jwt.claims', '{"sub":"eeeeeeee-5555-0000-0000-000000000005","role":"authenticated"}', true);
select results_eq(
  $$ select id, mood::text, excerpt, today_mood::text from public.get_on_this_day() $$,
  $$ values ('e0000000-5555-0000-0000-000000000001'::uuid, 'stressed', 'One year ago.', 'happy') $$,
  'on this day: the latest earlier year with a read entry, and today''s mood'
);

select results_eq(
  $$ select public.is_anniversary(d::date, t::date) from (values
       ('2025-12-03', '2026-12-03'),  -- a year ago
       ('2026-12-03', '2026-12-03'),  -- today isn't an earlier year
       ('2025-12-04', '2026-12-03'),
       ('2024-02-29', '2025-02-28'),  -- leap day, shown on the 28th in a year without one
       ('2024-02-29', '2028-02-28'),  -- but not when the year has its own 29th
       ('2024-02-29', '2028-02-29')
     ) as v(d, t) $$,
  $$ values (true), (false), (false), (true), (false), (true) $$,
  'is_anniversary: same day in an earlier year, leap days on the 28th'
);

-- Signed out ------------------------------------------------------------------------------------------
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$ select public.get_progress() $$, '42501', null, 'anon can''t read progress');
select throws_ok($$ select * from public.search_entries('rajma') $$, '42501', null, 'anon can''t search');
select throws_ok($$ select * from public.get_month_entries('2025-03-01') $$, '42501', null, 'anon can''t read the calendar');

select * from finish();
rollback;

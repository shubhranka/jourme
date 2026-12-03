-- Read models for Progress (score trend, grammar tracker, vocabulary vault), the Journal (month
-- calendar, search, On this day) and Today's On-this-day card. They run as the signed-in user,
-- so row-level security applies on top of the user filters. Dates are journal dates (4 AM
-- rollover, in the writer's timezone).

-- Progress ------------------------------------------------------------------------------------

-- Everything the Progress tab shows, in one call:
--   today:   the journal date the windows below count back from
--   scored:  how many entries Coach has scored in all (coached, not Just Listen)
--   weeks:   the last 8 journal weeks (Monday to Sunday, oldest first): the average Native-like
--            score of the entries scored that week (null when none) and how many there were
--   tracker: per error type with logged mistakes (except "other"), the counts the app's tracker
--            rules need (mobile/src/lib/tracker.ts); windows count journal days back from today
--   crutch:  the 3 crutch words used most in the last 30 days, with the latest alternatives
create function public.get_progress()
returns jsonb
language sql
stable
set search_path = ''
as $$
  with t as (select public.user_today() as d),
  scored as (
    select e.id, e.local_date, e.native_score, e.correct_patterns,
      row_number() over (order by e.local_date desc, e.created_at desc) as rn
    from public.entries e
    where e.user_id = (select auth.uid()) and e.status = 'ready' and not e.just_listen and e.native_score is not null
  ),
  last6 as (select s.id, s.correct_patterns from scored s where s.rn <= 6),
  weeks as (
    select t.d - (extract(isodow from t.d)::int - 1) - 7 * w as start
    from t, generate_series(7, 0, -1) as w
  ),
  logged as (
    select m.error_type, m.entry_id, e.local_date
    from public.mistakes m join public.entries e on e.id = m.entry_id
    where m.user_id = (select auth.uid()) and m.error_type <> 'other'
  ),
  tracker as (
    select l.error_type as slug,
      count(*)::int as total,
      min(l.local_date) as first_seen,
      count(*) filter (where l.local_date > t.d - 30)::int as last_30,
      count(*) filter (where l.local_date > t.d - 14)::int as last_14,
      count(*) filter (where l.local_date <= t.d - 14 and l.local_date > t.d - 28)::int as prev_14,
      count(distinct l.entry_id) filter (where l.entry_id in (select x.id from last6 x))::int as in_last_6,
      (select count(*)::int from last6 x where l.error_type = any (x.correct_patterns)) as correct_in_last_6
    from logged l, t
    group by l.error_type, t.d
  ),
  crutch as (
    select c.word, sum(c.count)::int as uses
    from public.crutch_uses c join public.entries e on e.id = c.entry_id, t
    where c.user_id = (select auth.uid()) and e.local_date > t.d - 30
    group by c.word
    order by uses desc, c.word
    limit 3
  )
  select jsonb_build_object(
    'today', t.d,
    'scored', (select count(*)::int from scored),
    'weeks', (
      select jsonb_agg(jsonb_build_object(
        'start', w.start,
        'score', (select round(avg(s.native_score))::int from scored s where s.local_date between w.start and w.start + 6),
        'entries', (select count(*)::int from scored s where s.local_date between w.start and w.start + 6)
      ) order by w.start)
      from weeks w
    ),
    'tracker', coalesce((
      select jsonb_agg(jsonb_build_object(
        'slug', k.slug,
        'name', et.name,
        'total', k.total,
        'first_seen', k.first_seen,
        'last_30', k.last_30,
        'last_14', k.last_14,
        'prev_14', k.prev_14,
        'in_last_6', k.in_last_6,
        'correct_in_last_6', k.correct_in_last_6
      ) order by k.last_30 desc, k.total desc, k.slug)
      from tracker k join public.error_types et on et.slug = k.slug
    ), '[]'::jsonb),
    'crutch', coalesce((
      select jsonb_agg(jsonb_build_object(
        'word', c.word,
        'uses', c.uses,
        'alternatives', (
          select to_jsonb(u.alternatives)
          from public.crutch_uses u join public.entries e on e.id = u.entry_id
          where u.user_id = (select auth.uid()) and u.word = c.word
          order by e.local_date desc, u.created_at desc
          limit 1
        )
      ) order by c.uses desc, c.word)
      from crutch c
    ), '[]'::jsonb)
  )
  from t;
$$;

-- Journal -------------------------------------------------------------------------------------

-- The saved entries of the month that contains p_month, oldest first, for the mood calendar
-- (several entries on one day are possible). excerpt is the start of the transcript, if read.
create function public.get_month_entries(p_month date)
returns table (
  id uuid,
  entry_number int,
  local_date date,
  status public.entry_status,
  just_listen boolean,
  mood public.mood,
  excerpt text
)
language sql
stable
set search_path = ''
as $$
  with m as (select p_month - (extract(day from p_month)::int - 1) as first)
  select e.id, e.entry_number, e.local_date, e.status, e.just_listen, e.mood, left(e.transcript, 200)
  from public.entries e, m
  where e.user_id = (select auth.uid())
    and e.status <> 'uploading'
    and e.local_date >= m.first
    and e.local_date < (m.first + interval '1 month')::date
  order by e.local_date, e.created_at;
$$;

-- Full-text search over the writer's transcripts, newest first (at most 50; total counts every
-- match). Every word of the query matches as a prefix, so results come while the writer types,
-- and English stemming finds other forms ("cooking" finds "cooked"). The snippet marks matches
-- with U+E000 … U+E001, which can't appear in a transcript. Short pages come whole; longer ones
-- as up to two fragments around the matches, with "…" where text was cut.
create function public.search_entries(p_query text)
returns table (
  id uuid,
  entry_number int,
  local_date date,
  mood public.mood,
  just_listen boolean,
  snippet text,
  total int
)
language plpgsql
stable
set search_path = ''
as $$
#variable_conflict use_column
declare
  terms text;
  q tsquery;
begin
  select string_agg(quote_literal(w.word) || ':*', ' & ')
  into terms
  from (
    select m[1] as word
    from regexp_matches(left(coalesce(p_query, ''), 200), '[[:alnum:]]+', 'g') as m
    limit 8
  ) w;
  if terms is null then
    return;
  end if;
  q := to_tsquery('english', terms);
  if numnode(q) = 0 then -- only stop words ("the", "and")
    return;
  end if;

  return query
  select f.id, f.entry_number, f.local_date, f.mood, f.just_listen,
    case
      when f.words <= 24 then
        ts_headline('english', f.transcript, q, format('HighlightAll=true, StartSel=%s, StopSel=%s', chr(57344), chr(57345)))
      else
        case when left(p.plain, 12) = left(f.body, 12) then '' else '… ' end
          || h.snippet
          || case when right(p.plain, 12) = right(rtrim(f.body, '.,;:!?…'), 12) then '' else ' …' end
    end,
    f.total
  from (
    select e.id, e.entry_number, e.local_date, e.mood, e.just_listen, e.transcript, e.created_at,
      btrim(e.transcript) as body,
      array_length(regexp_split_to_array(btrim(e.transcript), '\s+'), 1) as words,
      (count(*) over ())::int as total
    from public.entries e
    where e.user_id = (select auth.uid()) and e.transcript is not null and e.search @@ q
    order by e.local_date desc, e.created_at desc
    limit 50
  ) f
  cross join lateral (
    select ts_headline('english', f.transcript, q, format(
      'StartSel=%s, StopSel=%s, MaxWords=24, MinWords=10, ShortWord=2, MaxFragments=2, FragmentDelimiter=" … "',
      chr(57344), chr(57345))) as snippet
  ) h
  cross join lateral (select btrim(replace(replace(h.snippet, chr(57344), ''), chr(57345), '')) as plain) p
  order by f.local_date desc, f.created_at desc;
end;
$$;

-- Whether d is the same calendar day as `today` in an earlier year. 29 February counts on the
-- 28th in years without one.
create function public.is_anniversary(d date, today date)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select d < today and (
    to_char(d, 'MM-DD') = to_char(today, 'MM-DD')
    or (to_char(d, 'MM-DD') = '02-29' and to_char(today, 'MM-DD') = '02-28' and to_char(today + 1, 'MM-DD') = '03-01')
  );
$$;

-- The latest read entry written on this day in an earlier year, with the mood Coach read today,
-- if any. No row when there is none.
create function public.get_on_this_day()
returns table (id uuid, local_date date, mood public.mood, excerpt text, today_mood public.mood)
language sql
stable
set search_path = ''
as $$
  with t as (select public.user_today() as d)
  select e.id, e.local_date, e.mood, left(e.transcript, 400),
    (select x.mood from public.entries x
      where x.user_id = (select auth.uid()) and x.local_date = t.d and x.status = 'ready' and x.mood is not null
      order by x.created_at desc
      limit 1)
  from public.entries e, t
  where e.user_id = (select auth.uid())
    and e.transcript is not null
    and public.is_anniversary(e.local_date, t.d)
  order by e.local_date desc, e.created_at desc
  limit 1;
$$;

revoke execute on function public.get_progress() from public, anon;
revoke execute on function public.get_month_entries(date) from public, anon;
revoke execute on function public.search_entries(text) from public, anon;
revoke execute on function public.get_on_this_day() from public, anon;
revoke execute on function public.is_anniversary(date, date) from public, anon;
grant execute on function public.get_progress() to authenticated;
grant execute on function public.is_anniversary(date, date) to authenticated;
grant execute on function public.get_month_entries(date) to authenticated;
grant execute on function public.search_entries(text) to authenticated;
grant execute on function public.get_on_this_day() to authenticated;

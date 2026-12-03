-- Fixing the transcript: when the coach misreads the handwriting, the writer corrects the text
-- and the entry is coached again from it, without the photos.

alter table public.entries
  -- The writer corrected the transcript: later runs coach from that text, not from the photos.
  add column transcript_edited boolean not null default false;

-- With p_transcript, claims a read entry (ready or failed) to coach it again from the writer's
-- text, which is stored right away so a failed run keeps it. Without, as before: an uploaded or
-- failed entry (or one stuck in processing). edited_transcript is the text to coach from, or null
-- to read the photos.
drop function public.coach_claim(uuid, uuid, text);
create function public.coach_claim(p_user_id uuid, p_entry_id uuid, p_model text, p_transcript text default null)
returns table (run_id bigint, just_listen boolean, edited_transcript text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  today date;
  ok_runs int;
  all_runs int;
  listen boolean;
  edited text;
  new_run bigint;
begin
  select public.journal_date(now(), p.timezone) into today from public.profiles p where p.id = p_user_id;
  if today is null then
    raise exception 'no_profile' using errcode = 'P0002';
  end if;

  select count(*) filter (where r.ok is not false), count(*) into ok_runs, all_runs
  from public.coach_runs r where r.user_id = p_user_id and r.local_date = today;
  if ok_runs >= 5 or all_runs >= 10 then
    raise exception 'daily_limit' using errcode = 'P0001';
  end if;

  if p_transcript is null then
    update public.entries e set status = 'processing', coach_error = null
    where e.id = p_entry_id
      and e.user_id = p_user_id
      and (e.status in ('uploaded', 'failed') or (e.status = 'processing' and e.updated_at < now() - interval '5 minutes'))
    returning e.just_listen, case when e.transcript_edited and not e.just_listen then e.transcript end into listen, edited;
  else
    -- Just Listen entries show no transcript, so there is nothing to fix.
    update public.entries e set
      status = 'processing',
      coach_error = null,
      transcript = p_transcript,
      uncertain_words = '{}',
      transcript_edited = true
    where e.id = p_entry_id
      and e.user_id = p_user_id
      and not e.just_listen
      and e.transcript is not null
      and (e.status in ('ready', 'failed') or (e.status = 'processing' and e.updated_at < now() - interval '5 minutes'))
    returning e.just_listen, e.transcript into listen, edited;
  end if;
  if not found then
    raise exception 'not_ready' using errcode = 'P0002';
  end if;

  insert into public.coach_runs (user_id, entry_id, local_date, model)
  values (p_user_id, p_entry_id, today, p_model)
  returning id into new_run;

  return query select new_run, listen, edited;
end;
$$;

-- Coaching an entry again: its own earlier mistakes and crutch words don't count as history
-- (they're replaced when the run saves). Otherwise a first-time mistake would be tagged "Seen
-- before" on the re-run.
drop function public.coach_context(uuid);
create function public.coach_context(p_user_id uuid, p_entry_id uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'name', p.display_name,
    'native_language', p.native_language,
    'learning_goal', p.learning_goal,
    'persona', p.persona,
    'recurring', coalesce((
      select jsonb_agg(jsonb_build_array(t.name, x.n) order by x.n desc)
      from (
        select m.error_type, count(*) as n from public.mistakes m
        where m.user_id = p_user_id and m.entry_id is distinct from p_entry_id and m.created_at > now() - interval '30 days'
        group by m.error_type order by n desc limit 5
      ) x join public.error_types t on t.slug = x.error_type
    ), '[]'::jsonb),
    'crutch_words', coalesce((
      select jsonb_agg(jsonb_build_array(x.word, x.n) order by x.n desc)
      from (
        select c.word, sum(c.count)::int as n from public.crutch_uses c
        where c.user_id = p_user_id and c.entry_id is distinct from p_entry_id and c.created_at > now() - interval '30 days'
        group by c.word order by n desc limit 5
      ) x
    ), '[]'::jsonb)
  )
  from public.profiles p where p.id = p_user_id;
$$;

drop function public.coach_error_history(uuid, text[]);
create function public.coach_error_history(p_user_id uuid, p_slugs text[], p_entry_id uuid default null)
returns table (slug text, total int, this_week int)
language sql
stable
security definer
set search_path = ''
as $$
  select s.slug,
    (select count(*)::int from public.mistakes m
      where m.user_id = p_user_id and m.error_type = s.slug and m.entry_id is distinct from p_entry_id),
    (select count(*)::int from public.mistakes m
      where m.user_id = p_user_id and m.error_type = s.slug and m.entry_id is distinct from p_entry_id
        and m.created_at > now() - interval '7 days')
  from unnest(p_slugs) as s(slug);
$$;

revoke execute on function public.coach_claim(uuid, uuid, text, text) from public, anon, authenticated;
revoke execute on function public.coach_context(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.coach_error_history(uuid, text[], uuid) from public, anon, authenticated;
grant execute on function public.coach_claim(uuid, uuid, text, text) to service_role;
grant execute on function public.coach_context(uuid, uuid) to service_role;
grant execute on function public.coach_error_history(uuid, text[], uuid) to service_role;

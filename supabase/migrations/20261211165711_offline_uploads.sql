-- Offline uploads (Phase 7). The app keeps scanned pages on the phone and uploads them when it
-- can, which may be hours or days after they were written. The entry row is only inserted when
-- the upload starts, so its journal day can't come from created_at any more: the app sends
-- written_at (when the writer pressed Done), and the insert trigger dates the entry from it.
--
-- A phone's clock can be wrong, so written_at only counts when it falls within the last 30 days
-- and isn't in the future; otherwise the insert time is used, as before. Either way the value
-- used is stored, so written_at always says what the journal day was computed from.

-- The default keeps it optional in the app's insert type; the trigger always settles it.
alter table public.entries add column written_at timestamptz default now();

grant insert (written_at) on public.entries to authenticated;

create or replace function public.entries_before_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  tz text;
begin
  select p.timezone into tz from public.profiles p where p.id = new.user_id;
  if tz is null then
    raise exception 'Finish onboarding before adding entries' using errcode = '23503';
  end if;
  if new.written_at is null or new.written_at > new.created_at or new.written_at < new.created_at - interval '30 days' then
    new.written_at := new.created_at;
  end if;
  new.local_date := public.journal_date(new.written_at, tz);
  return new;
end;
$$;

-- Entries from before this migration were dated from created_at (without touching updated_at).
alter table public.entries disable trigger entries_set_updated_at;
update public.entries set written_at = created_at;
alter table public.entries enable trigger entries_set_updated_at;
alter table public.entries alter column written_at set not null;

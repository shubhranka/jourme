-- Delete account and all data (Phase 7; the App Store requires it).
--
-- The delete-account function does the work with the service role: it removes the writer's page
-- photos through the Storage API (SQL may not delete storage objects: storage.protect_delete),
-- then deletes the auth user. Every table holding the writer's data references auth.users with
-- on delete cascade (profiles, entries → entry_pages / mistakes / crutch_uses, daily_prompts,
-- coach_runs, nudges), so that one delete removes the rest. The pgTAP test checks no table is
-- left out.

-- The writer's page photos ({user}/{entry}/{index}.jpg), a batch at a time: the function deletes
-- each batch before asking for the next, so it doesn't need an offset.
create function public.account_photo_paths(p_user_id uuid, p_limit int default 1000)
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select o.name
  from storage.objects o
  where o.bucket_id = 'pages'
    and o.name like p_user_id::text || '/%'
  order by o.name
  limit least(greatest(p_limit, 1), 1000);
$$;

revoke execute on function public.account_photo_paths(uuid, int) from public, anon, authenticated;
grant execute on function public.account_photo_paths(uuid, int) to service_role;

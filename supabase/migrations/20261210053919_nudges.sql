-- The daily nudge (Phase 6). Every 15 minutes pg_cron calls the send-nudges Edge Function, which
-- asks nudge_claim() who is due and sends each of them tonight's prompt through Expo's push
-- service. A writer is nudged at most once per journal day, and never after they've written.
--
-- The cron job reads the function's address and a secret API key from Vault. They differ per
-- environment, so they aren't in this migration; set them once per database:
--   select vault.create_secret('https://<ref>.supabase.co', 'project_url');
--   select vault.create_secret('sb_secret_…', 'secret_key');
-- Without them the job does nothing.

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- Profiles ------------------------------------------------------------------------------------

-- Off: no nudges, but the chosen time is kept for when it's turned back on.
alter table public.profiles add column nudge_enabled boolean not null default true;
grant update (nudge_enabled) on public.profiles to authenticated;

-- One device token per account: the last device that registered. Written only through
-- set_push_token() / clear_push_token(), so a token can never sit on two accounts.
revoke update (expo_push_token) on public.profiles from authenticated;
alter table public.profiles add constraint profiles_expo_push_token_format
  check (expo_push_token ~ '^Expo(nent)?PushToken\[[^]]+\]$' and char_length(expo_push_token) <= 255);
create unique index profiles_expo_push_token_key on public.profiles (expo_push_token);

-- Called by the app whenever it has this device's token. If another account used this device
-- before, it stops getting nudges here.
create function public.set_push_token(p_token text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  if p_token is null or p_token !~ '^Expo(nent)?PushToken\[[^]]+\]$' or char_length(p_token) > 255 then
    raise exception 'Not an Expo push token' using errcode = '22023';
  end if;

  update public.profiles p set expo_push_token = null where p.expo_push_token = p_token and p.id <> uid;
  update public.profiles p set expo_push_token = p_token where p.id = uid and p.expo_push_token is distinct from p_token;
  if not exists (select 1 from public.profiles p where p.id = uid) then
    raise exception 'no_profile' using errcode = 'P0002';
  end if;
end;
$$;

-- Called by the app before signing out. Clears the token only if it is still this device's, so
-- signing out on an old phone doesn't stop nudges on the new one.
create function public.clear_push_token(p_token text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.profiles p set expo_push_token = null where p.id = (select auth.uid()) and p.expo_push_token = p_token;
$$;

revoke execute on function public.set_push_token(text) from public, anon;
revoke execute on function public.clear_push_token(text) from public, anon;
grant execute on function public.set_push_token(text) to authenticated;
grant execute on function public.clear_push_token(text) to authenticated;

-- The send log -------------------------------------------------------------------------------

-- One row per writer per journal day that a nudge was claimed for.
--   sending: claimed by a run that is sending it now (never re-sent, even if that run died)
--   sent:    Expo accepted it (ticket_id); receipt says later whether it reached the phone
--   failed:  Expo refused it, or the request failed (error); retried while still due, 3 tries
create table public.nudges (
  user_id uuid not null references auth.users (id) on delete cascade,
  local_date date not null,
  status text not null default 'sending' check (status in ('sending', 'sent', 'failed')),
  attempts int not null default 1,
  token text not null, -- where it went, so a "not registered" reply clears only that token
  ticket_id text,
  error text,
  receipt text, -- null until checked, then 'ok' or Expo's error code
  claimed_at timestamptz not null default now(),
  primary key (user_id, local_date)
);
create index nudges_receipts_idx on public.nudges (claimed_at) where status = 'sent' and receipt is null;

alter table public.nudges enable row level security; -- no policies: service role only
revoke all on public.nudges from anon, authenticated;

-- For the send-nudges function (service role only) -------------------------------------------

-- Everyone due at p_now: nudge on, a device registered, their nudge time came in the last 30
-- minutes of their own clock, nothing written yet for this journal day, and not nudged for it
-- yet (or the earlier try failed). Claims them, so overlapping runs can't both send, and gives
-- each one tonight's prompt: the one Today shows, assigned now if the app hasn't yet.
--
-- The nudge for journal day D is at nudge_time on D, or on D + 1 for times before 4 AM (the
-- journal day's rollover), so a 00:30 nudge reminds about the evening before. A writer who signed
-- up after tonight's nudge time is first nudged tomorrow. expires_at is the end of the journal
-- day: after that the reminder is stale, so Expo drops it if the phone was off.
create function public.nudge_claim(p_now timestamptz default now(), p_limit int default 1000)
returns table (user_id uuid, local_date date, token text, prompt text, expires_at timestamptz)
language sql
volatile
security definer
set search_path = ''
as $$
  with candidates as (
    select p.id, p.timezone, p.expo_push_token as token, p.created_at,
      (p_now at time zone p.timezone) as local_now,
      public.journal_date(p_now, p.timezone) as day,
      p.nudge_time
    from public.profiles p
    where p.nudge_enabled and p.expo_push_token is not null
  ),
  timed as (
    select c.*, (c.day + case when c.nudge_time < time '04:00' then 1 else 0 end) + c.nudge_time as moment
    from candidates c
  ),
  due as (
    select t.id, t.day, t.token, t.timezone from timed t
    where t.local_now >= t.moment
      and t.local_now < t.moment + interval '30 minutes'
      and (t.moment at time zone t.timezone) > t.created_at
      and not exists (
        select 1 from public.entries e where e.user_id = t.id and e.local_date = t.day and e.status <> 'uploading')
      and not exists (
        select 1 from public.nudges n where n.user_id = t.id and n.local_date = t.day and not (n.status = 'failed' and n.attempts < 3))
    order by t.moment
    limit p_limit
  ),
  claimed as (
    insert into public.nudges as n (user_id, local_date, token, claimed_at)
    select d.id, d.day, d.token, p_now from due d
    on conflict on constraint nudges_pkey do update
      set status = 'sending', attempts = n.attempts + 1, token = excluded.token,
          ticket_id = null, error = null, receipt = null, claimed_at = p_now
      where n.status = 'failed' and n.attempts < 3
    returning n.user_id, n.local_date, n.token
  ),
  assigned as (
    insert into public.daily_prompts (user_id, local_date, prompt_id)
    select c.user_id, c.local_date, public.pick_prompt(c.user_id, null) from claimed c
    on conflict on constraint daily_prompts_pkey do nothing
    returning daily_prompts.user_id, daily_prompts.local_date, daily_prompts.prompt_id
  )
  select c.user_id, c.local_date, c.token, pr.text,
    ((c.local_date + 1) + time '04:00') at time zone d.timezone
  from claimed c
  join due d on d.id = c.user_id
  left join assigned a on a.user_id = c.user_id and a.local_date = c.local_date
  left join public.daily_prompts dp on dp.user_id = c.user_id and dp.local_date = c.local_date
  left join public.prompts pr on pr.id = coalesce(a.prompt_id, dp.prompt_id);
$$;

-- What Expo said about each claimed nudge: p_results = [{user_id, local_date, ticket_id} or
-- {user_id, local_date, error}]. DeviceNotRegistered means the app is gone from that phone (or
-- its token changed), so the token is cleared.
create function public.nudge_record(p_results jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  with r as (
    select * from jsonb_to_recordset(p_results) as r(user_id uuid, local_date date, ticket_id text, error text)
  ),
  updated as (
    update public.nudges n
    set status = case when r.ticket_id is not null then 'sent' else 'failed' end,
        ticket_id = r.ticket_id,
        error = case when r.ticket_id is null then coalesce(r.error, 'unknown') end
    from r
    where n.user_id = r.user_id and n.local_date = r.local_date and n.status = 'sending'
    returning n.user_id, n.token, n.error
  )
  update public.profiles p set expo_push_token = null
  from updated u
  where u.error = 'DeviceNotRegistered' and p.id = u.user_id and p.expo_push_token = u.token;
$$;

-- Tickets whose receipts are ready: Expo has them 15 minutes after sending, for 24 hours.
create function public.nudge_receipts_due(p_now timestamptz default now(), p_limit int default 1000)
returns table (ticket_id text)
language sql
stable
security definer
set search_path = ''
as $$
  select n.ticket_id from public.nudges n
  where n.status = 'sent' and n.receipt is null
    and n.claimed_at <= p_now - interval '15 minutes'
    and n.claimed_at > p_now - interval '23 hours'
  order by n.claimed_at
  limit p_limit;
$$;

-- p_receipts = [{ticket_id, error}] with error null when it was delivered.
create function public.nudge_record_receipts(p_receipts jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  with r as (
    select * from jsonb_to_recordset(p_receipts) as r(ticket_id text, error text)
  ),
  updated as (
    update public.nudges n set receipt = coalesce(r.error, 'ok')
    from r
    where n.ticket_id = r.ticket_id and n.status = 'sent' and n.receipt is null
    returning n.user_id, n.token, n.receipt
  )
  update public.profiles p set expo_push_token = null
  from updated u
  where u.receipt = 'DeviceNotRegistered' and p.id = u.user_id and p.expo_push_token = u.token;
$$;

revoke execute on function public.nudge_claim(timestamptz, int) from public, anon, authenticated;
revoke execute on function public.nudge_record(jsonb) from public, anon, authenticated;
revoke execute on function public.nudge_receipts_due(timestamptz, int) from public, anon, authenticated;
revoke execute on function public.nudge_record_receipts(jsonb) from public, anon, authenticated;
grant execute on function public.nudge_claim(timestamptz, int) to service_role;
grant execute on function public.nudge_record(jsonb) to service_role;
grant execute on function public.nudge_receipts_due(timestamptz, int) to service_role;
grant execute on function public.nudge_record_receipts(jsonb) to service_role;

-- The schedule -------------------------------------------------------------------------------

-- Calls send-nudges with the secret key from Vault. Returns pg_net's request id (the reply lands
-- in net._http_response), or null when the Vault secrets aren't set.
create function public.invoke_send_nudges()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  base_url text;
  api_key text;
begin
  select s.decrypted_secret into base_url from vault.decrypted_secrets s where s.name = 'project_url';
  select s.decrypted_secret into api_key from vault.decrypted_secrets s where s.name = 'secret_key';
  if base_url is null or api_key is null then
    raise warning 'send-nudges skipped: set the project_url and secret_key secrets in Vault';
    return null;
  end if;
  return net.http_post(
    url := rtrim(base_url, '/') || '/functions/v1/send-nudges',
    headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', api_key),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
end;
$$;

revoke execute on function public.invoke_send_nudges() from public, anon, authenticated;

-- Every quarter hour, so every nudge time (on the half hour) in every timezone (offsets are
-- whole quarter hours) is hit on time.
select cron.schedule('send-nudges', '*/15 * * * *', 'select public.invoke_send_nudges()');
-- The log is only for debugging and the receipts.
select cron.schedule('prune-nudges', '17 3 * * *', $$delete from public.nudges where local_date < current_date - 60$$);

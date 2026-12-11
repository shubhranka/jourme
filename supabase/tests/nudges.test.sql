-- The daily nudge: who is due, claiming, results, receipts, device tokens. Run with
-- `npx supabase test db`; everything is rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(46);

-- Most checks run at 16:00 UTC on 10 December 2026: 21:30 in Kolkata (+5:30), 21:45 in
-- Kathmandu (+5:45). Accounts made on 1 December unless the case needs otherwise.
insert into auth.users (id, email)
select ('aaaaaaaa-6666-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'nudge-' || n || '@example.com'
from generate_series(1, 16) as n;

create function pg_temp.u(n int) returns uuid language sql immutable as $$
  select ('aaaaaaaa-6666-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid;
$$;

insert into public.profiles (id, display_name, native_language, learning_goal, timezone, nudge_time, nudge_enabled, expo_push_token, created_at)
select pg_temp.u(v.n), 'Writer', 'Hindi', 'Sound natural', v.tz, v.at::time, v.enabled,
  case when v.token then 'ExponentPushToken[nudge-' || v.n || ']' end, v.created::timestamptz
from (values
  (1, 'Asia/Kolkata', '21:30', true, true, '2026-12-01'),      -- due now, prompt already assigned
  (2, 'Asia/Kathmandu', '21:30', true, true, '2026-12-01'),    -- due 15 minutes ago
  (3, 'Asia/Kolkata', '21:00', true, true, '2026-12-01'),      -- 30 minutes ago: missed
  (4, 'Asia/Kolkata', '22:00', true, true, '2026-12-01'),      -- not yet
  (5, 'Asia/Kolkata', '21:30', false, true, '2026-12-01'),     -- nudge off
  (6, 'Asia/Kolkata', '21:30', true, false, '2026-12-01'),     -- no device
  (7, 'Asia/Kolkata', '21:30', true, true, '2026-12-01'),      -- wrote tonight
  (8, 'Asia/Kolkata', '21:30', true, true, '2026-12-01'),      -- tonight's pages still uploading
  (9, 'Asia/Kolkata', '21:30', true, true, '2026-12-01'),      -- wrote yesterday only
  (10, 'Asia/Kolkata', '21:30', true, true, '2026-12-10 16:05+00'), -- signed up after tonight's nudge time
  (11, 'America/New_York', '00:30', true, true, '2026-12-01'), -- after midnight: for the evening before
  (12, 'America/New_York', '00:30', true, true, '2026-12-01'), -- ... and wrote that evening
  (13, 'UTC', '12:00', true, false, '2026-12-01'),             -- token tests
  (14, 'UTC', '12:00', true, false, '2026-12-01'),
  (15, 'Asia/Kolkata', '21:30', true, true, '2026-12-01'),     -- fails three times
  (16, 'Asia/Kolkata', '21:30', true, true, '2026-12-01')      -- token replaced while sending
) as v(n, tz, at, enabled, token, created);

insert into public.entries (user_id, status) values
  (pg_temp.u(7), 'uploaded'), (pg_temp.u(8), 'uploading'), (pg_temp.u(9), 'ready'), (pg_temp.u(12), 'ready');
update public.entries e set local_date = case when e.user_id = pg_temp.u(9) then date '2026-12-09' else date '2026-12-10' end
where e.user_id in (pg_temp.u(7), pg_temp.u(8), pg_temp.u(9), pg_temp.u(12));

insert into public.daily_prompts (user_id, local_date, prompt_id)
values (pg_temp.u(1), '2026-12-10', (select min(id) from public.prompts));

create temp table claim_a as select * from public.nudge_claim('2026-12-10 16:00+00');
create temp table mine as select pg_temp.u(n) as id from generate_series(1, 16) as n;

-- Who is due ----------------------------------------------------------------------------------
select results_eq(
  $$select c.user_id from claim_a c join mine m on m.id = c.user_id order by 1$$,
  $$select pg_temp.u(n) from unnest(array[1, 2, 8, 9, 15, 16]) as n order by 1$$,
  'due: at the time, 15 minutes after, uploading only, wrote yesterday; not missed, early, off, no device, written, new'
);
select is((select local_date from claim_a where user_id = pg_temp.u(1)), date '2026-12-10', 'claim is for tonight''s journal day');
select is((select token from claim_a where user_id = pg_temp.u(1)), 'ExponentPushToken[nudge-1]', 'claim carries the device token');
select is((select expires_at from claim_a where user_id = pg_temp.u(1)), '2026-12-10 22:30+00'::timestamptz, 'expires at 4 AM local, when the journal day ends');
select is(
  (select prompt from claim_a where user_id = pg_temp.u(1)),
  (select text from public.prompts where id = (select min(id) from public.prompts)),
  'sends the prompt already assigned for tonight'
);
select isnt((select prompt from claim_a where user_id = pg_temp.u(2)), null, 'assigns a prompt when there was none');
select is(
  (select prompt from claim_a where user_id = pg_temp.u(2)),
  (select p.text from public.daily_prompts dp join public.prompts p on p.id = dp.prompt_id
   where dp.user_id = pg_temp.u(2) and dp.local_date = '2026-12-10'),
  '... and it is the one Today will show'
);
select is(
  (select array_agg(distinct status) from public.nudges where user_id in (select id from mine)),
  array['sending'],
  'claimed nudges are marked sending'
);

select is((select count(*)::int from public.nudge_claim('2026-12-10 16:00+00') c join mine m on m.id = c.user_id), 0, 'a second run at the same time claims nobody');
select is((select count(*)::int from public.nudge_claim('2026-12-10 16:15+00') c join mine m on m.id = c.user_id), 0, 'nor a later run while the first is still sending');

select is(
  (select count(*)::int from public.nudge_claim('2026-12-10 16:15+00') where user_id = pg_temp.u(10)),
  0,
  'not nudged on the evening they signed up after the nudge time'
);
select is(
  (select array_agg(user_id order by user_id) from public.nudge_claim('2026-12-11 05:30+00') where user_id in (pg_temp.u(11), pg_temp.u(12))),
  array[pg_temp.u(11)],
  '00:30 in New York reminds about the evening before, unless written'
);
select is(
  (select local_date from public.nudges where user_id = pg_temp.u(11)),
  date '2026-12-10',
  'the after-midnight nudge is logged for the evening before'
);

-- Results -------------------------------------------------------------------------------------
-- 16's device registered a new token between the claim and the result.
update public.profiles set expo_push_token = 'ExponentPushToken[nudge-16-new]' where id = pg_temp.u(16);

select public.nudge_record(jsonb_build_array(
  jsonb_build_object('user_id', pg_temp.u(1), 'local_date', '2026-12-10', 'ticket_id', 'ticket-1'),
  jsonb_build_object('user_id', pg_temp.u(2), 'local_date', '2026-12-10', 'error', 'DeviceNotRegistered'),
  jsonb_build_object('user_id', pg_temp.u(9), 'local_date', '2026-12-10', 'error', 'MessageRateExceeded'),
  jsonb_build_object('user_id', pg_temp.u(15), 'local_date', '2026-12-10', 'error', 'request_failed'),
  jsonb_build_object('user_id', pg_temp.u(16), 'local_date', '2026-12-10', 'error', 'DeviceNotRegistered'),
  jsonb_build_object('user_id', pg_temp.u(8), 'local_date', '2026-12-10', 'ticket_id', 'ticket-8')
));

select is((select status || ':' || ticket_id from public.nudges where user_id = pg_temp.u(1)), 'sent:ticket-1', 'accepted: sent, with the ticket');
select is((select status || ':' || error from public.nudges where user_id = pg_temp.u(9)), 'failed:MessageRateExceeded', 'refused: failed, with the error');
select is((select expo_push_token from public.profiles where id = pg_temp.u(2)), null, 'DeviceNotRegistered clears the token');
select is((select expo_push_token from public.profiles where id = pg_temp.u(16)), 'ExponentPushToken[nudge-16-new]', '... but not a newer token');

create temp table claim_b as select * from public.nudge_claim('2026-12-10 16:15+00') c where c.user_id in (select id from mine);
select results_eq(
  'select user_id from claim_b order by 1',
  $$select pg_temp.u(n) from unnest(array[9, 15, 16]) as n order by 1$$,
  'failed nudges are retried while still due (16 with its new token); sent ones are not'
);
select is((select attempts from public.nudges where user_id = pg_temp.u(9)), 2, 'a retry counts as an attempt');
select is(
  (select prompt from claim_b where user_id = pg_temp.u(9)),
  (select prompt from claim_a where user_id = pg_temp.u(9)),
  'a retry sends the same prompt'
);

select public.nudge_record(jsonb_build_array(jsonb_build_object('user_id', pg_temp.u(15), 'local_date', '2026-12-10', 'error', 'request_failed')));
select is((select count(*)::int from public.nudge_claim('2026-12-10 16:20+00') where user_id = pg_temp.u(15)), 1, 'third try');
select public.nudge_record(jsonb_build_array(jsonb_build_object('user_id', pg_temp.u(15), 'local_date', '2026-12-10', 'error', 'request_failed')));
select is((select count(*)::int from public.nudge_claim('2026-12-10 16:25+00') where user_id = pg_temp.u(15)), 0, 'no fourth');
select public.nudge_record(jsonb_build_array(jsonb_build_object('user_id', pg_temp.u(9), 'local_date', '2026-12-10', 'error', 'MessageRateExceeded')));
select is((select count(*)::int from public.nudge_claim('2026-12-10 16:30+00') where user_id = pg_temp.u(9)), 0, 'no retry once the 30 minutes are over');

select is(
  (select count(*)::int from public.nudge_claim('2026-12-11 16:00+00') c where c.user_id = pg_temp.u(1)),
  1,
  'the next evening is a new nudge'
);

-- Receipts ------------------------------------------------------------------------------------
select is((select count(*)::int from public.nudge_receipts_due('2026-12-10 16:10+00') where ticket_id in ('ticket-1', 'ticket-8')), 0, 'no receipts before 15 minutes');
select results_eq(
  $$select ticket_id from public.nudge_receipts_due('2026-12-10 16:16+00') where ticket_id in ('ticket-1', 'ticket-8') order by 1$$,
  array['ticket-1', 'ticket-8'],
  'receipts due after 15 minutes'
);
select is((select count(*)::int from public.nudge_receipts_due('2026-12-11 15:30+00') where ticket_id in ('ticket-1', 'ticket-8')), 0, 'not after 23 hours (Expo keeps them for 24)');

select public.nudge_record_receipts(jsonb_build_array(
  jsonb_build_object('ticket_id', 'ticket-1', 'error', null),
  jsonb_build_object('ticket_id', 'ticket-8', 'error', 'DeviceNotRegistered')
));
select is((select receipt from public.nudges where user_id = pg_temp.u(1) and local_date = '2026-12-10'), 'ok', 'delivered receipt: ok');
select is((select expo_push_token from public.profiles where id = pg_temp.u(1)), 'ExponentPushToken[nudge-1]', 'a delivered nudge keeps the token');
select is((select expo_push_token from public.profiles where id = pg_temp.u(8)), null, 'a DeviceNotRegistered receipt clears the token');
select is((select count(*)::int from public.nudge_receipts_due('2026-12-10 16:16+00') where ticket_id in ('ticket-1', 'ticket-8')), 0, 'checked receipts are not due again');

-- Device tokens, from the app -----------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-6666-0000-0000-000000000013","role":"authenticated"}', true);
select lives_ok($$select public.set_push_token('ExponentPushToken[shared-phone]')$$, 'a writer registers their device');
select throws_ok($$select public.set_push_token('not-a-token')$$, '22023', null, 'only Expo push tokens');
select throws_ok($$update public.profiles set expo_push_token = 'ExponentPushToken[x]' where id = auth.uid()$$, '42501', null, 'the token column is not writable directly');
select lives_ok($$update public.profiles set nudge_enabled = false where id = auth.uid()$$, 'nudge on/off is writable');
select throws_ok($$select * from public.nudge_claim()$$, '42501', null, 'the app cannot claim nudges');
select throws_ok($$select * from public.nudges$$, '42501', null, 'nor read the send log');
select throws_ok($$select public.invoke_send_nudges()$$, '42501', null, 'nor trigger a run');

select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-6666-0000-0000-000000000014","role":"authenticated"}', true);
select lives_ok($$select public.set_push_token('ExponentPushToken[shared-phone]')$$, 'another account signs in on the same phone');
select public.clear_push_token('ExponentPushToken[some-other-phone]');
reset role;
select is((select expo_push_token from public.profiles where id = pg_temp.u(13)), null, 'the phone''s earlier account loses the token');
select is((select expo_push_token from public.profiles where id = pg_temp.u(14)), 'ExponentPushToken[shared-phone]', 'clearing another phone''s token keeps this one');
select is((select nudge_enabled from public.profiles where id = pg_temp.u(13)), false, 'nudge turned off');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-6666-0000-0000-000000000014","role":"authenticated"}', true);
select public.clear_push_token('ExponentPushToken[shared-phone]');
reset role;
select is((select expo_push_token from public.profiles where id = pg_temp.u(14)), null, 'signing out clears this phone''s token');

set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select public.set_push_token('ExponentPushToken[x]')$$, '42501', null, 'signed out: no token registration');
reset role;

-- The schedule --------------------------------------------------------------------------------
select is((select schedule from cron.job where jobname = 'send-nudges'), '*/15 * * * *', 'send-nudges runs every 15 minutes');
delete from vault.secrets where name in ('project_url', 'secret_key');
select is(public.invoke_send_nudges(), null, 'without the Vault secrets the run does nothing');

select * from finish();
rollback;

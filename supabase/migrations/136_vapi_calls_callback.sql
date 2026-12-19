-- 136_vapi_calls_callback.sql
-- ─── A callback promised on a phone call is recorded on the call (v1.96.4) ───
--
-- Judy, 2026-12-16: Lisa rang, it was a bad time, Lisa asked when would be
-- better and Judy said "maybe 2 o'clock". Nothing wrote that down. No call was
-- made at 2, the generic follow-up text went out the next day, and she hired
-- another plumber. Jake, 2026-12-18: "fix that asap".
--
-- api/_lib/callback.js reads a finished call for a callback asked for or
-- promised. api/_lib/callback-queue.js then either queues Lisa's own call for
-- that time (call_queue, queued_by 'callback') or sends Jake one Telegram.
-- These columns are the record of it, on the call it happened on:
--
--   callback_asked_at   when the callback was noticed. Also the claim: the
--                       webhook sets it only where it is null, so the same
--                       report delivered twice schedules one call and sends
--                       one message. Null = no callback on this call.
--   callback_due        the time they asked for, when one could be read from
--                       the words. Null = none given ("call me back").
--   callback_note       the words that decided it (theirs, or Lisa's promise).
--   callback_queue_id   the call_queue row that returns it. Null = Lisa is not
--                       making it herself (they called us, no usable time,
--                       outside calling hours), so it was sent to Jake.
--
-- No RLS change. vapi_calls is service-role write and admin read (migration
-- 067); new columns are covered by the existing policy.

begin;

alter table public.vapi_calls
  add column if not exists callback_asked_at timestamptz,
  add column if not exists callback_due      timestamptz,
  add column if not exists callback_note     text,
  add column if not exists callback_queue_id bigint;

comment on column public.vapi_calls.callback_asked_at is
  'When a callback asked for or promised on this call was noticed (v1.96.4). Null = none.';
comment on column public.vapi_calls.callback_due is
  'The time the customer asked to be called back, when one was said (v1.96.4).';
comment on column public.vapi_calls.callback_note is
  'The words that decided a callback was owed (v1.96.4).';
comment on column public.vapi_calls.callback_queue_id is
  'call_queue row that returns the callback. Null = Jake was told instead (v1.96.4).';

notify pgrst, 'reload schema';

commit;

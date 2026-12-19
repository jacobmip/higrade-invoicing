-- 135_yelp_followup_stopped.sql
-- ─── A Yelp customer who said no gets no nudge and no call (v1.96.3) ────────
--
-- Jake, 2026-12-18: "if a customer says they found another plumber or cancel,
-- the automatic follow up doesn't go thru. I don't want to annoy people after
-- they've already rejected our services."
--
-- The Yelp follow-up (AI-OS scripts/yelp_followup.py) nudges any thread where
-- Lisa spoke last, two minutes later, then calls. A customer who answers
-- Lisa's first reply with "found someone else, thanks" gets her "no problem",
-- which makes Lisa the last speaker again, so the nudge and the call followed.
--
--   followup_stopped_at    when the automatic follow-up was ended for good.
--                          Null = the nudge and call may still happen.
--   followup_stop_reason   why. 'customer_declined' = their own words said no
--                          (api/_lib/said-no.js), stamped by the yelp_bump op
--                          (api/_lib/yelp-followup-stop.js) the first time a
--                          nudge comes due.
--
-- The follow-up script lists only threads where followup_stopped_at is null.
-- Lisa still answers anything they write; this ends the chasing, not the
-- conversation. Not backfilled: threads older than 72 hours are never nudged.
--
-- No RLS change. Writes are service-role only, as for migration 118's columns;
-- the admin read policy (121) covers new columns on its own.

begin;

alter table public.yelp_threads
  add column if not exists followup_stopped_at  timestamptz,
  add column if not exists followup_stop_reason text;

comment on column public.yelp_threads.followup_stopped_at is
  'When the automatic nudge and call were ended for this thread (v1.96.3). Null = still allowed.';
comment on column public.yelp_threads.followup_stop_reason is
  'Why the follow-up ended, e.g. customer_declined (v1.96.3).';

notify pgrst, 'reload schema';

commit;

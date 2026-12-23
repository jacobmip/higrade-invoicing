-- 137_sms_scheduled_kind.sql
--
-- A text Jake schedules himself is not a drip, and must not be cancelled by
-- the drip's own stop rules.
--
-- sms_drip_queue was built for one job (migration 101): the 2nd and 3rd
-- follow-ups after an outbound Lisa call that ended with no estimate. Those
-- SHOULD stop the moment the customer replies, which is what
-- api/_lib/sms.js stopDrip() does -- it clears every unsent row for that
-- number.
--
-- v1.99.0 reuses this table for a second job: "send this text at 8am", which
-- Jake asks for in the app chat and approves the wording of up front. That one
-- must still go out if the customer happens to text in first. A receipt link
-- he asked for at 8 is not cancelled by the customer saying "thanks" at 7.
--
-- So: kind 'drip' (everything that existed before, hence the default and the
-- backfill) stops on reply. kind 'scheduled' does not -- only Jake cancels it.
--
-- scheduled_by records who asked, so a scheduled row can be told apart from a
-- machine-made one in the queue and named back to him when he asks what is
-- waiting to go out.

begin;

alter table public.sms_drip_queue
  add column if not exists kind text not null default 'drip',
  add column if not exists scheduled_by text,
  add column if not exists invoice_id text;

-- Every row that exists today is a call follow-up drip.
update public.sms_drip_queue set kind = 'drip' where kind is null;

alter table public.sms_drip_queue
  drop constraint if exists sms_drip_queue_kind_check;
alter table public.sms_drip_queue
  add constraint sms_drip_queue_kind_check check (kind in ('drip', 'scheduled'));

-- The runner reads "due and not yet sent and not stopped"; stopDrip now adds
-- kind = 'drip' to its filter, so this index carries kind.
create index if not exists sms_drip_queue_kind_due_idx
  on public.sms_drip_queue (kind, sent_at, stopped_at, scheduled_at);

commit;

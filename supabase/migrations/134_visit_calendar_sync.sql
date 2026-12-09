-- 134_visit_calendar_sync.sql
-- ─── Every saved visit reaches Google Calendar, whoever saved it ────────────
--
-- Bug (2026-12-09): Lani booked a visit on INV1031 (Gaeta, Souto Condo) from
-- Telegram. It was in the app and not on the calendar. Only the app, running
-- in a browser, created events for visits; push_invoice_to_calendar() is
-- create-only for a job's FIRST appointment. Any other writer (Lani, the
-- Manager, a script) left a visit with no eventId until Jake next opened the
-- app and its reconciliation sweep ran. A move from outside the app was worse:
-- the sweep reads Google's old time back over it.
--
-- Fix: a trigger on invoices.visits.
--   * A visit from today on with no eventId, or marked `pending`, makes it post
--     { op: 'sync_visits', id } to /api/gcal, which creates, adopts or moves
--     the events and writes the ids back (api/_lib/visit-sync.js).
--   * It never deletes an event. A removed visit is not proof of a cancel: an
--     app form opened before Lani added a visit saves the old list back without
--     it, and deleting the event then would erase the booking's last trace. An
--     explicit cancel deletes its own event (AI-OS agent-writes.js cancel_visit;
--     the app's schedule modal). A visit that merely lost its eventId to such a
--     save keeps its event: the sync re-links it by document number.
-- Plus two claims so nothing is created twice:
--   * claim_visit_sync: one sync per job at a time, lapses after 2 minutes.
--   * claim_calendar_push: the same claim push_invoice_to_calendar() takes
--     (migration 119), so the server sync and Lisa's Apps Script push never
--     both create a job's first event.
-- Auth is the webhook secret, exactly as migration 099's delete call.

begin;

create table if not exists public.visit_sync_claims (
  invoice_id text primary key,
  claimed_at timestamptz not null default now()
);
alter table public.visit_sync_claims enable row level security;
-- No policies: only the service role and security definer functions touch it.

create or replace function public.claim_visit_sync(p_id text)
returns boolean
language plpgsql
security definer
set search_path = public
as $function$
begin
  insert into public.visit_sync_claims as c (invoice_id, claimed_at)
  values (p_id, now())
  on conflict (invoice_id) do update set claimed_at = excluded.claimed_at
   where c.claimed_at < now() - interval '2 minutes';
  return found;
end;
$function$;

create or replace function public.claim_calendar_push(p_id text)
returns boolean
language plpgsql
security definer
set search_path = public
as $function$
begin
  insert into public.calendar_push_claims as c (invoice_id, queued_at)
  values (p_id, now())
  on conflict (invoice_id) do update set queued_at = excluded.queued_at
   where c.queued_at < now() - interval '10 minutes';
  return found;
end;
$function$;

revoke all on function public.claim_visit_sync(text) from public, anon, authenticated;
revoke all on function public.claim_calendar_push(text) from public, anon, authenticated;
grant execute on function public.claim_visit_sync(text) to service_role;
grant execute on function public.claim_calendar_push(text) to service_role;

create or replace function public.sync_visits_to_calendar()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $function$
declare
  v_new     jsonb := case when jsonb_typeof(new.visits) = 'array' then new.visits else '[]'::jsonb end;
  v_today   text  := to_char(now() at time zone 'Pacific/Honolulu', 'YYYY-MM-DD');
  v_secret  text;
  v_base    text;
begin
  if new.deleted_at is not null then
    return null; -- migration 099 owns a soft delete
  end if;
  if tg_op = 'UPDATE' and old.visits is not distinct from new.visits then
    return null;
  end if;

  select value into v_secret from public.settings where key = 'sms_webhook_secret';
  if coalesce(v_secret, '') = '' then
    return null;
  end if;
  select nullif(btrim(value), '') into v_base from public.settings where key = 'app_base_url';
  v_base := coalesce(v_base, 'https://higrade-invoicing.vercel.app');

  -- Anything from today on that Google does not have yet, or that moved.
  if exists (
    select 1 from jsonb_array_elements(v_new) n
     where left(coalesce(n->>'start', ''), 10) >= v_today
       and (coalesce(btrim(n->>'eventId'), '') = '' or coalesce(n->>'pending', 'false') = 'true')
  ) then
    perform net.http_post(
      url     := v_base || '/api/gcal',
      body    := jsonb_build_object('op', 'sync_visits', 'id', new.id),
      headers := jsonb_build_object('Content-Type', 'application/json',
                                    'Authorization', 'Bearer ' || v_secret),
      timeout_milliseconds := 20000
    );
  end if;
  return null;
end;
$function$;

drop trigger if exists zz_invoices_sync_visits_calendar on public.invoices;
create trigger zz_invoices_sync_visits_calendar
  after insert or update of visits on public.invoices
  for each row execute function public.sync_visits_to_calendar();

commit;

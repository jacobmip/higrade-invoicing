-- 133_takeoffs.sql
--
-- Takeoffs: a plan set or a scope list turned into a material list, labor
-- hours and estimate lines (src/Takeoffs.jsx, api/takeoff.js).
--
-- A takeoff is office pricing work: Jake's costs, hours and markup. So the
-- table and the plan files are admin only. Not owner_id-scoped like most
-- tables, because a plumber who is not an admin has no business reading the
-- cost side of a bid.
--
-- `job` is the write-up the engine prices (JOB_SCHEMA in
-- api/_lib/takeoff-data.js). The priced result is never stored: the engine
-- recomputes it from `job` and today's Ferguson costs every time it opens, so
-- an old takeoff cannot show a stale price as if it were current.
-- `invoice_id` is the estimate made from it, plain text with no foreign key
-- because a document's id changes when an estimate becomes an invoice.

begin;

create table if not exists public.takeoffs (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references auth.users(id),
  name        text not null default '',
  notes       text not null default '',
  job         jsonb,
  files       jsonb not null default '[]'::jsonb,
  invoice_id  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists takeoffs_updated_idx on public.takeoffs (updated_at desc);

alter table public.takeoffs enable row level security;

drop policy if exists takeoffs_admin on public.takeoffs;
create policy takeoffs_admin on public.takeoffs
  for all using (public.is_admin()) with check (public.is_admin());

-- Plan sets and site photos. Private: read through a short signed link only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('takeoff-plans', 'takeoff-plans', false, 52428800,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists takeoff_plans_admin on storage.objects;
create policy takeoff_plans_admin on storage.objects
  for all to authenticated
  using (bucket_id = 'takeoff-plans' and public.is_admin())
  with check (bucket_id = 'takeoff-plans' and public.is_admin());

notify pgrst, 'reload schema';

commit;

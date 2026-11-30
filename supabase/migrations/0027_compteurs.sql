-- "Mes compteurs" (Mes papiers): the JIRAMA electricity (kWh) and water (m³)
-- meters and their readings, by photo or by hand, synced across a user's
-- devices. One row per meter or per reading; the app stores it as JSON (its
-- "kind": meter or reading) and settles edits by updated_at (last write
-- wins), like the shop (0022_shop.sql) and the health measures
-- (0024_mesures_sante.sql). A table rather than the settings: readings pile up
-- month after month, the app reads only what changed since its last sync
-- (server_updated_at).

create table if not exists public.utility_meters (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null,
  data jsonb not null,
  -- Client clock of the last change.
  updated_at timestamptz not null,
  -- Tombstone: removals must reach the other devices too.
  deleted_at timestamptz,
  server_updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

-- Bounds on what one row may hold: a meter or a reading is a few numbers, a name and a short note.
-- Dropped then added again, so the file can run twice.
alter table public.utility_meters drop constraint if exists utility_meters_data_size;
alter table public.utility_meters add constraint utility_meters_data_size check (octet_length(data::text) <= 4000);
alter table public.utility_meters drop constraint if exists utility_meters_id_length;
alter table public.utility_meters add constraint utility_meters_id_length check (char_length(id) <= 64);

drop trigger if exists utility_meters_touch on public.utility_meters;
create trigger utility_meters_touch before insert or update on public.utility_meters
  for each row execute function public.touch_server_updated_at();

-- The incremental sync reads one user's rows changed since a moment.
create index if not exists utility_meters_user_server_updated on public.utility_meters (user_id, server_updated_at);

alter table public.utility_meters enable row level security;

drop policy if exists "utility_meters: own rows" on public.utility_meters;
create policy "utility_meters: own rows" on public.utility_meters
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- Pasted by hand in the SQL editor: noted as applied, so "npm run db:migrate"
-- skips it (it runs it again otherwise, which changes nothing).
create table if not exists public._migrations (name text primary key, applied_at timestamptz not null default now());
insert into public._migrations (name) values ('0027_compteurs.sql') on conflict (name) do nothing;

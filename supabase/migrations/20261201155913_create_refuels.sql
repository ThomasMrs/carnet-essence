begin;

create table public.refuels (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  filled_on date not null check (filled_on between date '0001-01-01' and date '9999-12-31'),
  fuel_type text not null check (fuel_type in ('sp95-e10', 'sp95', 'sp98', 'gazole', 'e85', 'gpl', 'other')),
  total_cents integer not null check (total_cents between 1 and 100000),
  volume_ml integer check (volume_ml between 1 and 500000),
  price_millis_per_liter integer check (price_millis_per_liter between 1 and 20000),
  distance_since_previous_km integer check (distance_since_previous_km between 1 and 5000),
  is_full boolean not null default true,
  measured_consumption_hundredths integer check (measured_consumption_hundredths between 1 and 10000),
  created_at timestamptz not null default now()
);

create index refuels_user_chronology_idx on public.refuels (user_id, filled_on, created_at, id);

alter table public.refuels enable row level security;

revoke all on table public.refuels from public, anon, authenticated;
grant select on table public.refuels to authenticated;
grant insert (
  id,
  user_id,
  filled_on,
  fuel_type,
  total_cents,
  volume_ml,
  price_millis_per_liter,
  distance_since_previous_km,
  is_full,
  measured_consumption_hundredths
) on table public.refuels to authenticated;

create policy "Users can read their own refuels"
  on public.refuels
  for select
  to authenticated
  using (
    user_id = (select auth.uid())
    and (select coalesce(auth.jwt() ->> 'is_anonymous', 'false')) = 'false'
  );

create policy "Users can add their own refuels"
  on public.refuels
  for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and (select coalesce(auth.jwt() ->> 'is_anonymous', 'false')) = 'false'
  );

commit;

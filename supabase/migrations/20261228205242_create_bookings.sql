-- Bookings owned by a guest, identified by their verified Auth email.
create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  guest_user_email text not null,
  starts_at timestamptz not null,
  notes text,
  created_at timestamptz not null default now()
);

create index bookings_guest_user_email_idx on public.bookings (lower(guest_user_email));

alter table public.bookings enable row level security;

-- Signed-in users only; anonymous users have no email claim so they match no rows.
grant select, insert, update, delete on public.bookings to authenticated;

create policy "guest reads own bookings" on public.bookings
  for select to authenticated
  using ( lower(guest_user_email) = lower((select auth.jwt() ->> 'email')) );

create policy "guest creates own bookings" on public.bookings
  for insert to authenticated
  with check ( lower(guest_user_email) = lower((select auth.jwt() ->> 'email')) );

create policy "guest updates own bookings" on public.bookings
  for update to authenticated
  using ( lower(guest_user_email) = lower((select auth.jwt() ->> 'email')) )
  with check ( lower(guest_user_email) = lower((select auth.jwt() ->> 'email')) );

create policy "guest deletes own bookings" on public.bookings
  for delete to authenticated
  using ( lower(guest_user_email) = lower((select auth.jwt() ->> 'email')) );

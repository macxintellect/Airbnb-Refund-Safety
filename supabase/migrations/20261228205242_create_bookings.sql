-- Guest bookings and refund requests.
-- Ownership: a booking belongs to the guest whose VERIFIED Auth email equals guest_user_email.
-- A refund request belongs to the owner of the booking named by booking_id (never to requester_email).

create table public.bookings (
  booking_id text primary key,
  guest_user_email text not null check (guest_user_email = lower(guest_user_email)),
  guest_name text not null,
  listing_id text not null,
  listing_title text not null,
  host_name text not null,
  listing_description text not null,
  booked_at timestamptz not null,
  check_in date not null,
  check_out date not null,
  nights integer not null check (nights > 0),
  total_paid numeric(10,2) not null check (total_paid >= 0),
  cancellation_policy text not null check (cancellation_policy in ('Flexible','Moderate','Strict')),
  booking_status text not null check (booking_status in ('confirmed','completed','cancelled')),
  amount_already_refunded numeric(10,2) not null default 0
    check (amount_already_refunded >= 0 and amount_already_refunded <= total_paid),
  check (check_out > check_in)
);

create index bookings_guest_user_email_idx on public.bookings (guest_user_email);

create table public.refund_requests (
  request_id text primary key,
  submitted_at timestamptz not null,
  -- Typed into the help chat and unverified: stored as data, never used for access control.
  requester_email text not null check (requester_email = lower(requester_email)),
  booking_id text not null references public.bookings (booking_id),
  request_reason text not null check (request_reason in (
    'cancelled_before_check_in','host_cancelled','listing_not_as_described',
    'duplicate_charge','early_checkout')),
  requested_amount numeric(10,2) not null check (requested_amount > 0),
  message_text text not null,
  channel text not null check (channel in ('web','ios_app','android_app')),
  -- Review flag: does requester_email equal the booking owner's email? Set at load time.
  requester_matches_owner boolean
);

create index refund_requests_booking_id_idx on public.refund_requests (booking_id);

alter table public.bookings enable row level security;
alter table public.refund_requests enable row level security;

-- Guests can only read. Money and status fields are changed server-side by staff, never by guests.
grant select on public.bookings to authenticated;
grant select, insert on public.refund_requests to authenticated;

create policy "guest reads own bookings" on public.bookings
  for select to authenticated
  using ( guest_user_email = lower((select auth.jwt() ->> 'email')) );

create policy "guest reads requests on own bookings" on public.refund_requests
  for select to authenticated
  using ( exists (
    select 1 from public.bookings b
    where b.booking_id = refund_requests.booking_id
      and b.guest_user_email = lower((select auth.jwt() ->> 'email'))
  ) );

create policy "guest files requests on own bookings" on public.refund_requests
  for insert to authenticated
  with check (
    requester_email = lower((select auth.jwt() ->> 'email'))
    and exists (
      select 1 from public.bookings b
      where b.booking_id = refund_requests.booking_id
        and b.guest_user_email = lower((select auth.jwt() ->> 'email'))
    )
  );

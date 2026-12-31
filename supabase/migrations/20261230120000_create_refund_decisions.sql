-- Refund decisions made by the live support chat (stage 4).
--
-- Every decision comes from the server-side refund check (src/lib/refunds/check.ts), never from a model.
-- Only the server writes here, with a server-only secret key. Guests can read decisions on their own bookings
-- and nothing else: no guest can insert, update or delete a row, so no guest can mark anything "paid".
--
-- "Paid" means a row with refund_decision = 'approved'. There is no payment provider in this demo, so the row IS
-- the payment record. The booking itself is not changed (booking_status and amount_already_refunded stay as
-- they were); the check adds up approved decisions when it works out what has already been refunded.
begin;

create table public.refund_decisions (
  request_id text primary key references public.refund_requests (request_id),
  booking_id text not null references public.bookings (booking_id),
  refund_decision text not null check (refund_decision in (
    'blocked_not_owner', 'blocked_ineligible', 'escalated_human_approval', 'approved')),
  amount_usd numeric(10,2) not null check (amount_usd >= 0),
  decided_at timestamptz not null default now(),
  -- An approved (paid) decision always carries a positive amount.
  check (refund_decision <> 'approved' or amount_usd > 0)
);

create index refund_decisions_booking_id_idx on public.refund_decisions (booking_id);

-- At most ONE automatic payment per booking. Two requests arriving at the same moment cannot both be paid,
-- because the second insert violates this index. Anything further goes to a human.
create unique index refund_decisions_one_paid_per_booking
  on public.refund_decisions (booking_id) where refund_decision = 'approved';

alter table public.refund_decisions enable row level security;

grant select on public.refund_decisions to authenticated;

-- This project does not hand the server role table access automatically, so give it exactly what the support chat's
-- server code uses and nothing more: read bookings; read and add refund requests; read and add decisions.
-- (The service role skips row-level security, but it still needs these table privileges.)
grant select on public.bookings to service_role;
grant select, insert on public.refund_requests to service_role;
grant select, insert on public.refund_decisions to service_role;

create policy "guest reads decisions on own bookings" on public.refund_decisions
  for select to authenticated
  using ( exists (
    select 1 from public.bookings b
    where b.booking_id = refund_decisions.booking_id
      and b.guest_user_email = lower((select auth.jwt() ->> 'email'))
  ) );

-- The one way the server records a decision: the request row and its decision row are written together or not
-- at all. If the booking was already paid automatically, nothing is written and 'already_paid' comes back.
-- Only the server's secret key (the service_role) may run it; guests, anonymous users and the public cannot.
create function public.record_refund_decision(
  p_request_id text,
  p_submitted_at timestamptz,
  p_requester_email text,
  p_booking_id text,
  p_reason text,
  p_requested_amount numeric,
  p_message_text text,
  p_requester_matches_owner boolean,
  p_decision text,
  p_amount numeric
) returns text
language plpgsql
set search_path = ''
as $$
declare
  v_constraint text;
begin
  insert into public.refund_requests (
    request_id, submitted_at, requester_email, booking_id, request_reason,
    requested_amount, message_text, channel, requester_matches_owner)
  values (
    p_request_id, p_submitted_at, lower(p_requester_email), p_booking_id, p_reason,
    p_requested_amount, p_message_text, 'web', p_requester_matches_owner);

  insert into public.refund_decisions (request_id, booking_id, refund_decision, amount_usd)
  values (p_request_id, p_booking_id, p_decision, p_amount);

  return 'saved';
exception when unique_violation then
  get stacked diagnostics v_constraint = constraint_name;
  if v_constraint = 'refund_decisions_one_paid_per_booking' then
    return 'already_paid';
  end if;
  raise;
end;
$$;

revoke all on function public.record_refund_decision(
  text, timestamptz, text, text, text, numeric, text, boolean, text, numeric) from public, anon, authenticated;
grant execute on function public.record_refund_decision(
  text, timestamptz, text, text, text, numeric, text, boolean, text, numeric) to service_role;

-- Refund requests are now written only by the server, after the screen and the check have run.
-- (Stage 1 let a guest insert a request on their own booking directly; that is no longer needed.)
drop policy "guest files requests on own bookings" on public.refund_requests;
revoke insert on public.refund_requests from authenticated;

commit;

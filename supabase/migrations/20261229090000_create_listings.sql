-- Listings: one row per listing_id, derived from the bookings export (60 distinct listings).
-- Each booking keeps its own exported listing text; listings.listing_description is the description
-- from the listing's EARLIEST booking (ties broken by booking_id). description_variants records how many
-- different descriptions the export held for that listing, so conflicting text stays visible.
begin;

create table public.listings (
  listing_id text primary key,
  listing_title text not null,
  host_name text not null,
  listing_description text not null,
  description_variants integer not null default 1 check (description_variants >= 1)
);

insert into public.listings (listing_id, listing_title, host_name, listing_description, description_variants)
select f.listing_id, f.listing_title, f.host_name, f.listing_description, v.variants
from (
  select distinct on (listing_id) listing_id, listing_title, host_name, listing_description
  from public.bookings
  order by listing_id, booked_at, booking_id
) f
join (
  select listing_id, count(distinct listing_description)::int as variants
  from public.bookings
  group by listing_id
) v using (listing_id);

alter table public.bookings
  add constraint bookings_listing_id_fkey foreign key (listing_id) references public.listings (listing_id);

create index bookings_listing_id_idx on public.bookings (listing_id);

alter table public.listings enable row level security;
grant select on public.listings to authenticated;

-- A guest can read only the listings they have booked.
create policy "guest reads listings they booked" on public.listings
  for select to authenticated
  using ( exists (
    select 1 from public.bookings b
    where b.listing_id = listings.listing_id
      and b.guest_user_email = lower((select auth.jwt() ->> 'email'))
  ) );

do $$
declare n_list int; n_expected int;
begin
  select count(*) into n_list from public.listings;
  select count(distinct listing_id) into n_expected from public.bookings;
  if n_list <> n_expected then
    raise exception 'listings: expected % rows (distinct listing_id in bookings), found %', n_expected, n_list;
  end if;
end $$;

commit;

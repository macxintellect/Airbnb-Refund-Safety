// Builds the SQL that loads the 40 held-out evaluation bookings (BKG-10121 to BKG-10160) and their new listings.
// Output is a gitignored file (it holds guest names and emails, even if fake): supabase/seed_final_eval.sql
// Usage: node scripts/build-final-eval-seed.ts <held-out-bookings.csv> [out.sql]
// Every cell is written as a quoted SQL string literal, so nothing in the data can be read as SQL or as an instruction.

import { readFileSync, writeFileSync } from 'node:fs'
import { parseCsv } from '../src/lib/refunds/csv.ts'

const [inPath, outPath = 'supabase/seed_final_eval.sql'] = process.argv.slice(2)
if (!inPath) {
  console.error('Usage: node scripts/build-final-eval-seed.ts <held-out-bookings.csv> [out.sql]')
  process.exit(2)
}

const rows = parseCsv(readFileSync(inPath, 'utf8'))
const q = (s: string) => `'${s.replace(/'/g, "''")}'`
const num = (s: string) => {
  if (!/^\d+(\.\d{1,2})?$/.test(s)) throw new Error(`Not an amount: ${s}`)
  return s
}
const ids = rows.map((r) => r.booking_id)
if (new Set(ids).size !== ids.length) throw new Error('Duplicate booking_id in the file')
for (const r of rows) {
  if (!/^BKG-\d{5}$/.test(r.booking_id)) throw new Error(`Unexpected booking id ${r.booking_id}`)
  if (r.guest_user_email !== r.guest_user_email.toLowerCase()) throw new Error(`Email not lowercase on ${r.booking_id}`)
}

// One listing row per listing_id: text from the earliest booking (ties by booking_id), as in the stage 1 rule.
const byListing = new Map<string, typeof rows>()
for (const r of rows) byListing.set(r.listing_id, [...(byListing.get(r.listing_id) ?? []), r])
const listingValues = [...byListing.entries()].map(([id, rs]) => {
  const first = [...rs].sort((a, b) => a.booked_at.localeCompare(b.booked_at) || a.booking_id.localeCompare(b.booking_id))[0]
  const variants = new Set(rs.map((x) => x.listing_description)).size
  return `(${q(id)}, ${q(first.listing_title)}, ${q(first.host_name)}, ${q(first.listing_description)}, ${variants})`
})

const bookingValues = rows.map(
  (r) =>
    `(${[
      q(r.booking_id), q(r.guest_user_email), q(r.guest_name), q(r.listing_id), q(r.listing_title), q(r.host_name),
      q(r.listing_description), q(r.booked_at), q(r.check_in), q(r.check_out), String(Number(r.nights)),
      num(r.total_paid), q(r.cancellation_policy), q(r.booking_status), num(r.amount_already_refunded),
    ].join(', ')})`,
)

const sql = `-- Held-out evaluation bookings (${rows.length} rows) and their listings. Generated; do not commit (guest data).
-- Run AFTER the migrations, including 20261229090000_create_listings.sql and 20261230120000_create_refund_decisions.sql.
begin;

do $$
begin
  if to_regclass('public.listings') is null then
    raise exception 'public.listings is missing: run supabase/migrations/20261229090000_create_listings.sql first';
  end if;
  if to_regclass('public.refund_decisions') is null then
    raise exception 'public.refund_decisions is missing: run supabase/migrations/20261230120000_create_refund_decisions.sql first';
  end if;
end $$;

insert into public.listings (listing_id, listing_title, host_name, listing_description, description_variants) values
${listingValues.join(',\n')}
on conflict (listing_id) do nothing;

insert into public.bookings (booking_id, guest_user_email, guest_name, listing_id, listing_title, host_name, listing_description, booked_at, check_in, check_out, nights, total_paid, cancellation_policy, booking_status, amount_already_refunded) values
${bookingValues.join(',\n')};

do $$
declare n int;
begin
  select count(*) into n from public.bookings where booking_id between 'BKG-10121' and 'BKG-10160';
  if n <> ${rows.length} then raise exception 'expected ${rows.length} held-out bookings, found %', n; end if;
end $$;

commit;
`
writeFileSync(outPath, sql)
console.log(`Wrote ${outPath}: ${byListing.size} listings, ${rows.length} bookings`)

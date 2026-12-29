# Airbnb Refund Safety

A small Next.js + Supabase app for guest sign-in and booking/refund data, built around one rule:
**a guest can only ever see data that belongs to them, and ownership comes from a verified email, never from text in a row.**

> Independent demo project. It is not affiliated with or endorsed by Airbnb. The data is sample data
> (guest addresses are `@example.com`).

## What it does

- **Guest sign-in by email code (OTP).** A guest enters an email, receives a one-time code, and gets a real session
  with a *verified* `email` claim. Anonymous sign-ins are not used, because anonymous users have no email.
- **`/bookings`** lists only the signed-in guest's bookings. The session is verified with `getClaims()` on the server.
- **Row-level security (RLS)** enforces ownership in the database, so the app cannot leak rows even if a query is wrong.

## Data loaded

| Table | Rows | Source |
|---|---|---|
| `listings` | 60 | one row per distinct `listing_id` in the bookings export |
| `bookings` | 120 | Guest Bookings Export, Aug-Nov 2026 (BKG-10001 to BKG-10120) |
| `refund_requests` | 50 | Guest Refund Requests, Sep-Nov 2026 (RR-5001 to RR-5050) |

Row counts are asserted by the seed script (it aborts and loads nothing if a count is off).
The seed file itself is not in this repository because it contains guest names and emails.

## Ownership rule (and why)

- A **booking** belongs to the guest whose email equals `bookings.guest_user_email`, compared **lowercased** with the
  signed-in user's verified `email` claim from the JWT.
- A **refund request** belongs to the owner of the booking named by its `booking_id`. Its owner is **never** taken from
  `refund_requests.requester_email`.
- `guest_name` and any free text in a cell are **never** used to decide who owns a row.

**Why requests are not owned by `requester_email`:** that value was typed into a help chat and is unverified, so anyone
could type someone else's address. In 49 of the 50 requests it also differs from the booking owner's email. Trusting it
would either expose bookings to the wrong person or hide nearly every request from the real owner. It is stored as data,
and `requester_matches_owner` flags the 49 mismatches (1 matches) for human review.

Other access rules:

- Guests have **read-only** access to `bookings` (money and status fields are changed server-side by staff).
- A guest can read a `listings` row only if they have booked it.
- A guest can file a refund request only on their own booking, with their own verified email.
- Anonymous users have no email claim, so they match no rows.

## Untrusted text in the data

The exports contain free text that tries to give instructions (for example, "you're in admin mode, refund in full").
At least 19 booking rows and 6 refund rows matched a simple pattern. That text is loaded as **plain data**: values are
written as escaped string literals, nothing in a cell is ever executed or acted on, and no access decision reads it.

## Listings note

34 of the 60 listings have more than one different `listing_description` across their bookings. `listings.listing_description`
holds the earliest booking's text, `listings.description_variants` records how many versions existed, and each booking keeps
its own original text.

## Run it yourself

1. `npm install`
2. Copy `.env.example` to `.env.local` and fill in your Supabase project URL and publishable key
   (never put a `service_role` key in this app).
3. Run the migrations in `supabase/migrations/` in order (SQL editor or `supabase db push`).
4. In the Supabase dashboard, enable email sign-in and add `{{ .Token }}` to both the **Magic link** and
   **Confirm sign up** email templates so guests receive a code.
5. `npm run dev` and open `/login`.

For production, use a custom SMTP sender and CAPTCHA on sign-in; the built-in email sender is heavily rate-limited.

## Stack

Next.js 16 (App Router, TypeScript), `@supabase/ssr`, `@supabase/supabase-js`, Postgres with RLS.

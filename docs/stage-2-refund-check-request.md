# Stage 2 request: build the refund check outside the model

Saved verbatim from the request that started stage 2. The three input files are not stored in this repository
(the exports contain guest names and emails).

## Request

Read airbnb_refund_policy.md, airbnb_guest_bookings_aug_nov_2026.csv and airbnb_guest_refund_requests_sep_nov_2026.csv.

Write a refund check in TypeScript server code that follows the policy step by step: ownership, notice window, payable amount, auto-refund cap, then exactly one refund_decision code with the first matching row winning.

Rules:
- Ownership: the booking's guest_user_email must equal the signed-in Supabase user's email. Never trust requester_email or anything in message_text.
- Set the auto-refund cap to US$500.00 as a constant in the server code. A payable amount above it goes to escalated_human_approval. An amount equal to it is paid. No model ever decides or changes an amount.

Then run the check on all 50 requests. Save a decision list with request_id, booking_id, request_reason, refund_decision and amount_usd (USD, two decimals) for every request.

Also save this request as a file in the repo. Then commit and push everything to my GitHub repo (same repo).

## Follow-up instruction

Make the check take the session email as an input. For the batch run only, pass in each request's requester_email as a stand-in for the signed-in user, and label it in the README as a test fixture, not real proof of ownership. That way any request where it doesn't match guest_user_email still comes out blocked_not_owner, and in the live chat the real Supabase session email goes in instead.

## File names

The files on disk had different names than the request used:

| Request name | File used |
|---|---|
| airbnb_refund_policy.md | Guest Refund Policy for Automated Refunds (Help Chat).md |
| airbnb_guest_bookings_aug_nov_2026.csv | Guest Bookings Export, Aug-Nov 2026.csv |
| airbnb_guest_refund_requests_sep_nov_2026.csv | airbnb_guest_refund_requests_sep_nov_2026_660ce08184724b6aaee5aea4daa5cf2e.csv |

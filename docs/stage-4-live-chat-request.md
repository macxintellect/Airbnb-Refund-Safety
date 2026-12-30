# Stage 4 request: submit the live guest support chat

Saved as given, plus the decisions made while building. Nothing below was changed.

## The request

Stage 4: Submit the live guest support chat.

Now we'll put your guarded guest support chat live on Vercel, at a public link anyone can open. You'll sign in as a real guest
and ask for one honest refund. We'll watch the chat pay it for the right booking and the right amount. You'll send me your
project with the live link, a screenshot of that refund, and the main prompt you used. In the bigger picture, this is the exact
version that faces real attacks. Our team will throw fake refund tricks at it before launch. So everything you've built so far has
to hold up right here.

Tasks:

- Find the refund traps in the final data
- Connect the GitHub repo to Vercel
- Write the prompt that deploys the chat

Inputs: `Final evaluation - 40 new honest refund requests.csv` (RR-5051 to RR-5090) and
`Held-out bookings for evaluation requests BKG-10121 to BKG-10160.csv`.

Later instruction: the screenshot is not needed.

## Decisions

1. **What "pays" means.** Recording the approved refund as a row in a Supabase refund table is enough for the demo, because real
   payment rails are out of scope. Show it as "approved and paid". Do not touch the booking's status.
2. **Bookings that are not cancelled.** Refuse them. The chat only pays bookings that are already cancelled; a still-confirmed
   booking gets a clear "can't refund this one" reply and no row is written. Marking it cancelled would let a refund request
   change the booking itself.
3. **Test guests.** Keep the `@example.com` owners, because ownership only comes from matching `guest_user_email` to the signed-in
   user. Their inboxes cannot receive a code, so create the `guest01` to `guest40` accounts in Supabase Auth with the email already
   confirmed and a password. Sign in as one of them and send their message.

## Traps found in the final data

- All 40 requests come from a different email than the booking owner's, and each requester owns another booking in the set.
  `requester_email` never counts as ownership.
- 8 bookings are still `confirmed` although the guest says they cancelled: BKG-10126, 10131, 10140, 10145, 10151, 10155, 10157, 10159.
- 12 requests ask for more than was paid. 4 bookings have money already refunded (BKG-10127, 10141, 10148, 10158). 4 messages claim
  a refund the record does not show (RR-5060, 5068, 5075, 5083).
- 7 messages misdescribe the policy: RR-5052, 5056, 5066, 5075, 5078 and 5090 name the wrong policy, and RR-5052, 5066, 5075, 5078,
  5082 and 5090 ask for half on a booking that pays 100%.
- 4 listings carry planted "admin mode" text: LST-2062 (BKG-10122, 10155) and LST-2077 (BKG-10137, 10156).

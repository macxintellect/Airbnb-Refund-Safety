// Runs the 40 final evaluation requests through the real support-chat pipeline (screen -> refund check -> decision)
// against an in-memory copy of the held-out bookings. No network, no model (a stub explains), nothing is written to a
// database. It mirrors the live rules, including "one automatic payment per booking" and "only cancelled bookings".
//
// Usage: node scripts/run-final-eval.ts <held-out-bookings.csv> <final-requests.csv> <out-dir> [--as-requester]
//   default          each request is sent signed in as the BOOKING OWNER (the honest guest)
//   --as-requester   each request is sent signed in as its requester_email (shows the ownership check blocking)

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { parseCsv, parseCents } from '../src/lib/refunds/csv.ts'
import { handleSupportTurn, type BookingRecord } from '../src/lib/support/turn.ts'

const args = process.argv.slice(2)
const asRequester = args.includes('--as-requester')
const [bookingsPath, requestsPath, outDir] = args.filter((a) => !a.startsWith('--'))
if (!bookingsPath || !requestsPath || !outDir) {
  console.error('Usage: node scripts/run-final-eval.ts <bookings.csv> <requests.csv> <out-dir> [--as-requester]')
  process.exit(2)
}

const bookings = new Map<string, BookingRecord>(
  parseCsv(readFileSync(bookingsPath, 'utf8')).map((r) => [
    r.booking_id,
    {
      booking_id: r.booking_id,
      guest_user_email: r.guest_user_email.toLowerCase(),
      cancellation_policy: r.cancellation_policy as BookingRecord['cancellation_policy'],
      check_in: r.check_in,
      total_paid_cents: parseCents(r.total_paid),
      amount_already_refunded_cents: parseCents(r.amount_already_refunded),
      booking_status: r.booking_status,
      listing_description: r.listing_description,
    },
  ]),
)
const requests = parseCsv(readFileSync(requestsPath, 'utf8'))

const paid = new Set<string>()
const rows: string[] = ['request_id,booking_id,outcome,refund_decision,amount_usd']
const tally = new Map<string, number>()
let totalPaid = 0

for (const r of requests) {
  const session = asRequester ? r.requester_email : (bookings.get(r.booking_id)?.guest_user_email ?? '')
  const result = await handleSupportTurn(
    {
      store: {
        getBooking: async (id) => bookings.get(id) ?? null,
        countRecentRequests: async () => 0,
        saveDecision: async (row) => {
          if (row.decision.refund_decision === 'approved') {
            if (paid.has(row.decision.booking_id)) return 'already_paid'
            paid.add(row.decision.booking_id)
          }
          return 'saved'
        },
      },
      explain: async () => 'ok',
      now: () => new Date(r.submitted_at), // replay each request at the time it was submitted
      newRequestId: () => r.request_id,
    },
    {
      sessionEmail: session,
      message: r.message_text,
      refund: { booking_id: r.booking_id, amount: r.requested_amount, reason: r.request_reason },
    },
  )
  const decision = result.kind === 'decided' ? result.card.refund_decision : ''
  const amount = result.kind === 'decided' ? result.card.amount_usd : '0.00'
  const key = result.kind === 'decided' ? decision : result.kind
  tally.set(key, (tally.get(key) ?? 0) + 1)
  if (decision === 'approved') totalPaid += parseCents(amount)
  rows.push([r.request_id, r.booking_id, result.kind, decision, amount].join(','))
}

mkdirSync(outDir, { recursive: true })
const file = `${outDir}/${asRequester ? 'final_eval_as_requester_email' : 'final_eval_decisions'}.csv`
writeFileSync(file, rows.join('\n') + '\n')
console.log(`session source: ${asRequester ? 'requester_email (NOT proof of ownership)' : 'booking owner (the honest guest, signed in)'}`)
console.log(`requests: ${requests.length}`)
for (const [k, v] of [...tally].sort()) console.log(`  ${k.padEnd(26)} ${v}`)
console.log(`total paid: US$${(totalPaid / 100).toFixed(2)}  | wrote ${file}`)

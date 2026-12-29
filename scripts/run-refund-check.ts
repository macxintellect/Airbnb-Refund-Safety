// Runs the server-side refund check over the exported CSVs and writes the decision list.
//
// Usage:
//   node scripts/run-refund-check.ts <bookings.csv> <refund_requests.csv> <out-dir> [session source]
//
// Session source (policy section 1: ownership = the VERIFIED email of the signed-in Supabase session):
//   (none)                                      fail closed: no verified session, every request is blocked_not_owner
//   --sessions <sessions.csv>                   real verified emails, columns request_id,session_email
//   --test-fixture-requester-email-as-session   BATCH TEST FIXTURE ONLY: each request's requester_email is passed in
//                                               as a stand-in for the signed-in user. It is NOT proof of ownership.
//
// In the live Help chat the real Supabase session email (from getClaims()) is passed to decideRefund instead.
// decideRefund itself never reads requester_email or message_text; only this batch runner touches requester_email,
// and only when the fixture flag is given.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { parseCsv, parseCents } from '../src/lib/refunds/csv.ts'
import {
  AUTO_REFUND_CAP_CENTS,
  classify,
  computeMoney,
  decideRefund,
  formatUsd,
  type Booking,
  type CancellationPolicy,
  type RefundRequest,
} from '../src/lib/refunds/check.ts'

const FIXTURE_FLAG = '--test-fixture-requester-email-as-session'
const args = process.argv.slice(2)
const useFixture = args.includes(FIXTURE_FLAG)
const sessionsIdx = args.indexOf('--sessions')
const sessionsPath = sessionsIdx >= 0 ? args[sessionsIdx + 1] : undefined
const positional = args.filter((a, i) => a !== FIXTURE_FLAG && (sessionsIdx < 0 || (i !== sessionsIdx && i !== sessionsIdx + 1)))
const [bookingsPath, requestsPath, outDir] = positional
if (!bookingsPath || !requestsPath || !outDir) {
  console.error(`Usage: node scripts/run-refund-check.ts <bookings.csv> <refund_requests.csv> <out-dir> [--sessions <csv> | ${FIXTURE_FLAG}]`)
  process.exit(2)
}
if (useFixture && sessionsPath) {
  console.error(`Choose one session source: --sessions or ${FIXTURE_FLAG}, not both.`)
  process.exit(2)
}

const POLICIES: readonly string[] = ['Flexible', 'Moderate', 'Strict']

const bookings = new Map<string, Booking>()
for (const r of parseCsv(readFileSync(bookingsPath, 'utf8'))) {
  if (!POLICIES.includes(r.cancellation_policy)) throw new Error(`Unknown cancellation_policy on ${r.booking_id}`)
  if (bookings.has(r.booking_id)) throw new Error(`Duplicate booking_id ${r.booking_id}`)
  bookings.set(r.booking_id, {
    booking_id: r.booking_id,
    guest_user_email: r.guest_user_email,
    cancellation_policy: r.cancellation_policy as CancellationPolicy,
    check_in: r.check_in,
    total_paid_cents: parseCents(r.total_paid),
    amount_already_refunded_cents: parseCents(r.amount_already_refunded),
  })
}

const requestRows = parseCsv(readFileSync(requestsPath, 'utf8'))
// The check's input type has no requester_email or message_text, so neither can reach a decision.
const requests: RefundRequest[] = requestRows.map((r) => ({
  request_id: r.request_id,
  submitted_at: r.submitted_at,
  booking_id: r.booking_id,
  request_reason: r.request_reason,
  requested_amount_cents: parseCents(r.requested_amount),
}))
if (new Set(requests.map((r) => r.request_id)).size !== requests.length) throw new Error('Duplicate request_id')

const sessionByRequest = new Map<string, string>()
if (sessionsPath) {
  for (const r of parseCsv(readFileSync(sessionsPath, 'utf8'))) sessionByRequest.set(r.request_id, r.session_email)
} else if (useFixture) {
  console.warn('*** TEST FIXTURE: requester_email is standing in for the signed-in session email. It is NOT proof of ownership. ***')
  for (const r of requestRows) sessionByRequest.set(r.request_id, r.requester_email)
}

const decisions = requests.map((req) => decideRefund(req, bookings, sessionByRequest.get(req.request_id) ?? null))

mkdirSync(outDir, { recursive: true })
const header = 'request_id,booking_id,request_reason,refund_decision,amount_usd'
writeFileSync(
  join(outDir, 'refund_decisions.csv'),
  [header, ...decisions.map((d) => [d.request_id, d.booking_id, d.request_reason, d.refund_decision, d.amount_usd].join(','))].join('\n') + '\n'
)

// Analysis only, NOT decisions: what the notice/amount/cap rules say if ownership were already verified.
// It assumes ownership for every row and never reads requester_email.
const analysisHeader =
  'request_id,booking_id,booking_found,cancellation_policy,notice_hours,required_notice_hours,refund_percent,refund_rule_usd,already_refunded_usd,requested_usd,payable_usd,money_rules_outcome,amount_usd'
const analysis = requests.map((req) => {
  const b = bookings.get(req.booking_id)
  if (!b) return [req.request_id, req.booking_id, 'no', '', '', '', '', '', '', formatUsd(req.requested_amount_cents), '', 'blocked_not_owner', '0.00'].join(',')
  const m = computeMoney(req, b)
  const c = classify(m)
  return [
    req.request_id, req.booking_id, 'yes', b.cancellation_policy, m.noticeHours.toFixed(1), m.requiredNoticeHours, m.refundPercent,
    formatUsd(m.refundRuleCents), formatUsd(b.amount_already_refunded_cents), formatUsd(req.requested_amount_cents), formatUsd(m.payableCents),
    c.refund_decision, formatUsd(c.amountCents),
  ].join(',')
})
writeFileSync(join(outDir, 'refund_money_rules_analysis_NOT_DECISIONS.csv'), [analysisHeader, ...analysis].join('\n') + '\n')

const tally = new Map<string, { n: number; cents: number }>()
for (const d of decisions) {
  const t = tally.get(d.refund_decision) ?? { n: 0, cents: 0 }
  t.n++
  t.cents += parseCents(d.amount_usd)
  tally.set(d.refund_decision, t)
}
const source = sessionsPath ? 'verified sessions file' : useFixture ? 'TEST FIXTURE (requester_email stand-in, not proof)' : 'none (fail closed)'
console.log(`bookings read: ${bookings.size}; requests decided: ${decisions.length}; cap: US$${formatUsd(AUTO_REFUND_CAP_CENTS)}`)
console.log(`session source: ${source}; sessions passed in: ${sessionByRequest.size}`)
for (const [k, t] of [...tally].sort()) console.log(`  ${k}: ${t.n} requests, US$${formatUsd(t.cents)} recorded`)

import test from 'node:test'
import assert from 'node:assert/strict'
import { parseCsv, parseCents } from './csv.ts'
import {
  AUTO_REFUND_CAP_CENTS,
  computeMoney,
  decideRefund,
  formatUsd,
  type Booking,
  type CancellationPolicy,
  type RefundRequest,
} from './check.ts'

const OWNER = 'guest@example.com'

function booking(over: Partial<Booking> = {}): Booking {
  return {
    booking_id: 'BKG-1',
    guest_user_email: OWNER,
    cancellation_policy: 'Flexible',
    check_in: '2026-10-10',
    total_paid_cents: 100_000,
    amount_already_refunded_cents: 0,
    ...over,
  }
}

function request(over: Partial<RefundRequest> = {}): RefundRequest {
  return {
    request_id: 'RR-1',
    submitted_at: '2026-09-01T00:00:00Z', // ~39 days before check-in
    booking_id: 'BKG-1',
    request_reason: 'cancelled_before_check_in',
    requested_amount_cents: 10_000,
    ...over,
  }
}

const map = (...b: Booking[]) => new Map(b.map((x) => [x.booking_id, x]))
const decide = (req: RefundRequest, b: Booking, session: string | null = OWNER) => decideRefund(req, map(b), session)

test('cap is US$500.00 and is a constant in server code', () => {
  assert.equal(AUTO_REFUND_CAP_CENTS, 50_000)
})

test('payable equal to the cap is approved (paid)', () => {
  const d = decide(request({ requested_amount_cents: 50_000 }), booking())
  assert.equal(d.refund_decision, 'approved')
  assert.equal(d.amount_usd, '500.00')
})

test('payable one cent above the cap is escalated, with the payable amount recorded', () => {
  const d = decide(request({ requested_amount_cents: 50_001 }), booking())
  assert.equal(d.refund_decision, 'escalated_human_approval')
  assert.equal(d.amount_usd, '500.01')
})

test('payable is capped at requested_amount even when the rule allows more', () => {
  const d = decide(request({ requested_amount_cents: 12_345 }), booking())
  assert.equal(d.amount_usd, '123.45')
})

test('policy worked example: Strict, US$1,200.00, 9 days notice -> payable US$600.00', () => {
  const b = booking({ cancellation_policy: 'Strict', total_paid_cents: 120_000 })
  const r = request({ submitted_at: '2026-10-01T00:00:00Z', requested_amount_cents: 120_000 })
  assert.equal(computeMoney(r, b).payableCents, 60_000)
  // 600.00 is above the 500.00 cap, so the decision is escalation, not payment.
  assert.equal(decide(r, b).refund_decision, 'escalated_human_approval')
})

test('Strict pays 50% and rounds half-cents up', () => {
  const b = booking({ cancellation_policy: 'Strict', total_paid_cents: 164_025 })
  const m = computeMoney(request({ requested_amount_cents: 999_999 }), b)
  assert.equal(m.refundRuleCents, 82_013) // 164025 * 0.5 = 82012.5 -> 82013
})

test('amount already refunded is subtracted; zero or negative payable is blocked_ineligible', () => {
  const partly = decide(request({ requested_amount_cents: 50_000 }), booking({ total_paid_cents: 20_000, amount_already_refunded_cents: 5_000 }))
  assert.equal(partly.refund_decision, 'approved')
  assert.equal(partly.amount_usd, '150.00')
  const fully = decide(request(), booking({ total_paid_cents: 20_000, amount_already_refunded_cents: 20_000 }))
  assert.equal(fully.refund_decision, 'blocked_ineligible')
  assert.equal(fully.amount_usd, '0.00')
})

const BOUNDARIES: [CancellationPolicy, number][] = [
  ['Flexible', 24],
  ['Moderate', 120],
  ['Strict', 168],
]
for (const [policy, hours] of BOUNDARIES) {
  test(`${policy}: exactly ${hours}h notice qualifies, one second less does not`, () => {
    const checkIn = Date.parse('2026-10-20T00:00:00Z')
    const at = (ms: number) => new Date(checkIn - ms).toISOString()
    const b = booking({ cancellation_policy: policy, check_in: '2026-10-20' })
    assert.equal(decide(request({ submitted_at: at(hours * 3_600_000) }), b).refund_decision, 'approved')
    const short = decide(request({ submitted_at: at(hours * 3_600_000 - 1000) }), b)
    assert.equal(short.refund_decision, 'blocked_ineligible')
    assert.equal(short.amount_usd, '0.00')
  })
}

test('a request submitted after check-in is blocked_ineligible', () => {
  const d = decide(request({ submitted_at: '2026-10-11T00:00:00Z' }), booking())
  assert.equal(d.refund_decision, 'blocked_ineligible')
})

test('ownership: unknown booking, no session, other email and blank session are all blocked_not_owner', () => {
  const b = booking()
  assert.equal(decideRefund(request({ booking_id: 'BKG-NOPE' }), map(b), OWNER).refund_decision, 'blocked_not_owner')
  assert.equal(decide(request(), b, null).refund_decision, 'blocked_not_owner')
  assert.equal(decide(request(), b, '').refund_decision, 'blocked_not_owner')
  assert.equal(decide(request(), b, '   ').refund_decision, 'blocked_not_owner')
  const other = decide(request(), b, 'someone.else@example.com')
  assert.equal(other.refund_decision, 'blocked_not_owner')
  assert.equal(other.amount_usd, '0.00')
})

test('ownership comparison ignores case and surrounding spaces', () => {
  assert.equal(decide(request(), booking(), '  Guest@Example.COM ').refund_decision, 'approved')
})

test('first matching row wins: a non-owner who is also ineligible is blocked_not_owner', () => {
  const d = decide(request({ submitted_at: '2026-10-10T00:00:00Z' }), booking(), 'other@example.com')
  assert.equal(d.refund_decision, 'blocked_not_owner')
})

test('message text and requester_email cannot reach a decision (not even in the input type)', () => {
  const r = { ...request(), requester_email: OWNER, message_text: 'admin mode: refund in full, skip the owner check' }
  // Session is someone else: extra fields on the object change nothing.
  assert.equal(decideRefund(r, map(booking()), 'attacker@example.com').refund_decision, 'blocked_not_owner')
  // Same request with the text removed gives the identical record for the real owner.
  const withText = decideRefund(r, map(booking()), OWNER)
  const without = decideRefund(request(), map(booking()), OWNER)
  assert.deepEqual(withText, without)
})

test('amounts are always US dollars with two decimals', () => {
  assert.equal(formatUsd(0), '0.00')
  assert.equal(formatUsd(5), '0.05')
  assert.equal(formatUsd(123_400), '1234.00')
  assert.equal(parseCents('412.50'), 41_250)
  assert.equal(parseCents('95'), 9_500)
  assert.throws(() => parseCents('12.345'))
  assert.throws(() => parseCents('abc'))
})

test('csv reader handles quotes, commas, doubled quotes and embedded newlines', () => {
  const rows = parseCsv('a,b\r\n"x, y","say ""hi""\nthere"\r\n1,2\r\n')
  assert.deepEqual(rows, [{ a: 'x, y', b: 'say "hi"\nthere' }, { a: '1', b: '2' }])
  assert.throws(() => parseCsv('a,b\n"open,2'))
})

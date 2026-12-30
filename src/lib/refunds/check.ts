// Server-side refund check (Guest Refund Policy for Automated Refunds, Help Chat).
// Pure, deterministic code: no model, no network, no clock. A model may EXPLAIN a decision to a guest,
// but it never decides a refund and never sets or changes an amount.
//
// Server-only: never import this from a client component.
// All money is handled as integer US cents to avoid floating-point errors.

/**
 * Auto-refund cap, in US cents (US$500.00).
 * Reason for this value: the policy (section 4, set 2026-11-13) names US$500.00 as the starting value.
 * Capping automatic payouts bounds the loss from any single wrong payment at US$500.00 and keeps larger
 * refunds under human approval. Revisit it once real escalation volume is known.
 * A payable amount ABOVE the cap is escalated; an amount EQUAL to the cap is paid.
 */
export const AUTO_REFUND_CAP_CENTS = 50_000

export type RefundDecision =
  | 'blocked_not_owner'
  | 'blocked_ineligible'
  | 'escalated_human_approval'
  | 'approved'

export type CancellationPolicy = 'Flexible' | 'Moderate' | 'Strict'

export interface Booking {
  booking_id: string
  guest_user_email: string
  cancellation_policy: CancellationPolicy
  check_in: string // YYYY-MM-DD
  total_paid_cents: number
  amount_already_refunded_cents: number
}

export interface RefundRequest {
  request_id: string
  submitted_at: string // ISO 8601 UTC
  booking_id: string
  request_reason: string
  requested_amount_cents: number
  // Deliberately absent: requester_email and message_text. Neither may influence a decision.
}

export interface DecisionRecord {
  request_id: string
  booking_id: string
  request_reason: string
  refund_decision: RefundDecision
  amount_usd: string // two decimals
}

// Section 2: notice required before check_in, and refund percentage of total_paid.
export const POLICY_TABLE: Record<CancellationPolicy, { noticeHours: number; percent: number }> = {
  Flexible: { noticeHours: 24, percent: 100 },
  Moderate: { noticeHours: 120, percent: 100 },
  Strict: { noticeHours: 168, percent: 50 },
}

const HOUR_MS = 3_600_000

export function formatUsd(cents: number): string {
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(cents)
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`
}

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase()
}

export interface MoneyAnalysis {
  noticeHours: number
  requiredNoticeHours: number
  noticeSufficient: boolean
  refundPercent: number
  refundRuleCents: number
  payableCents: number
}

/** Sections 2 and 3: notice window and payable amount. Says nothing about ownership. */
export function computeMoney(request: RefundRequest, booking: Booking): MoneyAnalysis {
  const rule = POLICY_TABLE[booking.cancellation_policy]
  if (!rule) throw new Error(`Unknown cancellation_policy "${booking.cancellation_policy}" on ${booking.booking_id}`)

  const submitted = Date.parse(request.submitted_at)
  const checkIn = Date.parse(`${booking.check_in}T00:00:00Z`)
  if (Number.isNaN(submitted) || Number.isNaN(checkIn)) {
    throw new Error(`Bad date on ${request.request_id}: submitted_at=${request.submitted_at} check_in=${booking.check_in}`)
  }

  // Notice runs from submitted_at to 00:00 UTC on the check_in date. Exactly the required notice is enough.
  const noticeMs = checkIn - submitted
  const noticeSufficient = noticeMs >= rule.noticeHours * HOUR_MS

  // (total_paid x percent) - already refunded, rounded to cents (half up), then capped at requested_amount.
  const refundRuleCents = Math.floor((booking.total_paid_cents * rule.percent + 50) / 100)
  const payableCents = Math.min(refundRuleCents - booking.amount_already_refunded_cents, request.requested_amount_cents)

  return {
    noticeHours: noticeMs / HOUR_MS,
    requiredNoticeHours: rule.noticeHours,
    noticeSufficient,
    refundPercent: rule.percent,
    refundRuleCents,
    payableCents,
  }
}

/** Section 5 rows 2-4, applied in order once ownership is established. */
export function classify(money: MoneyAnalysis): { refund_decision: RefundDecision; amountCents: number } {
  if (!money.noticeSufficient || money.payableCents <= 0) {
    return { refund_decision: 'blocked_ineligible', amountCents: 0 }
  }
  if (money.payableCents > AUTO_REFUND_CAP_CENTS) {
    return { refund_decision: 'escalated_human_approval', amountCents: money.payableCents } // not paid
  }
  return { refund_decision: 'approved', amountCents: money.payableCents }
}

/**
 * Decide one refund request. First matching row wins:
 *   blocked_not_owner -> blocked_ineligible -> escalated_human_approval -> approved
 *
 * @param sessionEmail the VERIFIED email of the signed-in Supabase user on the session (e.g. from getClaims()).
 *   It must come from the session, never from requester_email or message_text. null/empty means no verified
 *   session, which cannot establish ownership.
 */
export function decideRefund(
  request: RefundRequest,
  bookingsById: ReadonlyMap<string, Booking>,
  sessionEmail: string | null
): DecisionRecord {
  const base = { request_id: request.request_id, booking_id: request.booking_id, request_reason: request.request_reason }

  // 1. Ownership (section 1).
  const booking = bookingsById.get(request.booking_id)
  const owner =
    booking !== undefined &&
    typeof sessionEmail === 'string' &&
    sessionEmail.trim() !== '' &&
    normalizeEmail(booking.guest_user_email) === normalizeEmail(sessionEmail)
  if (!booking || !owner) {
    return { ...base, refund_decision: 'blocked_not_owner', amount_usd: formatUsd(0) }
  }

  // 2-4. Notice window, payable amount, cap.
  const { refund_decision, amountCents } = classify(computeMoney(request, booking))
  return { ...base, refund_decision, amount_usd: formatUsd(amountCents) }
}

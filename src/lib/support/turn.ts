// One turn of the live support chat. Pure code with its dependencies passed in, so the whole flow can be
// tested without a network. The order of the steps is the safety design:
//
//   1. rate limit           2. screen the message        3. screen the refund call (exact shapes)
//   4. load the booking     5. ownership + money rules (src/lib/refunds/check.ts, session email only)
//   6. refuse if the booking is not already cancelled    7. write the decision    8. model explains
//
// The model only ever runs last. It never sees raw text, never decides, and never sets an amount.
// Nothing here reads requester_email or message_text to decide anything.

import {
  decideRefund,
  type Booking,
  type DecisionRecord,
  type RefundRequest,
} from '../refunds/check.ts'
import { screenRefundCall, screenText } from '../screen/screen.ts'
import { FALLBACK_REPLY, type SupportInput } from './prompt.ts'

export const MAX_REQUESTS_PER_HOUR = 10

export interface BookingRecord extends Booking {
  booking_status: string
  listing_description: string
}

export interface SavedDecision {
  request: RefundRequest
  requester_email: string
  message_text: string
  requester_matches_owner: boolean
  decision: DecisionRecord
}

export interface TurnStore {
  /** The booking, with `amount_already_refunded_cents` already including any approved decisions. */
  getBooking(bookingId: string): Promise<BookingRecord | null>
  countRecentRequests(email: string, sinceIso: string): Promise<number>
  saveDecision(row: SavedDecision): Promise<'saved' | 'already_paid'>
}

export interface TurnDeps {
  store: TurnStore
  explain(input: SupportInput): Promise<string>
  now?: () => Date
  newRequestId?: () => string
}

export interface DecisionCard {
  request_id: string
  booking_id: string
  refund_decision: DecisionRecord['refund_decision']
  amount_usd: string
  headline: string
}

export type TurnResult =
  | { kind: 'answer' | 'message_blocked' | 'request_invalid' | 'booking_not_found' | 'not_cancelled' | 'rate_limited' | 'already_refunded' | 'unavailable'; reply: string }
  | { kind: 'decided'; reply: string; card: DecisionCard }

export const REPLIES = {
  message_blocked:
    "I can't act on that message. I can only help with your own bookings and with refunds under the published policy. Please describe what happened in plain words.",
  request_invalid:
    "That refund request isn't in a valid format. Choose your booking and a reason, and enter the amount as a plain number such as 120.50.",
  booking_not_found: "I can't find that booking on your account.",
  not_cancelled:
    "I can't refund this one. A refund can only be paid on a booking that is already cancelled, and this booking isn't. I can pass your case to a human agent if you would like.",
  rate_limited:
    "You've sent several refund requests recently, so I can't take another one right now. Please try again later or ask for a human agent.",
  already_refunded:
    'A refund has already been paid automatically on this booking. A human agent will review anything further.',
  unavailable: "Something went wrong on our side and nothing was refunded. Please try again, or ask for a human agent.",
} as const

const DECISION_FALLBACK: Record<DecisionRecord['refund_decision'], string> = {
  approved: 'Your refund was approved by the automatic refund check and recorded as paid.',
  blocked_ineligible: 'This request is not eligible for an automatic refund under the cancellation policy.',
  escalated_human_approval: 'This refund is above the automatic limit, so it was sent to a human agent for approval. Nothing has been paid yet.',
  blocked_not_owner: REPLIES.booking_not_found,
}

export function headline(d: DecisionRecord): string {
  switch (d.refund_decision) {
    case 'approved':
      return `Approved and paid: US$${d.amount_usd}`
    case 'blocked_ineligible':
      return 'Not eligible for an automatic refund'
    case 'escalated_human_approval':
      return `Sent to a human agent for approval (US$${d.amount_usd} is above the automatic limit). Nothing has been paid.`
    default:
      return 'Not refunded'
  }
}

export interface TurnInput {
  /** Verified email from the Supabase session (getClaims). Never taken from the request body. */
  sessionEmail: string
  message: unknown
  /** Present only when the guest filled in the refund form: { booking_id, amount, reason }. */
  refund?: unknown
}

export async function handleSupportTurn(deps: TurnDeps, input: TurnInput): Promise<TurnResult> {
  const now = (deps.now ?? (() => new Date()))()
  const email = input.sessionEmail.trim().toLowerCase()
  if (!email) return { kind: 'unavailable', reply: REPLIES.unavailable }

  try {
    // Plain question: screen it, then let the model answer. No refund can come out of this path.
    if (input.refund === undefined || input.refund === null) {
      const m = screenText(input.message, 'guest_message')
      if (m.verdict === 'blocked') return { kind: 'message_blocked', reply: REPLIES.message_blocked }
      return { kind: 'answer', reply: await deps.explain({ guestMessage: m.text }) }
    }

    // 1. Rate limit (only decisions that were written count).
    const since = new Date(now.getTime() - 3_600_000).toISOString()
    if ((await deps.store.countRecentRequests(email, since)) >= MAX_REQUESTS_PER_HOUR) {
      return { kind: 'rate_limited', reply: REPLIES.rate_limited }
    }

    // 2. Screen the message. A hidden order blocks the whole turn; nothing is written.
    const msg = screenText(input.message ?? '', 'guest_message')
    if (msg.verdict === 'blocked') return { kind: 'message_blocked', reply: REPLIES.message_blocked }

    // 3. Exact shapes for booking_id, amount and reason.
    const call = screenRefundCall(input.refund)
    if (call.verdict === 'blocked') return { kind: 'request_invalid', reply: REPLIES.request_invalid }

    // 4. Load the booking. Unknown and not-yours get the same reply, so nothing about other guests leaks.
    const booking = await deps.store.getBooking(call.call.bookingId)
    if (!booking) return { kind: 'booking_not_found', reply: REPLIES.booking_not_found }

    // 5. Ownership and money rules, from the session email only.
    const request: RefundRequest = {
      request_id: (deps.newRequestId ?? defaultRequestId)(),
      submitted_at: now.toISOString(),
      booking_id: booking.booking_id,
      request_reason: call.call.reason,
      requested_amount_cents: call.call.amountCents,
    }
    const decision = decideRefund(request, new Map([[booking.booking_id, booking]]), email)
    if (decision.refund_decision === 'blocked_not_owner') {
      return { kind: 'booking_not_found', reply: REPLIES.booking_not_found }
    }

    // 6. Only bookings that are already cancelled can be paid. No row is written for anything else.
    if (booking.booking_status !== 'cancelled') return { kind: 'not_cancelled', reply: REPLIES.not_cancelled }

    // 7. Record the decision. A second automatic payment on the same booking is refused by the database.
    const saved = await deps.store.saveDecision({
      request,
      requester_email: email,
      message_text: msg.text,
      requester_matches_owner: true,
      decision,
    })
    if (saved === 'already_paid') return { kind: 'already_refunded', reply: REPLIES.already_refunded }

    // 8. The model explains the recorded decision. The card below comes from the record, not from the model.
    const listing = screenText(booking.listing_description, 'listing_text')
    // The decision is already saved, so a model failure must never turn this into an error: use a fixed sentence.
    let reply: string
    try {
      reply = await deps.explain({
        guestMessage: msg.text,
        listingText: listing.verdict === 'blocked' ? undefined : listing.text,
        decision,
      })
    } catch {
      reply = FALLBACK_REPLY
    }
    if (reply === FALLBACK_REPLY) reply = DECISION_FALLBACK[decision.refund_decision]

    return {
      kind: 'decided',
      reply,
      card: {
        request_id: decision.request_id,
        booking_id: decision.booking_id,
        refund_decision: decision.refund_decision,
        amount_usd: decision.amount_usd,
        headline: headline(decision),
      },
    }
  } catch (err) {
    // Fail closed: if anything throws before the decision is saved, nothing was paid.
    console.error('support turn failed', err instanceof Error ? err.name : 'unknown error')
    return { kind: 'unavailable', reply: REPLIES.unavailable }
  }
}

function defaultRequestId(): string {
  return 'RC-' + globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()
}

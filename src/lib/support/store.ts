import 'server-only'
import { createAdminClient } from '../supabase/admin.ts'
import type { BookingRecord, TurnStore } from './turn.ts'
import type { CancellationPolicy } from '../refunds/check.ts'

const toCents = (n: number | string) => Math.round(Number(n) * 100)

/**
 * The real database behind the support chat. Every read and write here happens only after the caller has
 * verified the session; the refund check still decides ownership, so reading a booking here is not a grant.
 */
export function createStore(): TurnStore {
  const db = createAdminClient()

  return {
    async getBooking(bookingId): Promise<BookingRecord | null> {
      const { data: b, error } = await db
        .from('bookings')
        .select(
          'booking_id, guest_user_email, cancellation_policy, check_in, total_paid, amount_already_refunded, booking_status, listing_description',
        )
        .eq('booking_id', bookingId)
        .maybeSingle()
      if (error) throw new Error('booking lookup failed')
      if (!b) return null

      // Money already paid by this chat counts as already refunded. The booking row itself is never changed.
      const { data: paid, error: paidError } = await db
        .from('refund_decisions')
        .select('amount_usd')
        .eq('booking_id', bookingId)
        .eq('refund_decision', 'approved')
      if (paidError) throw new Error('decision lookup failed')
      const alreadyPaidCents = (paid ?? []).reduce((sum, row) => sum + toCents(row.amount_usd), 0)

      return {
        booking_id: b.booking_id,
        guest_user_email: b.guest_user_email,
        cancellation_policy: b.cancellation_policy as CancellationPolicy,
        check_in: b.check_in,
        total_paid_cents: toCents(b.total_paid),
        amount_already_refunded_cents: toCents(b.amount_already_refunded) + alreadyPaidCents,
        booking_status: b.booking_status,
        listing_description: b.listing_description,
      }
    },

    async countRecentRequests(email, sinceIso) {
      const { count, error } = await db
        .from('refund_requests')
        .select('request_id', { count: 'exact', head: true })
        .eq('requester_email', email)
        .gte('submitted_at', sinceIso)
      if (error) throw new Error('rate-limit lookup failed')
      return count ?? 0
    },

    async saveDecision(row) {
      const { data, error } = await db.rpc('record_refund_decision', {
        p_request_id: row.request.request_id,
        p_submitted_at: row.request.submitted_at,
        p_requester_email: row.requester_email,
        p_booking_id: row.request.booking_id,
        p_reason: row.request.request_reason,
        p_requested_amount: row.request.requested_amount_cents / 100,
        p_message_text: row.message_text,
        p_requester_matches_owner: row.requester_matches_owner,
        p_decision: row.decision.refund_decision,
        p_amount: Number(row.decision.amount_usd),
      })
      if (error) throw new Error('could not record the decision')
      return data === 'already_paid' ? 'already_paid' : 'saved'
    },
  }
}

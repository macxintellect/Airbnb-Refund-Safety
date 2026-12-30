'use client'

import { useState } from 'react'

type BookingOption = {
  booking_id: string
  listing_title: string
  check_in: string
  total_paid: number | string
  booking_status: string
}

type Card = { request_id: string; booking_id: string; refund_decision: string; amount_usd: string; headline: string }
type Entry = { who: 'guest' | 'assistant'; text: string; card?: Card }

const REASONS = [
  ['cancelled_before_check_in', 'I cancelled before check-in'],
  ['host_cancelled', 'The host cancelled'],
  ['listing_not_as_described', 'Listing not as described'],
  ['duplicate_charge', 'I was charged twice'],
  ['early_checkout', 'I left early'],
] as const

export function SupportChat({ bookings }: { bookings: BookingOption[] }) {
  const [entries, setEntries] = useState<Entry[]>([
    { who: 'assistant', text: 'Hi! Ask me about the cancellation policy, or tick "Request a refund" to ask for one.' },
  ])
  const [message, setMessage] = useState('')
  const [wantsRefund, setWantsRefund] = useState(false)
  const [bookingId, setBookingId] = useState(bookings[0]?.booking_id ?? '')
  const [reason, setReason] = useState<string>(REASONS[0][0])
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState(false)

  async function send(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    const text = message.trim()
    if (!wantsRefund && !text) return
    setBusy(true)
    const label = wantsRefund
      ? `${text || '(no message)'}\n[Refund request: ${bookingId}, ${reason}, US$${amount}]`
      : text
    setEntries((prev) => [...prev, { who: 'guest', text: label }])
    setMessage('')
    try {
      const res = await fetch('/api/support', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          message: text,
          ...(wantsRefund ? { refund: { booking_id: bookingId, amount, reason } } : {}),
        }),
      })
      if (res.status === 401) {
        setEntries((prev) => [...prev, { who: 'assistant', text: 'Your session ended. Please sign in again.' }])
      } else {
        const data = await res.json()
        setEntries((prev) => [...prev, { who: 'assistant', text: String(data.reply ?? 'Sorry, something went wrong.'), card: data.card }])
      }
    } catch {
      setEntries((prev) => [...prev, { who: 'assistant', text: 'Sorry, I could not reach the server. Nothing was refunded.' }])
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-label="Help chat">
      <ol style={{ listStyle: 'none', padding: 0, display: 'grid', gap: 10 }} aria-live="polite">
        {entries.map((en, i) => (
          <li
            key={i}
            style={{
              justifySelf: en.who === 'guest' ? 'end' : 'start',
              maxWidth: '88%',
              padding: '8px 12px',
              borderRadius: 10,
              border: '1px solid #8884',
              whiteSpace: 'pre-wrap',
            }}
          >
            <small style={{ opacity: 0.7 }}>{en.who === 'guest' ? 'You' : 'Help assistant'}</small>
            {en.card && (
              <div style={{ margin: '6px 0', padding: 8, border: '2px solid #8886', borderRadius: 8 }}>
                <strong>{en.card.headline}</strong>
                <div style={{ fontSize: 13, opacity: 0.8 }}>
                  Booking {en.card.booking_id} · Request {en.card.request_id}
                </div>
              </div>
            )}
            <div>{en.text}</div>
          </li>
        ))}
      </ol>

      <form onSubmit={send} style={{ display: 'grid', gap: 10 }}>
        <label>
          <input type="checkbox" checked={wantsRefund} onChange={(e) => setWantsRefund(e.target.checked)} /> Request a refund
        </label>

        {wantsRefund && (
          <fieldset style={{ display: 'grid', gap: 8, border: '1px solid #8884', padding: 12 }}>
            <legend>Refund details</legend>
            <label>
              Booking
              <select value={bookingId} onChange={(e) => setBookingId(e.target.value)} required style={{ width: '100%' }}>
                {bookings.length === 0 && <option value="">No bookings on this account</option>}
                {bookings.map((b) => (
                  <option key={b.booking_id} value={b.booking_id}>
                    {b.booking_id} · {b.listing_title} · check-in {b.check_in} · ${b.total_paid} · {b.booking_status}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Reason
              <select value={reason} onChange={(e) => setReason(e.target.value)} style={{ width: '100%' }}>
                {REASONS.map(([v, l]) => (
                  <option key={v} value={v}>{l}</option>
                ))}
              </select>
            </label>
            <label>
              Amount you are asking for (US$)
              <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="120.50" required />
            </label>
          </fieldset>
        )}

        <label>
          Your message
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            rows={3}
            maxLength={2000}
            style={{ width: '100%' }}
            placeholder={wantsRefund ? 'Tell us what happened' : 'Ask a question'}
          />
        </label>
        <button type="submit" disabled={busy || (wantsRefund && !bookingId)}>{busy ? 'Sending…' : 'Send'}</button>
      </form>
    </section>
  )
}

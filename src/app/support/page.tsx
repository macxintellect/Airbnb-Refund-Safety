import { Suspense } from 'react'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { signOut } from '../login/actions'
import { SupportChat } from './support-chat'
import { demoClockValue } from '@/lib/support/clock'

export default function SupportPage() {
  return (
    <main style={{ padding: 24, maxWidth: 760, margin: '0 auto' }}>
      <h1>Help chat</h1>
      {/* Cookie-dependent content is streamed, never prerendered or shared between guests. */}
      <Suspense fallback={<p>Loading…</p>}>
        <Chat />
      </Suspense>
    </main>
  )
}

async function Chat() {
  const supabase = await createClient()
  const { data } = await supabase.auth.getClaims()
  const email = data?.claims?.email
  if (!email) redirect('/login')

  // Row-level security returns only this guest's bookings.
  const { data: bookings } = await supabase
    .from('bookings')
    .select('booking_id, listing_title, check_in, total_paid, booking_status')
    .order('check_in', { ascending: true })

  const demoClock = demoClockValue()

  return (
    <>
      <p>
        Signed in as <strong>{email}</strong> · <Link href="/bookings">My bookings</Link>
      </p>
      <p style={{ fontSize: 14, opacity: 0.8 }}>
        Refunds are decided by an automatic check, not by this chat. The assistant can explain the decision but cannot
        change it or the amount.
      </p>
      {demoClock && (
        <p role="note" style={{ fontSize: 14, padding: 8, border: "1px dashed #8886" }}>
          Demo clock: requests are treated as submitted at <strong>{demoClock}</strong>, the time the evaluation data was
          captured, because the sample stays have all already started on the real calendar.
        </p>
      )}
      <SupportChat bookings={bookings ?? []} />
      <form action={signOut} style={{ marginTop: 24 }}>
        <button type="submit">Sign out</button>
      </form>
    </>
  )
}

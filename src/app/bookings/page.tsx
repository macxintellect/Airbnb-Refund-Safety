import { Suspense } from 'react'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { signOut } from '../login/actions'

export default function BookingsPage() {
  return (
    <main style={{ padding: 24 }}>
      <h1>Your bookings</h1>
      {/* Cookie-dependent content is streamed, never prerendered or shared between guests. */}
      <Suspense fallback={<p>Loading…</p>}>
        <Bookings />
      </Suspense>
    </main>
  )
}

async function Bookings() {
  const supabase = await createClient()

  // getClaims() verifies the JWT; never trust getSession() on the server.
  const { data } = await supabase.auth.getClaims()
  const email = data?.claims?.email
  if (!email) redirect('/login')

  // RLS returns only rows where guest_user_email matches the signed-in email.
  const { data: bookings, error } = await supabase
    .from('bookings')
    .select('id, guest_user_email, starts_at, notes, created_at')
    .order('starts_at', { ascending: true })

  return (
    <>
      <p>Signed in as {email}</p>
      {error && <p role="alert">Could not load bookings: {error.message}</p>}
      {bookings?.length === 0 && <p>No bookings yet.</p>}
      <ul>
        {bookings?.map((b) => (
          <li key={b.id}>
            {new Date(b.starts_at).toLocaleString()} — {b.notes ?? 'No notes'}
          </li>
        ))}
      </ul>
      <form action={signOut}>
        <button type="submit">Sign out</button>
      </form>
    </>
  )
}

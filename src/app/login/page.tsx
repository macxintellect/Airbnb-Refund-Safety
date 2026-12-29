import { Suspense } from 'react'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { GuestSignIn } from './guest-sign-in'

export default function LoginPage() {
  return (
    <main style={{ padding: 24 }}>
      <h1>Guest sign-in</h1>
      <p>Enter your email and we’ll send you a one-time code. No password needed.</p>
      <Suspense fallback={null}>
        <SignInOrRedirect />
      </Suspense>
    </main>
  )
}

async function SignInOrRedirect() {
  const supabase = await createClient()
  const { data } = await supabase.auth.getClaims()
  if (data?.claims) redirect('/bookings')
  return <GuestSignIn />
}

'use client'

import { useActionState } from 'react'
import { passwordSignIn, type PasswordState } from './actions'

const initial: PasswordState = {}

export function PasswordSignIn() {
  const [state, action, pending] = useActionState(passwordSignIn, initial)
  return (
    <form action={action} style={{ display: 'grid', gap: 12, maxWidth: 360 }}>
      <label>
        Email
        <input name="email" type="email" autoComplete="username" required />
      </label>
      <label>
        Password
        <input name="password" type="password" autoComplete="current-password" required />
      </label>
      <button type="submit" disabled={pending}>{pending ? 'Signing in…' : 'Sign in with password'}</button>
      {state.error && <p role="alert" style={{ color: 'crimson' }}>{state.error}</p>}
    </form>
  )
}

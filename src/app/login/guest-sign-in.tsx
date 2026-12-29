'use client'

import { useActionState } from 'react'
import { sendCode, verifyCode, type LoginState } from './actions'

const initial: LoginState = { step: 'email', email: '' }

export function GuestSignIn() {
  const [sendState, sendAction, sending] = useActionState(sendCode, initial)
  const [verifyState, verifyAction, verifying] = useActionState(verifyCode, sendState)

  // After a code is sent, show the verify form; its own errors take over once submitted.
  const onCodeStep = sendState.step === 'code'
  const error = onCodeStep ? verifyState.error : sendState.error

  return (
    <form action={onCodeStep ? verifyAction : sendAction} style={{ display: 'grid', gap: 12, maxWidth: 360 }}>
      {onCodeStep ? (
        <>
          <p>We emailed a code to <strong>{sendState.email}</strong>.</p>
          <input type="hidden" name="email" value={sendState.email} />
          <label>
            Code
            <input name="token" inputMode="numeric" autoComplete="one-time-code" required />
          </label>
          <button type="submit" disabled={verifying}>{verifying ? 'Verifying…' : 'Continue as guest'}</button>
        </>
      ) : (
        <>
          <label>
            Email
            <input name="email" type="email" autoComplete="email" required defaultValue={sendState.email} />
          </label>
          <button type="submit" disabled={sending}>{sending ? 'Sending…' : 'Email me a code'}</button>
        </>
      )}
      {error && <p role="alert" style={{ color: 'crimson' }}>{error}</p>}
    </form>
  )
}

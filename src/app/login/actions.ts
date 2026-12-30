'use server'

import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'

export type LoginState = {
  step: 'email' | 'code'
  email: string
  error?: string
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function normalizeEmail(value: FormDataEntryValue | null) {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

// Step 1: email the guest a one-time code. Creates the user if new.
export async function sendCode(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const email = normalizeEmail(formData.get('email'))
  if (!EMAIL_RE.test(email)) {
    return { step: 'email', email, error: 'Enter a valid email address.' }
  }

  const supabase = await createClient()
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: true },
  })
  if (error) {
    return { step: 'email', email, error: error.message }
  }
  return { step: 'code', email }
}

// Step 2: verify the code. The session cookie is set on success.
export async function verifyCode(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const email = normalizeEmail(formData.get('email'))
  const token = String(formData.get('token') ?? '').trim()
  if (!/^\d{6,10}$/.test(token)) {
    return { step: 'code', email, error: 'Enter the code from your email.' }
  }

  const supabase = await createClient()
  const { error } = await supabase.auth.verifyOtp({ email, token, type: 'email' })
  if (error) {
    return { step: 'code', email, error: error.message }
  }
  redirect('/bookings')
}

export async function signOut() {
  const supabase = await createClient()
  await supabase.auth.signOut()
  redirect('/login')
}

export type PasswordState = { error?: string }

// Password sign-in for the pre-made demo guest accounts (guest01..guest40). The guest's email is still the
// verified Supabase session email, so the ownership check works exactly as with the emailed code.
export async function passwordSignIn(_prev: PasswordState, formData: FormData): Promise<PasswordState> {
  const email = normalizeEmail(formData.get('email'))
  const password = String(formData.get('password') ?? '')
  if (!EMAIL_RE.test(email) || !password) {
    return { error: 'Enter your email and password.' }
  }
  const supabase = await createClient()
  const { error } = await supabase.auth.signInWithPassword({ email, password })
  if (error) {
    // One message for every failure, so the form cannot be used to find out which emails have accounts.
    return { error: 'That email and password did not work.' }
  }
  redirect('/support')
}

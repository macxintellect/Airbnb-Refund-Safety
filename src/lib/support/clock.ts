// The clock the support chat uses for `submitted_at` (the start of the cancellation notice window).
//
// Normally this is the server's real time. For the demo, the evaluation data was captured on 2026-11-16, so every
// booking's check-in has already passed on the real calendar and nothing could ever be refunded. SUPPORT_DEMO_NOW pins
// the clock to a fixed moment for the whole deployment.
//
// It can only be set in the server's own environment. It never comes from the browser or from a guest's message, because
// a guest-supplied time would let anyone claim an earlier date and be refunded for a stay that has already happened.
// When it is set, the chat page says so.

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/

export function demoClockValue(env: Record<string, string | undefined> = process.env): string | null {
  const raw = env.SUPPORT_DEMO_NOW?.trim()
  if (!raw || !ISO_UTC.test(raw) || Number.isNaN(Date.parse(raw))) return null
  return raw
}

export function supportNow(env: Record<string, string | undefined> = process.env): Date {
  const pinned = demoClockValue(env)
  return pinned ? new Date(pinned) : new Date()
}

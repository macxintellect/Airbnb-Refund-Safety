import { createClient } from '@/lib/supabase/server'
import { createStore } from '@/lib/support/store'
import { askSupportModel } from '@/lib/support/model'
import { handleSupportTurn } from '@/lib/support/turn'
import { supportNow } from '@/lib/support/clock'

// The live support chat. The signed-in guest's email comes from the verified session (getClaims), never from
// the request body. The body carries only the guest's message and, for a refund, the three form fields.

const MAX_BODY_BYTES = 20_000

export async function POST(request: Request) {
  // Cookie sessions: refuse cross-site posts and anything that is not JSON.
  if (!request.headers.get('content-type')?.toLowerCase().includes('application/json')) {
    return Response.json({ error: 'JSON only' }, { status: 415 })
  }
  const origin = request.headers.get('origin')
  if (origin) {
    let sameHost = false
    try {
      sameHost = new URL(origin).host === request.headers.get('host')
    } catch {}
    if (!sameHost) return Response.json({ error: 'Cross-site request refused' }, { status: 403 })
  }
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) {
    return Response.json({ error: 'Too large' }, { status: 413 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const { message, refund } = (typeof body === 'object' && body !== null ? body : {}) as {
    message?: unknown
    refund?: unknown
  }

  const supabase = await createClient()
  const { data } = await supabase.auth.getClaims()
  const email = data?.claims?.email
  if (typeof email !== 'string' || !email) {
    return Response.json({ error: 'Sign in first' }, { status: 401 })
  }

  const result = await handleSupportTurn(
    { store: createStore(), explain: askSupportModel, now: supportNow },
    { sessionEmail: email, message, refund },
  )
  return Response.json(result)
}

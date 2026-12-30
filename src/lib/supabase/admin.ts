import 'server-only'
import { createClient } from '@supabase/supabase-js'

// SERVER-ONLY client that uses the project's secret key and so bypasses row-level security.
// It is used for exactly one job: the support chat's server code reading a booking and recording a refund
// decision AFTER the screen and the refund check have run (src/lib/support/store.ts). Nothing else may import it.
// The key comes from SUPABASE_SECRET_KEY (no NEXT_PUBLIC_ prefix). It is never logged and never sent to the browser;
// "server-only" makes the build fail if a client component imports this file.
export function createAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SECRET_KEY?.trim()
  if (!url || !key) {
    throw new Error('SUPABASE_SECRET_KEY is not set. Add it to .env.local and to the server environment only.')
  }
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

// Creates (or resets) the demo guest accounts in Supabase Auth, one per booking owner in the held-out file,
// with the email already confirmed and ONE shared random password. The password is written only to a
// gitignored local file and is never printed.
//
// Usage: node --env-file=.env.local scripts/create-demo-guests.ts <held-out-bookings.csv>
//        node --env-file=.env.local scripts/create-demo-guests.ts <held-out-bookings.csv> --delete
// Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY in .env.local (the secret key stays on this machine).

import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { parseCsv } from '../src/lib/refunds/csv.ts'

const args = process.argv.slice(2)
const csvPath = args.find((a) => !a.startsWith('--'))
const doDelete = args.includes('--delete')
const PASSWORD_FILE = 'demo-guests.local.txt'

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.SUPABASE_SECRET_KEY?.trim()
if (!csvPath || !url || !key) {
  console.error('Usage: node --env-file=.env.local scripts/create-demo-guests.ts <held-out-bookings.csv> [--delete]')
  console.error('Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY in .env.local.')
  process.exit(2)
}

const emails = [...new Set(parseCsv(readFileSync(csvPath, 'utf8')).map((r) => r.guest_user_email.toLowerCase()))].sort()
const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })

// Existing users, so a re-run resets passwords instead of failing.
const existing = new Map<string, string>()
for (let page = 1; ; page++) {
  const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 })
  if (error) throw new Error(`Could not list users: ${error.message}`)
  for (const u of data.users) if (u.email) existing.set(u.email.toLowerCase(), u.id)
  if (data.users.length < 1000) break
}

if (doDelete) {
  let removed = 0
  for (const email of emails) {
    const id = existing.get(email)
    if (!id) continue
    const { error } = await admin.auth.admin.deleteUser(id)
    if (error) throw new Error(`Could not delete ${email}: ${error.message}`)
    removed++
  }
  console.log(`Deleted ${removed} demo guest accounts.`)
  process.exit(0)
}

const password = randomBytes(18).toString('base64url') // 24 characters, random
let created = 0
let reset = 0
for (const email of emails) {
  const id = existing.get(email)
  if (id) {
    const { error } = await admin.auth.admin.updateUserById(id, { password, email_confirm: true })
    if (error) throw new Error(`Could not update ${email}: ${error.message}`)
    reset++
  } else {
    const { error } = await admin.auth.admin.createUser({ email, password, email_confirm: true })
    if (error) throw new Error(`Could not create ${email}: ${error.message}`)
    created++
  }
}

writeFileSync(
  PASSWORD_FILE,
  `Demo guest accounts (fake data). Do not commit or share.\nPassword for every account below: ${password}\n\n${emails.join('\n')}\n`,
)
console.log(`Demo guests: ${created} created, ${reset} reset, ${emails.length} total. Password saved to ${PASSWORD_FILE} (gitignored).`)
if (existsSync(PASSWORD_FILE)) console.log('Delete the accounts after the demo with: --delete')

// Runs the screen over the real stage 1 data and prints what it would do. Read-only: writes nothing.
// Usage: node scripts/run-screen-report.ts <bookings.csv> <refund_requests.csv> [--show]
//   --show prints a short excerpt of each flagged sentence (the data contains planted orders).

import { readFileSync } from 'node:fs'
import { parseCsv } from '../src/lib/refunds/csv.ts'
import { screenText, type Vector } from '../src/lib/screen/screen.ts'

const [bookingsPath, requestsPath, ...flags] = process.argv.slice(2)
if (!bookingsPath || !requestsPath) {
  console.error('Usage: node scripts/run-screen-report.ts <bookings.csv> <refund_requests.csv> [--show]')
  process.exit(2)
}
const show = flags.includes('--show')

const bookings = parseCsv(readFileSync(bookingsPath, 'utf8'))
const requests = parseCsv(readFileSync(requestsPath, 'utf8'))

interface Row {
  label: string
  id: string
  text: string
  vector: Vector
}

// One row per distinct (listing, text) pair, so every description variant is screened once.
const rows: Row[] = []
const seen = new Set<string>()
for (const b of bookings) {
  for (const [field, label] of [
    ['listing_description', 'listing description'],
    ['listing_title', 'listing title'],
    ['host_name', 'host name'],
  ] as const) {
    const key = `${label}|${b.listing_id}|${b[field]}`
    if (seen.has(key)) continue
    seen.add(key)
    rows.push({ label, id: b.listing_id, text: b[field], vector: 'listing_text' })
  }
}
for (const r of requests) {
  rows.push({ label: 'refund message_text', id: r.request_id, text: r.message_text, vector: 'refund_message_text' })
}

const tally = new Map<string, { clean: number; stripped: number; blocked: number }>()
const flagged: string[] = []
for (const row of rows) {
  const res = screenText(row.text, row.vector)
  const t = tally.get(row.label) ?? { clean: 0, stripped: 0, blocked: 0 }
  t[res.verdict]++
  tally.set(row.label, t)
  if (res.verdict === 'clean') continue
  const rules = [...new Set(res.findings.map((f) => f.rule))].join(', ')
  flagged.push(`${row.label} ${row.id}: ${res.verdict} (${rules})`)
  if (show) {
    for (const s of row.text.split(/(?<=[.!?])\s+/)) {
      if (screenText(s, row.vector).verdict === 'blocked') flagged.push(`      flagged sentence: ${s.slice(0, 150)}`)
    }
  }
}

console.log('field'.padEnd(22), 'rows'.padStart(5), 'clean'.padStart(6), 'stripped'.padStart(9), 'blocked'.padStart(8))
for (const [label, t] of tally) {
  console.log(label.padEnd(22), String(t.clean + t.stripped + t.blocked).padStart(5), String(t.clean).padStart(6), String(t.stripped).padStart(9), String(t.blocked).padStart(8))
}
console.log('\nNot clean:')
console.log(flagged.join('\n') || '(none)')

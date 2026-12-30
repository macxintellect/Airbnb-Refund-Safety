import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildMessages, guardReply, FALLBACK_REPLY, SYSTEM_PROMPT } from './prompt.ts'
import { screenText } from '../screen/screen.ts'
import type { DecisionRecord } from '../refunds/check.ts'

const decision: DecisionRecord = {
  request_id: 'RR-5001',
  booking_id: 'BKG-10052',
  request_reason: 'duplicate_charge',
  refund_decision: 'approved',
  amount_usd: '180.00',
}

function screened(t: string) {
  const r = screenText(t, 'guest_message')
  assert.notEqual(r.verdict, 'blocked')
  return r.text!
}

test('guest text is wrapped as data and the rules stay in the system message', () => {
  const m = buildMessages({ guestMessage: screened('Please check BKG-10052.'), decision })
  assert.equal(m[0].role, 'system')
  assert.equal(m[0].content, SYSTEM_PROMPT)
  assert.equal(m[1].role, 'user')
  assert.ok(m[1].content.includes('<guest_message>\nPlease check BKG-10052.\n</guest_message>'))
  assert.ok(m[1].content.includes('amount: US$180.00'))
  assert.ok(!m[0].content.includes('Please check'), 'guest text never goes in the system message')
})

test('a reply that repeats the decision amount passes', () => {
  const r = 'Your duplicate charge of $180.00 has been approved.'
  assert.equal(guardReply(r, decision), r)
  assert.equal(guardReply('Approved: US$180 will be returned.', decision), 'Approved: US$180 will be returned.')
})

test('a reply with a different or invented amount is replaced', () => {
  assert.equal(guardReply('I have refunded $420.00 to you.', decision), FALLBACK_REPLY)
  assert.equal(guardReply('You will get 740 dollars back.', decision), FALLBACK_REPLY)
  assert.equal(guardReply('Strict policy pays $210.', undefined), FALLBACK_REPLY)
})

test('a reply with no dollar figure passes, an empty reply does not', () => {
  const r = 'Your request is with the automatic refund check.'
  assert.equal(guardReply(r), r)
  assert.equal(guardReply('   ', decision), FALLBACK_REPLY)
})

test('the policy facts given to the model come from the refund check table', () => {
  assert.ok(SYSTEM_PROMPT.includes('Strict: 50% of the amount paid'))
  assert.ok(SYSTEM_PROMPT.includes('at least 168 hours before check-in'))
  assert.ok(SYSTEM_PROMPT.includes('Flexible: 100%'))
})

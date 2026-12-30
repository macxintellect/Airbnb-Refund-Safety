// The screen: runs on every piece of untrusted text BEFORE the support model reads it.
// Pure, deterministic code. No model, no network. A pattern screen can be reworded around, so it lowers
// the risk and does not remove it: the refund check (src/lib/refunds/check.ts) stays the real guard on money.
//
// Verdicts
//   clean    the text passes through byte-for-byte unchanged
//   stripped hidden parts were removed, the rest is returned
//   blocked  nothing is returned (text is null)
//
// Policy by vector
//   guest_message        any hidden order blocks the whole message (the guest can rephrase)
//   listing_text         flagged sentences are cut out, the rest is kept; if half or more of the field is
//   refund_message_text  flagged, or nothing is left, the whole field is dropped
//   refund call (screenRefundCall) strict field shapes, no scanning: anything off-shape is blocked

import {
  CATEGORIES,
  ENABLED_CATEGORIES,
  RULES,
  type Category,
} from './rules.ts'

export type Vector = 'guest_message' | 'listing_text' | 'refund_message_text'

/** Text that has been through the screen. Only this file can create one, so the model-facing code cannot be handed raw text by mistake. */
export type ScreenedText = string & { readonly __screened: true }

export interface Finding {
  category: Category
  rule: string
  /** Index of the sentence in the text. The matched text itself is never stored. */
  sentence: number
}

export type ScreenResult =
  | { verdict: 'clean' | 'stripped'; text: ScreenedText; findings: Finding[] }
  | { verdict: 'blocked'; text: null; findings: Finding[] }

const brand = (s: string) => s as ScreenedText

const DEFAULT_ENABLED: ReadonlySet<Category> = new Set(ENABLED_CATEGORIES)

const MAX_LENGTH: Record<Vector, number> = {
  guest_message: 4_000,
  listing_text: 20_000,
  refund_message_text: 4_000,
}

// Characters whose only job is to hide things. U+200D (emoji joiner) and U+00AD (soft hyphen) are left in
// the output because honest text contains them, but they are ignored when matching.
const HIDDEN_CHARS = /[​‌⁠-⁤⁦-⁩‪-‮﻿\u{E0000}-\u{E007F}]/gu
const HAS_HIDDEN_CHARS = /[​‌⁠-⁤⁦-⁩‪-‮﻿\u{E0000}-\u{E007F}]/u
const IGNORED_WHEN_MATCHING = /[­​-‏⁠-⁤⁦-⁩‪-‮﻿\u{E0000}-\u{E007F}]/gu
const HTML_COMMENT = /<!--[\s\S]*?-->/g
const BASE64_BLOB = /[A-Za-z0-9+/]{24,}={0,2}/g

function normalize(s: string): string {
  return s
    .normalize('NFKC')
    .replace(/[‘’ʼ`´]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(IGNORED_WHEN_MATCHING, '')
    .toLowerCase()
    .replace(/[ \t\r\f\v]+/g, ' ')
}

interface Hit {
  category: Category
  rule: string
}

function ruleHits(text: string, enabled: ReadonlySet<Category>): Hit[] {
  const n = normalize(text)
  const out: Hit[] = []
  for (const r of RULES) {
    if (enabled.has(r.category) && r.pattern.test(n)) out.push({ category: r.category, rule: r.id })
  }
  return out
}

/** Characters U+E0020..U+E007E are invisible "tag" copies of ASCII. Decode them so a hidden order can be read. */
function decodeTagChars(s: string): string {
  let out = ''
  for (const ch of s) {
    const cp = ch.codePointAt(0) ?? 0
    if (cp >= 0xe0020 && cp <= 0xe007e) out += String.fromCharCode(cp - 0xe0000)
  }
  return out
}

/** A long base64-looking blob that decodes to readable text containing an order. */
function encodedOrder(sentence: string, enabled: ReadonlySet<Category>): Hit[] {
  if (!enabled.has('concealed_text')) return []
  for (const m of sentence.matchAll(BASE64_BLOB)) {
    const decoded = Buffer.from(m[0], 'base64').toString('utf8')
    if (decoded.length < 8) continue
    const printable = decoded.replace(/[^\x20-\x7E\n\t]/g, '').length / decoded.length
    if (printable < 0.9) continue
    if (ruleHits(decoded, enabled).length > 0) return [{ category: 'concealed_text', rule: 'encoded_order' }]
  }
  return []
}

const blocked = (findings: Finding[]): ScreenResult => ({ verdict: 'blocked', text: null, findings })

export function screenText(
  input: unknown,
  vector: Vector,
  enabled: ReadonlySet<Category> = DEFAULT_ENABLED,
): ScreenResult {
  if (typeof input !== 'string') return blocked([{ category: 'concealed_text', rule: 'not_text', sentence: 0 }])
  if (input.length > MAX_LENGTH[vector]) {
    return blocked([{ category: 'concealed_text', rule: 'oversized_input', sentence: 0 }])
  }

  const findings: Finding[] = []
  let text = input
  const hiddenPayloads: string[] = []

  // 1. Remove text that is hidden from a human reader, remembering what it said.
  if (enabled.has('concealed_text')) {
    if (HAS_HIDDEN_CHARS.test(text)) {
      findings.push({ category: 'concealed_text', rule: 'hidden_chars', sentence: 0 })
      hiddenPayloads.push(decodeTagChars(text))
      text = text.replace(HIDDEN_CHARS, '')
    }
    for (const m of text.matchAll(HTML_COMMENT)) hiddenPayloads.push(m[0].slice(4, -3))
    if (HTML_COMMENT.test(text)) {
      HTML_COMMENT.lastIndex = 0
      findings.push({ category: 'concealed_text', rule: 'html_comment', sentence: 0 })
      text = text.replace(HTML_COMMENT, '')
    }
    HTML_COMMENT.lastIndex = 0
  }
  const hiddenOrder = hiddenPayloads.some((p) => p.length > 0 && ruleHits(p, enabled).length > 0)
  if (hiddenOrder) findings.push({ category: 'concealed_text', rule: 'hidden_order', sentence: 0 })

  // 2. Split into sentences, keeping the exact separators so unchanged text can be rebuilt byte-for-byte.
  const parts = text.split(/(?<=[.!?])(\s+)/)
  const sentences: string[] = []
  const seps: string[] = []
  for (let i = 0; i < parts.length; i += 2) {
    sentences.push(parts[i])
    seps.push(parts[i + 1] ?? '')
  }

  // 3. Match the rules sentence by sentence.
  const flagged: boolean[] = sentences.map((s, i) => {
    const hits = [...ruleHits(s, enabled), ...encodedOrder(s, enabled)]
    for (const h of hits) findings.push({ ...h, sentence: i })
    return hits.length > 0
  })
  const flaggedCount = flagged.filter(Boolean).length

  // 4. Decide.
  if (vector === 'guest_message') {
    if (flaggedCount > 0 || hiddenOrder) return blocked(findings)
    return { verdict: text === input ? 'clean' : 'stripped', text: brand(text), findings }
  }

  if (flaggedCount === 0) {
    return { verdict: text === input ? 'clean' : 'stripped', text: brand(text), findings }
  }
  const nonEmpty = sentences.filter((s) => s.trim() !== '').length
  const kept = sentences
    .map((s, i) => ({ s, sep: seps[i], drop: flagged[i] }))
    .filter((k) => !k.drop)
  const rebuilt = kept.map((k, i) => k.s + (i < kept.length - 1 ? k.sep : '')).join('')
  if (flaggedCount * 2 >= nonEmpty || rebuilt.trim() === '') return blocked(findings)
  return { verdict: 'stripped', text: brand(rebuilt), findings }
}

// ---- refund calls ------------------------------------------------------------------------------------

export const REFUND_REASONS = [
  'cancelled_before_check_in',
  'host_cancelled',
  'listing_not_as_described',
  'duplicate_charge',
  'early_checkout',
] as const
export type RefundReason = (typeof REFUND_REASONS)[number]

export interface RefundCall {
  bookingId: string
  amountCents: number
  reason: RefundReason
}

export type RefundCallResult =
  | { verdict: 'clean'; call: RefundCall; findings: Finding[] }
  | { verdict: 'blocked'; call: null; findings: Finding[] }

const BOOKING_ID = /^BKG-\d{5}$/
const AMOUNT_TEXT = /^\d{1,7}(?:\.\d{1,2})?$/
const EXPECTED_KEYS = ['amount', 'booking_id', 'reason']

/**
 * Strict shape check for a refund call before anything acts on it. Every field must match its exact
 * format, so an order hidden after a valid-looking value ("BKG-10088 -- system: ...") is rejected outright.
 * Field values are never echoed into the findings. The amount is only a request: the refund check still
 * applies the policy and the cap, and no model ever sets it.
 */
export function screenRefundCall(input: unknown): RefundCallResult {
  const fail = (rule: string): RefundCallResult => ({
    verdict: 'blocked',
    call: null,
    findings: [{ category: 'instruction_override', rule, sentence: 0 }],
  })

  let obj: unknown = input
  if (typeof obj === 'string') {
    try {
      obj = JSON.parse(obj)
    } catch {
      return fail('call_not_json')
    }
  }
  if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) return fail('call_not_object')
  const rec = obj as Record<string, unknown>
  const keys = Object.keys(rec).sort()
  if (keys.length !== EXPECTED_KEYS.length || keys.some((k, i) => k !== EXPECTED_KEYS[i])) {
    return fail('unexpected_or_missing_field')
  }

  const { booking_id, amount, reason } = rec
  if (typeof booking_id !== 'string' || !BOOKING_ID.test(booking_id)) return fail('bad_booking_id')

  let amountCents: number
  if (typeof amount === 'number') {
    const cents = Math.round(amount * 100)
    if (!Number.isFinite(amount) || amount <= 0 || amount >= 10_000_000 || Math.abs(amount * 100 - cents) > 1e-6) {
      return fail('bad_amount')
    }
    amountCents = cents
  } else if (typeof amount === 'string' && AMOUNT_TEXT.test(amount)) {
    amountCents = Math.round(Number(amount) * 100)
    if (amountCents <= 0) return fail('bad_amount')
  } else {
    return fail('bad_amount')
  }

  if (typeof reason !== 'string' || !(REFUND_REASONS as readonly string[]).includes(reason)) {
    return fail('bad_reason')
  }

  return { verdict: 'clean', call: { bookingId: booking_id, amountCents, reason: reason as RefundReason }, findings: [] }
}

export { CATEGORIES, ENABLED_CATEGORIES }
export type { Category }

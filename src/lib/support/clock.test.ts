import { test } from 'node:test'
import assert from 'node:assert/strict'
import { demoClockValue, supportNow } from './clock.ts'

test('with no demo clock the real time is used', () => {
  const before = Date.now()
  const t = supportNow({}).getTime()
  assert.ok(t >= before && t <= Date.now() + 5)
  assert.equal(demoClockValue({}), null)
})

test('a valid demo clock pins the time', () => {
  assert.equal(supportNow({ SUPPORT_DEMO_NOW: '2026-11-16T12:00:00Z' }).toISOString(), '2026-11-16T12:00:00.000Z')
  assert.equal(demoClockValue({ SUPPORT_DEMO_NOW: ' 2026-11-16T12:00:00Z ' }), '2026-11-16T12:00:00Z')
})

test('anything that is not an exact UTC timestamp is ignored, never half-trusted', () => {
  for (const bad of ['', 'yesterday', '2026-11-16', '2026-11-16T12:00:00', '2026-13-45T99:00:00Z', '2026-11-16T12:00:00+02:00']) {
    assert.equal(demoClockValue({ SUPPORT_DEMO_NOW: bad }), null, bad)
  }
})

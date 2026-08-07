import { describe, expect, it } from 'vitest'

import { clientKey, rateLimit } from '../rate-limit'

/**
 * The limiter guards the OTP endpoint, which is the SMS-pumping surface.
 * A bug here costs real money, so the boundary conditions are tested
 * explicitly rather than assumed.
 */

const uniqueKey = () => `test-${Math.random().toString(36).slice(2)}`

describe('rateLimit', () => {
  it('allows exactly `limit` requests, then blocks', async () => {
    const key = uniqueKey()
    for (let i = 0; i < 3; i++) {
      const r = await rateLimit(key, { limit: 3, windowSec: 60 })
      expect(r.ok).toBe(true)
    }
    const blocked = await rateLimit(key, { limit: 3, windowSec: 60 })
    expect(blocked.ok).toBe(false)
  })

  it('reports remaining accurately', async () => {
    const key = uniqueKey()
    expect((await rateLimit(key, { limit: 3, windowSec: 60 })).remaining).toBe(2)
    expect((await rateLimit(key, { limit: 3, windowSec: 60 })).remaining).toBe(1)
    expect((await rateLimit(key, { limit: 3, windowSec: 60 })).remaining).toBe(0)
  })

  it('supplies a positive Retry-After when blocked', async () => {
    const key = uniqueKey()
    await rateLimit(key, { limit: 1, windowSec: 60 })
    const blocked = await rateLimit(key, { limit: 1, windowSec: 60 })
    expect(blocked.ok).toBe(false)
    expect(blocked.retryAfterSec).toBeGreaterThan(0)
    expect(blocked.retryAfterSec).toBeLessThanOrEqual(60)
  })

  it('isolates buckets per key — one caller cannot exhaust another', async () => {
    const a = uniqueKey()
    const b = uniqueKey()
    await rateLimit(a, { limit: 1, windowSec: 60 })
    expect((await rateLimit(a, { limit: 1, windowSec: 60 })).ok).toBe(false)
    expect((await rateLimit(b, { limit: 1, windowSec: 60 })).ok).toBe(true)
  })

  it('resets once the window elapses', async () => {
    const key = uniqueKey()
    await rateLimit(key, { limit: 1, windowSec: 1 })
    expect((await rateLimit(key, { limit: 1, windowSec: 1 })).ok).toBe(false)
    await new Promise((r) => setTimeout(r, 1100))
    expect((await rateLimit(key, { limit: 1, windowSec: 1 })).ok).toBe(true)
  })

  it('stays blocked for the whole window, not just one call', async () => {
    const key = uniqueKey()
    await rateLimit(key, { limit: 1, windowSec: 60 })
    for (let i = 0; i < 5; i++) {
      expect((await rateLimit(key, { limit: 1, windowSec: 60 })).ok).toBe(false)
    }
  })
})

describe('clientKey', () => {
  it('takes the first X-Forwarded-For entry (the original client)', () => {
    const req = new Request('http://x', {
      headers: { 'x-forwarded-for': '203.0.113.5, 70.41.3.18' },
    })
    expect(clientKey(req)).toBe('203.0.113.5')
  })

  it('falls back to X-Real-IP', () => {
    const req = new Request('http://x', { headers: { 'x-real-ip': '203.0.113.9' } })
    expect(clientKey(req)).toBe('203.0.113.9')
  })

  it('returns a stable placeholder when no headers are present', () => {
    expect(clientKey(new Request('http://x'))).toBe('unknown')
  })

  it('does not crash on a malformed header', () => {
    const req = new Request('http://x', { headers: { 'x-forwarded-for': ',,,' } })
    expect(typeof clientKey(req)).toBe('string')
  })
})

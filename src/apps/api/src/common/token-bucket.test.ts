import { describe, expect, test } from 'bun:test'
import { TokenBucket } from './token-bucket'

const T0 = 1_000_000

describe('TokenBucket (capacity 10, 5 tokens per second)', () => {
  test('ten takes at one instant succeed and the 11th is refused with Retry-After >= 1', () => {
    const bucket = new TokenBucket()
    for (let i = 0; i < 10; i += 1) expect(bucket.take(T0)).toEqual({ ok: true })
    const refused = bucket.take(T0)
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.retryAfterSeconds).toBeGreaterThanOrEqual(1)
  })

  test('199 ms after the bucket emptied nothing is allowed, 200 ms allows exactly one more', () => {
    const bucket = new TokenBucket()
    for (let i = 0; i < 10; i += 1) bucket.take(T0)
    expect(bucket.take(T0 + 199).ok).toBe(false)
    expect(bucket.take(T0 + 200)).toEqual({ ok: true })
    expect(bucket.take(T0 + 200).ok).toBe(false)
  })

  test('refill is capped at the capacity after a long pause', () => {
    const bucket = new TokenBucket()
    bucket.take(T0)
    for (let i = 0; i < 10; i += 1) expect(bucket.take(T0 + 3_600_000).ok).toBe(true)
    expect(bucket.take(T0 + 3_600_000).ok).toBe(false)
  })

  test('a refused take does not consume tokens: the wait for one token stays 200 ms', () => {
    const bucket = new TokenBucket()
    for (let i = 0; i < 10; i += 1) bucket.take(T0)
    for (let i = 0; i < 5; i += 1) bucket.take(T0 + 100)
    expect(bucket.take(T0 + 200)).toEqual({ ok: true })
  })

  test('a clock that goes backwards neither refills nor throws', () => {
    const bucket = new TokenBucket()
    for (let i = 0; i < 10; i += 1) bucket.take(T0)
    expect(bucket.take(T0 - 5_000).ok).toBe(false)
  })
})

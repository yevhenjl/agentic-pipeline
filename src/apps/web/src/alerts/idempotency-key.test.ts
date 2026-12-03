import { describe, expect, test } from 'vitest'
import { createIdempotencyKeyPolicy, newIdempotencyKey } from './idempotency-key'

describe('newIdempotencyKey (FR-044, R13)', () => {
  test('32 lowercase hex characters from 16 random bytes', () => {
    let requested = 0
    const key = newIdempotencyKey((bytes) => {
      requested = bytes.length
      bytes.set([0x00, 0x01, 0x0a, 0xff, 0x10, 0xab, 0xcd, 0xef, 0x12, 0x34, 0x56, 0x78, 0x9a, 0xbc, 0xde, 0xf0])
      return bytes
    })
    expect(requested).toBe(16)
    expect(key).toBe('00010aff10abcdef123456789abcdef0')
  })

  test('the default source is crypto.getRandomValues: valid and different each time', () => {
    const a = newIdempotencyKey()
    const b = newIdempotencyKey()
    expect(a).toMatch(/^[0-9a-f]{32}$/)
    expect(b).toMatch(/^[0-9a-f]{32}$/)
    expect(a).not.toBe(b)
  })
})

function policy() {
  let n = 0
  return createIdempotencyKeyPolicy(() => `key-${String(++n).padStart(8, '0')}`)
}

describe('idempotency key policy (FR-044, D36)', () => {
  test('starts with a generated key and keeps it while nothing happens', () => {
    const p = policy()
    expect(p.current()).toBe('key-00000001')
    expect(p.current()).toBe('key-00000001')
  })

  test('any field change gives a new key', () => {
    const p = policy()
    p.fieldChanged()
    expect(p.current()).toBe('key-00000002')
    p.fieldChanged()
    expect(p.current()).toBe('key-00000003')
  })

  test.each([200, 201, 400, 409, 422, 429])('after the final answer %i a new key is used', (status) => {
    const p = policy()
    p.afterRequest(status)
    expect(p.current()).toBe('key-00000002')
  })

  test.each([500, 502, 503, 504])('after the answer %i the same key is reused', (status) => {
    const p = policy()
    p.afterRequest(status)
    expect(p.current()).toBe('key-00000001')
  })

  test('after a timeout or network error (no answer) the same key is reused', () => {
    const p = policy()
    p.afterRequest(null)
    expect(p.current()).toBe('key-00000001')
  })

  test('a retry after 5xx reuses the key, a field change then replaces it', () => {
    const p = policy()
    p.afterRequest(503)
    p.afterRequest(null)
    expect(p.current()).toBe('key-00000001')
    p.fieldChanged()
    expect(p.current()).toBe('key-00000002')
  })
})

import { describe, expect, test } from 'bun:test'
import { IdempotencyStore, MAX_IDEMPOTENCY_KEYS } from './idempotency'

describe('IdempotencyStore', () => {
  test('an unknown key is not found', () => {
    expect(new IdempotencyStore().lookup('key-00001', 'fp')).toEqual({ kind: 'none' })
  })

  test('the same key and fingerprint replays the stored status and body', () => {
    const store = new IdempotencyStore()
    store.store('key-00001', 'fp', 201, { id: 'a' })
    expect(store.lookup('key-00001', 'fp')).toEqual({ kind: 'replay', status: 201, body: { id: 'a' } })
  })

  test('the same key with another fingerprint is a conflict', () => {
    const store = new IdempotencyStore()
    store.store('key-00001', 'fp', 201, { id: 'a' })
    expect(store.lookup('key-00001', 'other')).toEqual({ kind: 'conflict' })
  })

  test('keeping 100 keys: the 101st evicts the oldest, which then counts as unused', () => {
    const store = new IdempotencyStore()
    for (let i = 0; i < MAX_IDEMPOTENCY_KEYS; i += 1) store.store(`key-${i}`, `fp${i}`, 201, i)
    expect(store.lookup('key-0', 'fp0').kind).toBe('replay')
    store.store('key-100', 'fp100', 201, 100)
    expect(store.lookup('key-0', 'fp0')).toEqual({ kind: 'none' })
    expect(store.lookup('key-1', 'fp1').kind).toBe('replay')
    expect(store.lookup('key-100', 'fp100').kind).toBe('replay')
  })

  test('MAX_IDEMPOTENCY_KEYS is 100', () => {
    expect(MAX_IDEMPOTENCY_KEYS).toBe(100)
  })
})

import { describe, expect, test } from 'bun:test'
import { validateTick } from './validate-tick'

const good = { symbol: 'BTCUSDT', price: '97000.5', ts: '2026-12-03T10:00:00.000Z' } as const

describe('validateTick', () => {
  test('a valid tick is accepted unchanged', () => {
    expect(validateTick(good, null)).toEqual({ ok: true, tick: good })
  })

  test('the first tick of a symbol is accepted with any valid ts', () => {
    expect(validateTick({ ...good, ts: '1970-01-01T00:00:00.000Z' }, null).ok).toBe(true)
  })

  test('a ts later than the previous one is accepted', () => {
    expect(validateTick(good, '2026-12-03T09:59:59.999Z').ok).toBe(true)
  })

  test.each([
    ['unknown symbol', { ...good, symbol: 'XRPUSDT' }, 'symbol'],
    ['lower-case symbol', { ...good, symbol: 'btcusdt' }, 'symbol'],
    ['price "0"', { ...good, price: '0' }, 'price'],
    ['price "0.00000000"', { ...good, price: '0.00000000' }, 'price'],
    ['price "1e5"', { ...good, price: '1e5' }, 'price'],
    ['price "-1"', { ...good, price: '-1' }, 'price'],
    ['price with 9 decimals', { ...good, price: '1.123456789' }, 'price'],
    ['price as a number', { ...good, price: 100 }, 'price'],
    ['missing price', { symbol: 'BTCUSDT', ts: good.ts }, 'price'],
    ['ts without milliseconds', { ...good, ts: '2026-12-03T10:00:00Z' }, 'ts'],
    ['ts with an offset', { ...good, ts: '2026-12-03T10:00:00.000+01:00' }, 'ts'],
    ['ts as a number', { ...good, ts: 1_764_756_000_000 }, 'ts'],
    ['missing ts', { symbol: 'BTCUSDT', price: '1' }, 'ts'],
  ])('%s is dropped as invalid, naming the field', (_name, tick, path) => {
    const result = validateTick(tick, null)
    expect(result.ok).toBe(false)
    if (result.ok || result.reason !== 'invalid') throw new Error('expected an invalid result')
    expect(result.issues.map((issue) => issue.path)).toContain(path)
  })

  test.each([[null], [undefined], ['tick'], [42], [[]], [[good]]])('a body that is not an object (%p) is invalid for the whole body', (body) => {
    const result = validateTick(body, null)
    expect(result.ok).toBe(false)
    if (result.ok || result.reason !== 'invalid') throw new Error('expected an invalid result')
    expect(result.issues[0]?.path).toBe('')
  })

  test('a ts equal to the previous tick is stale', () => {
    const result = validateTick(good, good.ts)
    expect(result).toMatchObject({ ok: false, reason: 'stale' })
  })

  test('a ts earlier than the previous tick is stale', () => {
    const result = validateTick(good, '2026-12-03T10:00:00.001Z')
    expect(result).toMatchObject({ ok: false, reason: 'stale' })
  })

  test('an invalid tick is reported as invalid, not stale, even when its ts is old', () => {
    const result = validateTick({ ...good, price: '0' }, '2026-12-03T11:00:00.000Z')
    expect(result).toMatchObject({ ok: false, reason: 'invalid' })
  })
})

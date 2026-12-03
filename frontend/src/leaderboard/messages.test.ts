import { describe, expect, it } from 'vitest'
import { parseFeedMessage, parseLeaderboard } from './messages'

const entry = (rank: number, user_id: string, pnl_pct: string) => ({ rank, user_id, pnl_pct })
const body = (overrides: Record<string, unknown> = {}): string =>
  JSON.stringify({ seq: 5, entries: [entry(1, 'bot-01', '1.20')], standing: null, ...overrides })

describe('parseLeaderboard', () => {
  it('accepts a valid body with entries and a standing', () => {
    const result = parseLeaderboard(body({ standing: entry(23, 'demo-user', '-0.50') }))
    expect(result).toEqual({
      kind: 'ok',
      leaderboard: { seq: 5, entries: [entry(1, 'bot-01', '1.20')], standing: entry(23, 'demo-user', '-0.50') },
    })
  })

  it('accepts standing null and an empty entries list', () => {
    const result = parseLeaderboard(body({ entries: [] }))
    expect(result).toEqual({ kind: 'ok', leaderboard: { seq: 5, entries: [], standing: null } })
  })

  it('never throws on non-JSON or non-object input', () => {
    for (const raw of ['', 'not json', '[]', 'null', '42', '"x"', '{']) {
      expect(() => parseLeaderboard(raw)).not.toThrow()
      expect(parseLeaderboard(raw).kind).toBe('invalid')
    }
  })

  it('accepts seq 0 and the largest safe integer, rejects -1, unsafe, fractional and non-numbers', () => {
    expect(parseLeaderboard(body({ seq: 0 })).kind).toBe('ok')
    expect(parseLeaderboard(body({ seq: Number.MAX_SAFE_INTEGER })).kind).toBe('ok')
    expect(parseLeaderboard(body({ seq: -1 })).kind).toBe('invalid')
    expect(parseLeaderboard(body({ seq: 2 ** 53 })).kind).toBe('invalid')
    expect(parseLeaderboard(body({ seq: 1.5 })).kind).toBe('invalid')
    expect(parseLeaderboard(body({ seq: '5' })).kind).toBe('invalid')
    expect(parseLeaderboard(JSON.stringify({ entries: [], standing: null })).kind).toBe('invalid')
  })

  it('accepts 100 entries and rejects 101', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => entry(i + 1, `u${i}`, '0.00'))
    expect(parseLeaderboard(body({ entries: many(100) })).kind).toBe('ok')
    expect(parseLeaderboard(body({ entries: many(101) })).kind).toBe('invalid')
  })

  it('rejects entries that are not an array and missing standing', () => {
    expect(parseLeaderboard(body({ entries: {} })).kind).toBe('invalid')
    expect(parseLeaderboard(JSON.stringify({ seq: 1, entries: [] })).kind).toBe('invalid')
    expect(parseLeaderboard(body({ standing: 'x' })).kind).toBe('invalid')
  })

  it('accepts rank 1 and rejects rank 0, negative, fractional and unsafe', () => {
    expect(parseLeaderboard(body({ entries: [entry(1, 'a', '0.00')] })).kind).toBe('ok')
    for (const rank of [0, -1, 1.5, 2 ** 53, '1']) {
      expect(parseLeaderboard(body({ entries: [{ rank, user_id: 'a', pnl_pct: '0.00' }] })).kind).toBe('invalid')
    }
  })

  it('accepts a 64-character user_id and rejects 65, empty and illegal characters', () => {
    expect(parseLeaderboard(body({ entries: [entry(1, 'a'.repeat(64), '0.00')] })).kind).toBe('ok')
    expect(parseLeaderboard(body({ entries: [entry(1, 'A_z-9', '0.00')] })).kind).toBe('ok')
    for (const id of ['a'.repeat(65), '', '<', 'a b', 'a.b', 'é', 5]) {
      expect(parseLeaderboard(body({ entries: [{ rank: 1, user_id: id, pnl_pct: '0.00' }] })).kind).toBe('invalid')
    }
  })

  it('accepts "0.50", "-0.50" and "100.00" style pnl_pct', () => {
    for (const pnl of ['0.00', '0.50', '-0.50', '100.00', '-12.34', '1234.56']) {
      expect(parseLeaderboard(body({ entries: [entry(1, 'a', pnl)] })).kind).toBe('ok')
    }
  })

  it('rejects pnl_pct "0.5", "1e2", "00.50", ".50", "+0.50", "0.500", numbers and null', () => {
    for (const pnl of ['0.5', '1e2', '00.50', '.50', '+0.50', '0.500', '0', '', ' 0.50', 0.5, null]) {
      expect(parseLeaderboard(body({ entries: [{ rank: 1, user_id: 'a', pnl_pct: pnl }] })).kind).toBe('invalid')
    }
  })

  it('validates the standing entry with the same rules', () => {
    expect(parseLeaderboard(body({ standing: entry(0, 'a', '0.00') })).kind).toBe('invalid')
    expect(parseLeaderboard(body({ standing: entry(1, 'a', '0.5') })).kind).toBe('invalid')
    expect(parseLeaderboard(body({ standing: entry(1, 'a'.repeat(65), '0.00') })).kind).toBe('invalid')
  })

  it('does not convert pnl_pct to a number', () => {
    const result = parseLeaderboard(body({ entries: [entry(1, 'a', '-0.50')] }))
    expect(result.kind === 'ok' && typeof result.leaderboard.entries[0].pnl_pct).toBe('string')
  })
})

describe('parseFeedMessage', () => {
  it('parses snapshot and update messages, keeping the type', () => {
    for (const type of ['snapshot', 'update'] as const) {
      const result = parseFeedMessage(body({ type }))
      expect(result).toEqual({
        kind: 'ok',
        message: { type, seq: 5, entries: [entry(1, 'bot-01', '1.20')], standing: null },
      })
    }
  })

  it('reports an unknown type without treating it as invalid', () => {
    expect(parseFeedMessage(body({ type: 'delta' }))).toEqual({ kind: 'unknown-type', type: 'delta' })
    expect(parseFeedMessage(body({ type: 5 }))).toEqual({ kind: 'unknown-type', type: 5 })
    expect(parseFeedMessage(JSON.stringify({ seq: 1, entries: [], standing: null }))).toEqual({
      kind: 'unknown-type',
      type: undefined,
    })
  })

  it('applies the body rules to a known type', () => {
    expect(parseFeedMessage(body({ type: 'update', seq: -1 })).kind).toBe('invalid')
    expect(parseFeedMessage(body({ type: 'update', entries: [entry(0, 'a', '0.00')] })).kind).toBe('invalid')
  })

  it('never throws', () => {
    for (const raw of ['', 'x', '[]', 'null', '{"type":"update"}']) {
      expect(() => parseFeedMessage(raw)).not.toThrow()
    }
    expect(parseFeedMessage('x').kind).toBe('invalid')
    expect(parseFeedMessage('[]').kind).toBe('invalid')
  })
})

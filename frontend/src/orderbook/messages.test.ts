import { describe, expect, it } from 'vitest'
import { parseMessage } from './messages'

const P = (text: string): bigint => BigInt(Math.round(Number(text) * 1e8))

function snapshot(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type: 'snapshot',
    seq: 100,
    bids: [['97000.5', '1.2']],
    asks: [['97001.0', '0.4']],
    ...overrides,
  })
}

function delta(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type: 'delta',
    seq: 101,
    bids: [['97000.5', '0']],
    asks: [['97002.0', '3.1']],
    ...overrides,
  })
}

function kindOf(raw: string): string {
  return parseMessage(raw).kind
}

describe('parseMessage: valid input', () => {
  it('parses a snapshot into scaled bigint levels', () => {
    expect(parseMessage(snapshot())).toEqual({
      kind: 'ok',
      message: {
        type: 'snapshot',
        seq: 100,
        bids: [{ price: P('97000.5'), size: P('1.2') }],
        asks: [{ price: P('97001'), size: P('0.4') }],
      },
    })
  })

  it('parses a delta with a zero size as a removal level', () => {
    expect(parseMessage(delta())).toEqual({
      kind: 'ok',
      message: {
        type: 'delta',
        seq: 101,
        bids: [{ price: P('97000.5'), size: 0n }],
        asks: [{ price: P('97002'), size: P('3.1') }],
      },
    })
  })

  it('accepts empty sides', () => {
    expect(parseMessage(delta({ bids: [], asks: [] })).kind).toBe('ok')
    expect(parseMessage(snapshot({ bids: [], asks: [] })).kind).toBe('ok')
  })

  it('accepts any zero representation in a delta', () => {
    const result = parseMessage(delta({ bids: [['1', '0.000']], asks: [] }))
    expect(result.kind).toBe('ok')
  })

  it('accepts seq 0 and the largest safe integer', () => {
    expect(parseMessage(delta({ seq: 0 })).kind).toBe('ok')
    expect(parseMessage(delta({ seq: Number.MAX_SAFE_INTEGER })).kind).toBe('ok')
  })

  it('keeps duplicated prices in order so the last occurrence wins when applied', () => {
    const result = parseMessage(
      delta({
        bids: [
          ['5', '1'],
          ['5', '2'],
        ],
        asks: [],
      }),
    )
    expect(result.kind === 'ok' && result.message.bids.map((level) => level.size)).toEqual([P('1'), P('2')])
  })
})

describe('parseMessage: envelope', () => {
  it.each(['not json', '', '{', 'null', '5', '"snapshot"', '[]'])('rejects non-object JSON %j', (raw) => {
    expect(kindOf(raw)).toBe('invalid')
  })

  it('ignores an unknown type and reports it', () => {
    expect(parseMessage(JSON.stringify({ type: 'heartbeat', seq: 1 }))).toEqual({
      kind: 'unknown-type',
      type: 'heartbeat',
    })
  })

  it('treats a missing or non-string type as unknown', () => {
    expect(parseMessage(JSON.stringify({ seq: 1 })).kind).toBe('unknown-type')
    expect(parseMessage(JSON.stringify({ type: 5 })).kind).toBe('unknown-type')
  })

  it('is case sensitive on type', () => {
    expect(parseMessage(snapshot({ type: 'Snapshot' })).kind).toBe('unknown-type')
  })
})

describe('parseMessage: seq', () => {
  it.each([-1, 1.5, Number.MAX_SAFE_INTEGER + 2, '5', null, true])('rejects seq %j', (seq) => {
    expect(kindOf(delta({ seq }))).toBe('invalid')
    expect(kindOf(snapshot({ seq }))).toBe('invalid')
  })

  it('rejects a missing seq', () => {
    expect(kindOf(JSON.stringify({ type: 'delta', bids: [], asks: [] }))).toBe('invalid')
  })
})

describe('parseMessage: sides and pairs', () => {
  it('rejects missing or non-array sides', () => {
    expect(kindOf(JSON.stringify({ type: 'delta', seq: 1, asks: [] }))).toBe('invalid')
    expect(kindOf(JSON.stringify({ type: 'delta', seq: 1, bids: [] }))).toBe('invalid')
    expect(kindOf(delta({ bids: 'x' }))).toBe('invalid')
    expect(kindOf(delta({ asks: {} }))).toBe('invalid')
  })

  it('rejects a pair that is not exactly two elements', () => {
    expect(kindOf(delta({ bids: [['1', '1', '1']] }))).toBe('invalid')
    expect(kindOf(delta({ bids: [['1']] }))).toBe('invalid')
    expect(kindOf(delta({ bids: [[]] }))).toBe('invalid')
    expect(kindOf(delta({ bids: ['1'] }))).toBe('invalid')
    expect(kindOf(delta({ bids: [{ price: '1', size: '1' }] }))).toBe('invalid')
  })

  it('rejects a numeric price or size', () => {
    expect(kindOf(delta({ bids: [[1, '1']] }))).toBe('invalid')
    expect(kindOf(delta({ bids: [['1', 1]] }))).toBe('invalid')
    expect(kindOf(delta({ bids: [['1', null]] }))).toBe('invalid')
  })

  it.each(['01', '-1', '1e3', ' 1', '1 ', '1.123456789', '.5', '1.', '', 'NaN', '+1'])(
    'rejects malformed price/size %j',
    (text) => {
      expect(kindOf(delta({ bids: [[text, '1']] }))).toBe('invalid')
      expect(kindOf(delta({ bids: [['1', text]] }))).toBe('invalid')
    },
  )

  it('rejects a zero price', () => {
    expect(kindOf(delta({ bids: [['0', '1']] }))).toBe('invalid')
    expect(kindOf(delta({ asks: [['0.00', '1']] }))).toBe('invalid')
  })

  it('accepts the smallest positive price and 8-decimal sizes', () => {
    expect(parseMessage(delta({ bids: [['0.00000001', '0.00000001']] })).kind).toBe('ok')
  })

  it('rejects a zero size in a snapshot', () => {
    expect(kindOf(snapshot({ bids: [['1', '0']] }))).toBe('invalid')
    expect(kindOf(snapshot({ asks: [['1', '0.000']] }))).toBe('invalid')
  })

  it('rejects the whole message when any single pair is bad', () => {
    const raw = delta({
      bids: [
        ['1', '1'],
        ['x', '1'],
      ],
    })
    expect(kindOf(raw)).toBe('invalid')
  })
})

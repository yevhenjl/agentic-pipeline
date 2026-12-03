import { describe, expect, test } from 'bun:test'
import {
  Alert,
  AlertIdSchema,
  AlertListResponse,
  buildCreateAlertInput,
  ConditionSchema,
  CreateAlertBody,
  DecimalSchema,
  EventIdSchema,
  IdempotencyKeySchema,
  PriceTick,
  SymbolSchema,
  TimeSchema,
  UserIdSchema,
} from './schemas'

function accepts(schema: { safeParse(v: unknown): { success: boolean } }, value: unknown): boolean {
  return schema.safeParse(value).success
}

const UUID_V4 = '3b1f6a52-8c0e-4d7a-9a3e-0f1b2c3d4e5f'
const TIME = '2026-12-03T10:00:00.000Z'

const activeAlert = {
  id: UUID_V4,
  symbol: 'BTCUSDT',
  condition: 'crossing_up',
  level: '100000.5',
  note: 'take profit',
  status: 'active',
  createdAt: TIME,
  triggeredAt: null,
  triggeredPrice: null,
  cancelledAt: null,
}

describe('SymbolSchema / ConditionSchema', () => {
  test.each(['BTCUSDT', 'ETHUSDT', 'SOLUSDT'])('accepts symbol %s', (s) => {
    expect(accepts(SymbolSchema, s)).toBe(true)
  })
  test.each(['btcusdt', 'BTC', 'DOGEUSDT', '', ' BTCUSDT', 1, null, undefined])('rejects symbol %p', (s) => {
    expect(accepts(SymbolSchema, s)).toBe(false)
  })
  test.each(['crossing_up', 'crossing_down'])('accepts condition %s', (c) => {
    expect(accepts(ConditionSchema, c)).toBe(true)
  })
  test.each(['up', 'Crossing_Up', 'crossing_up ', '', 0])('rejects condition %p', (c) => {
    expect(accepts(ConditionSchema, c)).toBe(false)
  })
})

describe('DecimalSchema (level and price)', () => {
  test.each([
    '1',
    '0.00000001',
    '0.5',
    '97000',
    '100000.50',
    '999999999999.99999999',
    '999999999999',
    '10',
    '1.0',
  ])('accepts %s', (s) => {
    expect(accepts(DecimalSchema, s)).toBe(true)
  })

  test.each([
    ['0', 'zero'],
    ['0.0', 'zero with decimals'],
    ['0.00000000', 'zero with 8 decimals'],
    ['01', 'leading zero'],
    ['00', 'double zero'],
    ['1e5', 'exponent'],
    ['1E5', 'exponent upper'],
    ['1.', 'trailing dot'],
    ['.5', 'leading dot'],
    ['-1', 'negative'],
    ['+1', 'plus sign'],
    ['1,5', 'comma'],
    ['1000000000000', '13 integer digits'],
    ['1.123456789', '9 decimals'],
    [' 1', 'leading space'],
    ['1 ', 'trailing space'],
    ['', 'empty'],
    ['0x10', 'hex'],
    ['NaN', 'NaN'],
    ['Infinity', 'Infinity'],
  ])('rejects %p (%s)', (s) => {
    expect(accepts(DecimalSchema, s)).toBe(false)
  })

  test('rejects a JSON number', () => {
    expect(accepts(DecimalSchema, 100000.5)).toBe(false)
    expect(accepts(DecimalSchema, 1)).toBe(false)
  })

  test('rejects null, undefined, boolean, object', () => {
    for (const v of [null, undefined, true, {}, []]) {
      expect(accepts(DecimalSchema, v)).toBe(false)
    }
  })
})

describe('TimeSchema', () => {
  test('accepts times with three millisecond digits', () => {
    expect(accepts(TimeSchema, '2026-12-03T10:00:00.000Z')).toBe(true)
    expect(accepts(TimeSchema, '2026-12-03T10:00:00.123Z')).toBe(true)
  })
  test.each([
    '2026-12-03T10:00:00Z',
    '2026-12-03T10:00:00.12Z',
    '2026-12-03T10:00:00.1234Z',
    '2026-12-03T10:00:00.000+00:00',
    '2026-12-03 10:00:00.000Z',
    '2026-12-03T10:00:00.000',
    '2026-12-03',
    '',
    1_780_000_000_000,
  ])('rejects %p', (s) => {
    expect(accepts(TimeSchema, s)).toBe(false)
  })
})

describe('UserIdSchema / IdempotencyKeySchema / EventIdSchema / AlertIdSchema', () => {
  test('UserId: 1..64 of [A-Za-z0-9_-]', () => {
    expect(accepts(UserIdSchema, 'a')).toBe(true)
    expect(accepts(UserIdSchema, 'A_b-9')).toBe(true)
    expect(accepts(UserIdSchema, 'a'.repeat(64))).toBe(true)
    expect(accepts(UserIdSchema, 'a'.repeat(65))).toBe(false)
    expect(accepts(UserIdSchema, '')).toBe(false)
    expect(accepts(UserIdSchema, 'a b')).toBe(false)
    expect(accepts(UserIdSchema, 'a.b')).toBe(false)
  })

  test('IdempotencyKey: 8..64 of [A-Za-z0-9_-]', () => {
    expect(accepts(IdempotencyKeySchema, 'a'.repeat(8))).toBe(true)
    expect(accepts(IdempotencyKeySchema, 'a'.repeat(64))).toBe(true)
    expect(accepts(IdempotencyKeySchema, 'a'.repeat(7))).toBe(false)
    expect(accepts(IdempotencyKeySchema, 'a'.repeat(65))).toBe(false)
    expect(accepts(IdempotencyKeySchema, 'abcd efgh')).toBe(false)
  })

  test('EventId: <epoch>-<seq>', () => {
    expect(accepts(EventIdSchema, 'k3j9x0aa-0')).toBe(true)
    expect(accepts(EventIdSchema, 'k3j9x0aa-7')).toBe(true)
    expect(accepts(EventIdSchema, 'k3j9x0aa-01')).toBe(false)
    expect(accepts(EventIdSchema, 'K3J9X0AA-1')).toBe(false)
  })

  test('AlertId: UUID v4 accepted, v1 and other versions rejected', () => {
    expect(accepts(AlertIdSchema, UUID_V4)).toBe(true)
    expect(accepts(AlertIdSchema, '3b1f6a52-8c0e-1d7a-9a3e-0f1b2c3d4e5f')).toBe(false) // v1
    expect(accepts(AlertIdSchema, '3b1f6a52-8c0e-4d7a-1a3e-0f1b2c3d4e5f')).toBe(false) // variant
    expect(accepts(AlertIdSchema, UUID_V4.toUpperCase())).toBe(false)
    expect(accepts(AlertIdSchema, 'not-a-uuid')).toBe(false)
  })
})

describe('CreateAlertBody', () => {
  const valid = { symbol: 'BTCUSDT', condition: 'crossing_up', level: '100000.50' }

  test('accepts the minimal body; note becomes null', () => {
    const r = CreateAlertBody.safeParse(valid)
    expect(r.success).toBe(true)
    if (r.success) {
      expect(r.data.symbol).toBe('BTCUSDT')
      expect(r.data.condition).toBe('crossing_up')
      expect(r.data.level).toBe('100000.50')
      expect(r.data.note).toBeNull()
    }
  })

  test('level is kept as sent (canonical form is the server`s job)', () => {
    const r = CreateAlertBody.safeParse(valid)
    expect(r.success && r.data.level).toBe('100000.50')
  })

  test('note is trimmed', () => {
    const r = CreateAlertBody.safeParse({ ...valid, note: '  take profit ' })
    expect(r.success && r.data.note).toBe('take profit')
  })

  test.each(['', '   ', '\t \n'])('note %p (empty after trim) becomes null', (note) => {
    const r = CreateAlertBody.safeParse({ ...valid, note })
    expect(r.success).toBe(true)
    if (r.success) expect(r.data.note).toBeNull()
  })

  test('note of 140 characters is accepted, 141 rejected', () => {
    expect(accepts(CreateAlertBody, { ...valid, note: 'a'.repeat(140) })).toBe(true)
    expect(accepts(CreateAlertBody, { ...valid, note: 'a'.repeat(141) })).toBe(false)
  })

  test('the 140 limit applies after trimming', () => {
    expect(accepts(CreateAlertBody, { ...valid, note: `  ${'a'.repeat(140)}  ` })).toBe(true)
  })

  test('control characters in a note are rejected, also inside the text', () => {
    expect(accepts(CreateAlertBody, { ...valid, note: 'a\u0000b' })).toBe(false)
    expect(accepts(CreateAlertBody, { ...valid, note: 'a\nb' })).toBe(false)
    expect(accepts(CreateAlertBody, { ...valid, note: 'a\u007fb' })).toBe(false)
  })

  test('markup in a note is plain text, accepted unchanged', () => {
    const r = CreateAlertBody.safeParse({ ...valid, note: '<img src=x onerror=alert(1)>' })
    expect(r.success && r.data.note).toBe('<img src=x onerror=alert(1)>')
  })

  test('a non-string note is rejected', () => {
    expect(accepts(CreateAlertBody, { ...valid, note: 5 })).toBe(false)
    expect(accepts(CreateAlertBody, { ...valid, note: null })).toBe(false)
  })

  test('unknown fields are stripped', () => {
    const r = CreateAlertBody.safeParse({ ...valid, userId: 'evil', status: 'triggered', id: UUID_V4 })
    expect(r.success).toBe(true)
    if (r.success) expect(Object.keys(r.data).sort()).toEqual(['condition', 'level', 'note', 'symbol'])
  })

  test.each([
    ['level', 0, 'number'],
    ['level', '0', 'zero'],
    ['level', '01', 'leading zero'],
    ['level', '1e5', 'exponent'],
    ['level', '1000000000000', '13 integer digits'],
    ['level', '1.123456789', '9 decimals'],
    ['symbol', 'DOGEUSDT', 'unknown symbol'],
    ['condition', 'up', 'unknown condition'],
  ])('rejects %s = %p (%s)', (field, value) => {
    expect(accepts(CreateAlertBody, { ...valid, [field]: value })).toBe(false)
  })

  test('level 100000 as a JSON number is rejected', () => {
    expect(accepts(CreateAlertBody, { ...valid, level: 100000 })).toBe(false)
  })

  test('boundaries "0.00000001" and "999999999999.99999999" are accepted', () => {
    expect(accepts(CreateAlertBody, { ...valid, level: '0.00000001' })).toBe(true)
    expect(accepts(CreateAlertBody, { ...valid, level: '999999999999.99999999' })).toBe(true)
  })

  test.each(['symbol', 'condition', 'level'])('missing %s is rejected', (field) => {
    const body: Record<string, unknown> = { ...valid }
    delete body[field]
    expect(accepts(CreateAlertBody, body)).toBe(false)
  })

  test('non-object bodies are rejected', () => {
    for (const v of [null, undefined, 'x', 5, [], true]) expect(accepts(CreateAlertBody, v)).toBe(false)
  })

  test('issues carry the failing field in their path', () => {
    const r = CreateAlertBody.safeParse({ ...valid, level: '0', note: 'a'.repeat(141) })
    expect(r.success).toBe(false)
    if (!r.success) {
      const paths = r.error.issues.map((i) => i.path.join('.'))
      expect(paths).toContain('level')
      expect(paths).toContain('note')
    }
  })
})

describe('Alert', () => {
  test('accepts an active alert', () => {
    expect(accepts(Alert, activeAlert)).toBe(true)
  })

  test('accepts a triggered alert and keeps triggeredPrice unchanged', () => {
    const triggered = {
      ...activeAlert,
      status: 'triggered',
      triggeredAt: '2026-12-03T10:05:00.120Z',
      triggeredPrice: '100000.50',
    }
    const r = Alert.safeParse(triggered)
    expect(r.success).toBe(true)
    if (r.success) expect(r.data.triggeredPrice).toBe('100000.50')
  })

  test('accepts a cancelled alert', () => {
    expect(
      accepts(Alert, { ...activeAlert, status: 'cancelled', cancelledAt: '2026-12-03T10:01:00.000Z' }),
    ).toBe(true)
  })

  test('note may be null', () => {
    expect(accepts(Alert, { ...activeAlert, note: null })).toBe(true)
  })

  test('has exactly the FR-005 fields: unknown fields are stripped', () => {
    const r = Alert.safeParse({ ...activeAlert, userId: 'u1' })
    expect(r.success).toBe(true)
    if (r.success) {
      expect(Object.keys(r.data).sort()).toEqual(
        [
          'cancelledAt',
          'condition',
          'createdAt',
          'id',
          'level',
          'note',
          'status',
          'symbol',
          'triggeredAt',
          'triggeredPrice',
        ].sort(),
      )
    }
  })

  test.each([
    ['id', 'abc'],
    ['symbol', 'XRPUSDT'],
    ['condition', 'sideways'],
    ['level', 100000],
    ['status', 'done'],
    ['createdAt', '2026-12-03T10:00:00Z'],
  ])('rejects invalid %s = %p', (field, value) => {
    expect(accepts(Alert, { ...activeAlert, [field]: value })).toBe(false)
  })

  test.each(['id', 'symbol', 'condition', 'level', 'note', 'status', 'createdAt', 'triggeredAt', 'triggeredPrice', 'cancelledAt'])(
    'rejects an alert without %s',
    (field) => {
      const a: Record<string, unknown> = { ...activeAlert }
      delete a[field]
      expect(accepts(Alert, a)).toBe(false)
    },
  )

  test('triggeredAt / triggeredPrice must be null unless triggered', () => {
    expect(accepts(Alert, { ...activeAlert, triggeredAt: TIME })).toBe(false)
    expect(accepts(Alert, { ...activeAlert, triggeredPrice: '1' })).toBe(false)
  })

  test('a triggered alert needs triggeredAt and triggeredPrice', () => {
    expect(accepts(Alert, { ...activeAlert, status: 'triggered' })).toBe(false)
  })

  test('cancelledAt must be null unless cancelled, and set when cancelled', () => {
    expect(accepts(Alert, { ...activeAlert, cancelledAt: TIME })).toBe(false)
    expect(accepts(Alert, { ...activeAlert, status: 'cancelled' })).toBe(false)
  })
})

describe('PriceTick', () => {
  const tick = { symbol: 'BTCUSDT', price: '97012.5', ts: '2026-12-03T10:00:00.120Z' }

  test('accepts a valid tick and keeps the price string unchanged', () => {
    const r = PriceTick.safeParse({ ...tick, price: '97012.50' })
    expect(r.success && r.data.price).toBe('97012.50')
  })

  test.each([
    ['symbol', 'XRPUSDT'],
    ['price', '0'],
    ['price', '1e5'],
    ['price', 97012.5],
    ['ts', '2026-12-03T10:00:00Z'],
    ['ts', 1],
  ])('rejects %s = %p', (field, value) => {
    expect(accepts(PriceTick, { ...tick, [field]: value })).toBe(false)
  })

  test.each(['symbol', 'price', 'ts'])('rejects a tick without %s', (field) => {
    const t: Record<string, unknown> = { ...tick }
    delete t[field]
    expect(accepts(PriceTick, t)).toBe(false)
  })

  test('strips unknown fields', () => {
    const r = PriceTick.safeParse({ ...tick, extra: 1 })
    expect(r.success && Object.keys(r.data).sort()).toEqual(['price', 'symbol', 'ts'])
  })
})

describe('AlertListResponse', () => {
  test('accepts a snapshot with alerts', () => {
    expect(accepts(AlertListResponse, { lastEventId: 'k3j9x0aa-7', alerts: [activeAlert] })).toBe(true)
  })
  test('accepts an empty list with <epoch>-0', () => {
    expect(accepts(AlertListResponse, { lastEventId: 'k3j9x0aa-0', alerts: [] })).toBe(true)
  })
  test('rejects a bad lastEventId, a bad alert and missing fields', () => {
    expect(accepts(AlertListResponse, { lastEventId: 'k3j9x0aa-01', alerts: [] })).toBe(false)
    expect(accepts(AlertListResponse, { lastEventId: 'k3j9x0aa-1', alerts: [{ ...activeAlert, level: 5 }] })).toBe(false)
    expect(accepts(AlertListResponse, { alerts: [] })).toBe(false)
    expect(accepts(AlertListResponse, { lastEventId: 'k3j9x0aa-1' })).toBe(false)
  })
})

describe('buildCreateAlertInput: what the form sends is accepted by the API schema (FR-043, D36)', () => {
  const fields = { symbol: 'BTCUSDT', condition: 'crossing_up', level: '100000' } as const
  const overTheWire = (body: unknown): unknown => JSON.parse(JSON.stringify(body))

  test.each(['', '   ', '\t \n'])('a blank note %j is left out of the body', (note) => {
    const body = buildCreateAlertInput({ ...fields, note })
    expect('note' in body).toBe(false)
    expect(overTheWire(body)).toEqual(fields)
    const parsed = CreateAlertBody.safeParse(overTheWire(body))
    expect(parsed.success).toBe(true)
    expect(parsed.data).toEqual({ ...fields, note: null })
  })

  test.each(['take profit', '  take profit  ', 'a'.repeat(140)])('a note %j is sent trimmed and accepted', (note) => {
    const body = buildCreateAlertInput({ ...fields, note })
    expect(body.note).toBe(note.trim())
    const parsed = CreateAlertBody.safeParse(overTheWire(body))
    expect(parsed.success).toBe(true)
    expect(parsed.data).toEqual({ ...fields, note: note.trim() })
  })

  test('the API schema rejects an explicit null note, so the body must never carry one', () => {
    expect(accepts(CreateAlertBody, { ...fields, note: null })).toBe(false)
  })
})

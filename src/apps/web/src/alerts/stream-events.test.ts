import type { Alert } from '@alerts/contracts'
import { describe, expect, test, vi } from 'vitest'
import { parseSnapshot, parseStreamEvent } from './stream-events'
import type { Logger } from './stream-events'

function alert(overrides: Partial<Alert> = {}): Alert {
  return {
    id: '3b1f2c4e-0000-4000-8000-000000000001',
    symbol: 'BTCUSDT',
    condition: 'crossing_up',
    level: '100000',
    note: null,
    status: 'active',
    createdAt: '2026-12-03T10:00:00.000Z',
    triggeredAt: null,
    triggeredPrice: null,
    cancelledAt: null,
    ...overrides,
  }
}

const TRIGGERED = alert({
  status: 'triggered',
  triggeredAt: '2026-12-03T10:05:00.000Z',
  triggeredPrice: '100000.12',
})

function logger(): Logger & { warn: ReturnType<typeof vi.fn> } {
  return { warn: vi.fn() }
}

function frame(event: string | null, data: unknown, id: string | null = null) {
  return { id, event, data: data === null ? null : typeof data === 'string' ? data : JSON.stringify(data) }
}

describe('parseStreamEvent: alert events (FR-040, D33)', () => {
  test.each(['alert.created', 'alert.cancelled', 'alert.triggered'] as const)('%s is parsed with epoch and seq', (type) => {
    const parsed = parseStreamEvent(frame(type, TRIGGERED, 'k3j9x0aa-8'), logger())
    expect(parsed).toEqual({ kind: 'alert', type, id: 'k3j9x0aa-8', epoch: 'k3j9x0aa', seq: 8, alert: TRIGGERED })
  })

  test('unknown fields in the alert are stripped', () => {
    const parsed = parseStreamEvent(frame('alert.created', { ...alert(), extra: 1 }, 'k3j9x0aa-1'), logger())
    expect(parsed).toMatchObject({ kind: 'alert', alert: alert() })
    expect(parsed.kind === 'alert' && 'extra' in parsed.alert).toBe(false)
  })

  test.each([
    ['data that is not JSON', frame('alert.created', 'not json', 'k3j9x0aa-1')],
    ['no data', frame('alert.created', null, 'k3j9x0aa-1')],
    ['an alert with status "x"', frame('alert.created', { ...alert(), status: 'x' }, 'k3j9x0aa-1')],
    ['a numeric level', frame('alert.created', { ...alert(), level: 100000 }, 'k3j9x0aa-1')],
    ['a triggered alert without a triggered price', frame('alert.triggered', alert({ status: 'triggered' }), 'k3j9x0aa-1')],
    ['no id', frame('alert.created', alert(), null)],
    ['a malformed id', frame('alert.created', alert(), 'nonsense')],
    ['an id with seq 01', frame('alert.created', alert(), 'k3j9x0aa-01')],
  ])('%s is a gap, not an exception', (_name, input) => {
    const log = logger()
    expect(parseStreamEvent(input, log)).toEqual({ kind: 'gap' })
    expect(log.warn).toHaveBeenCalled()
  })

  test('a note with markup comes through as a plain string', () => {
    const note = '<img src=x onerror=alert(1)>'
    const parsed = parseStreamEvent(frame('alert.created', alert({ note }), 'k3j9x0aa-1'), logger())
    expect(parsed.kind === 'alert' && parsed.alert.note).toBe(note)
  })
})

describe('parseStreamEvent: prices, resync and unknown (FR-040, D33)', () => {
  test('a valid price keeps the server string unchanged', () => {
    const parsed = parseStreamEvent(
      frame('price', { symbol: 'BTCUSDT', price: '97012.50', ts: '2026-12-03T10:00:00.120Z' }),
      logger(),
    )
    expect(parsed).toEqual({ kind: 'price', symbol: 'BTCUSDT', price: '97012.50' })
  })

  test.each([
    ['price "abc"', frame('price', { symbol: 'BTCUSDT', price: 'abc', ts: '2026-12-03T10:00:00.120Z' })],
    ['a numeric price', frame('price', { symbol: 'BTCUSDT', price: 97012.5, ts: '2026-12-03T10:00:00.120Z' })],
    ['a zero price', frame('price', { symbol: 'BTCUSDT', price: '0', ts: '2026-12-03T10:00:00.120Z' })],
    ['an unknown symbol', frame('price', { symbol: 'DOGEUSDT', price: '1', ts: '2026-12-03T10:00:00.120Z' })],
    ['data that is not JSON', frame('price', '{oops')],
    ['no data', frame('price', null)],
  ])('%s is dropped and logged, not a gap', (_name, input) => {
    const log = logger()
    expect(parseStreamEvent(input, log)).toEqual({ kind: 'ignored' })
    expect(log.warn).toHaveBeenCalled()
  })

  test('resync has no data and no id', () => {
    expect(parseStreamEvent(frame('resync', null), logger())).toEqual({ kind: 'resync' })
  })

  test('resync tolerates stray data', () => {
    expect(parseStreamEvent(frame('resync', '{"x":1}'), logger())).toEqual({ kind: 'resync' })
  })

  test('an unknown event type is ignored and logged', () => {
    const log = logger()
    expect(parseStreamEvent(frame('alert.deleted', alert(), 'k3j9x0aa-1'), log)).toEqual({ kind: 'ignored' })
    expect(log.warn).toHaveBeenCalledTimes(1)
  })

  test('a frame without an event name is ignored and logged', () => {
    const log = logger()
    expect(parseStreamEvent(frame(null, '{}'), log)).toEqual({ kind: 'ignored' })
    expect(log.warn).toHaveBeenCalledTimes(1)
  })

  test('never throws, whatever the frame holds', () => {
    const odd = ['', '[]', 'null', '"s"', '123', '{"symbol":null}', '\u0000', '{'.repeat(10_000)]
    for (const event of ['price', 'alert.created', 'alert.cancelled', 'alert.triggered', 'resync', 'x', null]) {
      for (const data of odd) {
        for (const id of [null, 'k3j9x0aa-1', '']) {
          expect(() => parseStreamEvent({ id, event, data }, logger())).not.toThrow()
        }
      }
    }
  })
})

describe('parseSnapshot (FR-040: an invalid list is a failed fetch)', () => {
  test('a valid list response', () => {
    const body = { lastEventId: 'k3j9x0aa-7', alerts: [alert(), TRIGGERED] }
    expect(parseSnapshot(body)).toEqual(body)
  })

  test.each([
    ['null', null],
    ['an array', []],
    ['a missing lastEventId', { alerts: [] }],
    ['a malformed lastEventId', { lastEventId: 'x', alerts: [] }],
    ['alerts that is not an array', { lastEventId: 'k3j9x0aa-7', alerts: {} }],
    ['an invalid alert inside', { lastEventId: 'k3j9x0aa-7', alerts: [{ ...alert(), status: 'x' }] }],
  ])('%s gives null', (_name, body) => {
    expect(parseSnapshot(body)).toBeNull()
  })
})

import { describe, expect, test } from 'bun:test'
import type { Alert, CreateAlertRequest } from '@alerts/contracts'
import { fakeClock, sequentialIds, uuid } from '../../test/support/fakes'
import type { LastPrice } from '../prices/price-book'
import { AlertBook, MAX_ACTIVE_ALERTS } from './alert-book'

const last = (price: string, scaled: bigint): LastPrice => ({ lastPrice: price, lastPriceScaled: scaled, lastTs: null })
const BTC_97000 = last('97000', 9_700_000_000_000n)

function up(level: string, note: string | null = null): CreateAlertRequest {
  return { symbol: 'BTCUSDT', condition: 'crossing_up', level, note }
}
function down(level: string): CreateAlertRequest {
  return { symbol: 'BTCUSDT', condition: 'crossing_down', level, note: null }
}

function makeBook() {
  const clock = fakeClock()
  return { clock, book: new AlertBook(clock, sequentialIds()) }
}

function createdAlert(result: ReturnType<AlertBook['create']>): Alert {
  if (result.kind !== 'created') throw new Error(`expected created, got ${result.code}`)
  return result.alert
}

describe('AlertBook.create', () => {
  test('creates an active alert with the generated id, service time and null trigger/cancel fields', () => {
    const { book } = makeBook()
    expect(createdAlert(book.create(up('100000', 'take profit'), BTC_97000))).toEqual({
      id: uuid(1),
      symbol: 'BTCUSDT',
      condition: 'crossing_up',
      level: '100000',
      note: 'take profit',
      status: 'active',
      createdAt: '2026-12-03T10:00:00.000Z',
      triggeredAt: null,
      triggeredPrice: null,
      cancelledAt: null,
    })
  })

  test('the stored level is canonical', () => {
    const { book } = makeBook()
    expect(createdAlert(book.create(up('100000.50'), BTC_97000)).level).toBe('100000.5')
    expect(createdAlert(book.create(up('100000.00'), BTC_97000)).level).toBe('100000')
  })

  test.each([
    ['crossing_up at the last price', up('97000')],
    ['crossing_up below the last price', up('90000')],
    ['crossing_down at the last price', down('97000')],
    ['crossing_down above the last price', down('98000')],
  ])('%s is rejected as level_already_crossed', (_name, body) => {
    const { book } = makeBook()
    expect(book.create(body, BTC_97000)).toEqual({ kind: 'rejected', code: 'level_already_crossed' })
    expect(book.snapshot()).toEqual([])
  })

  test('a level one scaled unit beyond the last price is accepted (exact comparison)', () => {
    const { book } = makeBook()
    expect(book.create(up('97000.00000001'), BTC_97000).kind).toBe('created')
    expect(book.create(down('96999.99999999'), BTC_97000).kind).toBe('created')
  })

  test('without a last price the alert is rejected as price_unavailable', () => {
    const { book } = makeBook()
    expect(book.create(up('100000'), undefined)).toEqual({ kind: 'rejected', code: 'price_unavailable' })
  })

  test('the 21st active alert is rejected as alert_limit_reached, before price availability and level side', () => {
    const { book } = makeBook()
    for (let i = 0; i < MAX_ACTIVE_ALERTS; i += 1) expect(book.create(up('100000'), BTC_97000).kind).toBe('created')
    expect(book.create(up('100000'), BTC_97000)).toEqual({ kind: 'rejected', code: 'alert_limit_reached' })
    expect(book.create(up('90000'), undefined)).toEqual({ kind: 'rejected', code: 'alert_limit_reached' })
    expect(book.snapshot()).toHaveLength(20)
  })

  test('after one cancel a new alert is accepted', () => {
    const { book } = makeBook()
    const first = createdAlert(book.create(up('100000'), BTC_97000))
    for (let i = 1; i < MAX_ACTIVE_ALERTS; i += 1) book.create(up('100000'), BTC_97000)
    book.cancel(first.id)
    expect(book.create(up('100000'), BTC_97000).kind).toBe('created')
  })

  test('after one trigger a new alert is accepted', () => {
    const { book } = makeBook()
    const first = createdAlert(book.create(up('100000'), BTC_97000))
    for (let i = 1; i < MAX_ACTIVE_ALERTS; i += 1) book.create(up('100000'), BTC_97000)
    book.trigger(first.id, '100000.12', '2026-12-03T10:01:00.000Z')
    expect(book.create(up('100000'), BTC_97000).kind).toBe('created')
  })
})

describe('AlertBook.cancel', () => {
  test('an active alert becomes cancelled with cancelledAt from the service clock', () => {
    const { book, clock } = makeBook()
    const alert = createdAlert(book.create(up('100000'), BTC_97000))
    clock.advance(1500)
    const result = book.cancel(alert.id)
    expect(result).toEqual({
      kind: 'cancelled',
      alert: { ...alert, status: 'cancelled', cancelledAt: '2026-12-03T10:00:01.500Z' },
    })
  })

  test('cancelling again returns the same alert and changes nothing', () => {
    const { book, clock } = makeBook()
    const alert = createdAlert(book.create(up('100000'), BTC_97000))
    const first = book.cancel(alert.id)
    clock.advance(5000)
    const second = book.cancel(alert.id)
    if (first.kind !== 'cancelled') throw new Error('expected cancelled')
    expect(second).toEqual({ kind: 'already_cancelled', alert: first.alert })
  })

  test('a triggered alert is not active', () => {
    const { book } = makeBook()
    const alert = createdAlert(book.create(up('100000'), BTC_97000))
    book.trigger(alert.id, '100000.12', '2026-12-03T10:01:00.000Z')
    expect(book.cancel(alert.id)).toEqual({ kind: 'not_active' })
  })

  test('an unknown id is not found', () => {
    expect(makeBook().book.cancel(uuid(99))).toEqual({ kind: 'not_found' })
  })
})

describe('AlertBook.trigger', () => {
  test('stores the tick price string unchanged and the tick time', () => {
    const { book } = makeBook()
    const alert = createdAlert(book.create(up('100000'), BTC_97000))
    expect(book.trigger(alert.id, '100000.120', '2026-12-03T10:01:00.250Z')).toEqual({
      ...alert,
      status: 'triggered',
      triggeredPrice: '100000.120',
      triggeredAt: '2026-12-03T10:01:00.250Z',
    })
  })

  test('only an active alert can trigger (terminal states stay)', () => {
    const { book } = makeBook()
    const alert = createdAlert(book.create(up('100000'), BTC_97000))
    book.trigger(alert.id, '100000', '2026-12-03T10:01:00.000Z')
    expect(book.trigger(alert.id, '101000', '2026-12-03T10:02:00.000Z')).toBeNull()
    const cancelled = createdAlert(book.create(up('100000'), BTC_97000))
    book.cancel(cancelled.id)
    expect(book.trigger(cancelled.id, '101000', '2026-12-03T10:02:00.000Z')).toBeNull()
    expect(book.trigger(uuid(99), '101000', '2026-12-03T10:02:00.000Z')).toBeNull()
  })
})

describe('AlertBook.snapshot', () => {
  test('lists newest first by createdAt, then id descending', () => {
    const { book, clock } = makeBook()
    const a = createdAlert(book.create(up('100000'), BTC_97000))
    const b = createdAlert(book.create(up('100000'), BTC_97000))
    clock.advance(1)
    const c = createdAlert(book.create(up('100000'), BTC_97000))
    expect(book.snapshot().map((x) => x.id)).toEqual([c.id, b.id, a.id])
  })
})

describe('AlertBook retention', () => {
  test('the 101st inactive alert evicts the oldest inactive one; active alerts stay', () => {
    const { book, clock } = makeBook()
    const active = createdAlert(book.create(up('100000'), BTC_97000))
    const ids: string[] = []
    for (let i = 0; i < 101; i += 1) {
      clock.advance(1)
      const alert = createdAlert(book.create(up('100000'), BTC_97000))
      ids.push(alert.id)
      book.cancel(alert.id)
    }
    const stored = book.snapshot().map((x) => x.id)
    expect(stored).toHaveLength(101)
    expect(stored).toContain(active.id)
    expect(stored).not.toContain(ids[0] ?? '')
    expect(stored).toContain(ids[1] ?? '')
    expect(book.cancel(ids[0] ?? '')).toEqual({ kind: 'not_found' })
  })

  test('triggered alerts count as inactive too', () => {
    const { book, clock } = makeBook()
    const ids: string[] = []
    for (let i = 0; i < 101; i += 1) {
      clock.advance(1)
      const alert = createdAlert(book.create(up('100000'), BTC_97000))
      ids.push(alert.id)
      book.trigger(alert.id, '100000', '2026-12-03T11:00:00.000Z')
    }
    expect(book.snapshot()).toHaveLength(100)
    expect(book.snapshot().map((x) => x.id)).not.toContain(ids[0] ?? '')
  })
})

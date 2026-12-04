import { describe, expect, test } from 'bun:test'
import type { PriceTick } from '@alerts/contracts'
import { PriceBook } from './price-book'
import { PriceService } from './price-service'

function setup(): { service: PriceService; book: PriceBook; warnings: string[]; seen: PriceTick[] } {
  const book = new PriceBook()
  const warnings: string[] = []
  const seen: PriceTick[] = []
  const service = new PriceService(book, {
    warn: (message) => {
      warnings.push(message)
    },
  })
  service.subscribe((tick) => {
    seen.push(tick)
  })
  return { service, book, warnings, seen }
}

const tick = (overrides: Partial<PriceTick> = {}): PriceTick => ({
  symbol: 'BTCUSDT',
  price: '97100',
  ts: '2026-12-03T10:00:00.000Z',
  ...overrides,
})

describe('PriceService.ingest', () => {
  test('a valid tick is applied to the book and passed to subscribers', () => {
    const { service, book, warnings, seen } = setup()
    expect(service.ingest(tick())).toEqual({ status: 'applied', tick: tick() })
    expect(book.last('BTCUSDT')?.lastPrice).toBe('97100')
    expect(seen).toEqual([tick()])
    expect(warnings).toEqual([])
  })

  test('an invalid tick is dropped: book unchanged, no subscriber call, a warning naming the reason', () => {
    const { service, book, warnings, seen } = setup()
    const result = service.ingest(tick({ price: '0' }))
    expect(result.status).toBe('invalid')
    expect(book.last('BTCUSDT')?.lastPrice).toBe('97000')
    expect(seen).toEqual([])
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('invalid')
    expect(warnings[0]).toContain('price')
  })

  test('a tick whose ts equals or precedes the previous tick of the symbol is dropped as stale and logged', () => {
    const { service, book, warnings, seen } = setup()
    service.ingest(tick({ price: '97100', ts: '2026-12-03T10:00:01.000Z' }))
    expect(service.ingest(tick({ price: '1', ts: '2026-12-03T10:00:01.000Z' })).status).toBe('stale')
    expect(service.ingest(tick({ price: '2', ts: '2026-12-03T10:00:00.999Z' })).status).toBe('stale')
    expect(book.last('BTCUSDT')?.lastPrice).toBe('97100')
    expect(seen).toHaveLength(1)
    expect(warnings).toHaveLength(2)
    expect(warnings[0]).toContain('stale')
  })

  test('time is tracked per symbol: an older ts for another symbol is its first tick and is accepted', () => {
    const { service } = setup()
    service.ingest(tick({ symbol: 'BTCUSDT', ts: '2026-12-03T10:00:05.000Z' }))
    expect(service.ingest(tick({ symbol: 'ETHUSDT', price: '3501', ts: '2026-12-03T10:00:00.000Z' })).status).toBe('applied')
  })

  test('a later tick of the symbol is applied after earlier ones', () => {
    const { service, book } = setup()
    service.ingest(tick({ price: '97100', ts: '2026-12-03T10:00:00.000Z' }))
    service.ingest(tick({ price: '97200', ts: '2026-12-03T10:00:00.100Z' }))
    expect(book.last('BTCUSDT')?.lastPrice).toBe('97200')
  })

  test('an unsubscribed listener is no longer called', () => {
    const { service } = setup()
    const calls: PriceTick[] = []
    const off = service.subscribe((t) => {
      calls.push(t)
    })
    service.ingest(tick({ ts: '2026-12-03T10:00:00.000Z' }))
    off()
    service.ingest(tick({ ts: '2026-12-03T10:00:00.100Z' }))
    expect(calls).toHaveLength(1)
  })
})

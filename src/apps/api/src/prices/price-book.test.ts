import { describe, expect, test } from 'bun:test'
import { PriceBook } from './price-book'

describe('PriceBook', () => {
  test('starts with the start prices and no tick time', () => {
    const book = new PriceBook()
    expect(book.last('BTCUSDT')).toEqual({ lastPrice: '97000', lastPriceScaled: 9_700_000_000_000n, lastTs: null })
    expect(book.last('ETHUSDT')?.lastPrice).toBe('3500')
    expect(book.last('SOLUSDT')?.lastPrice).toBe('180')
  })

  test('apply replaces the last price with the tick string unchanged and keeps its time', () => {
    const book = new PriceBook()
    book.apply({ symbol: 'BTCUSDT', price: '97000.50', ts: '2026-12-03T10:00:00.100Z' })
    expect(book.last('BTCUSDT')).toEqual({
      lastPrice: '97000.50',
      lastPriceScaled: 9_700_050_000_000n,
      lastTs: '2026-12-03T10:00:00.100Z',
    })
    expect(book.last('ETHUSDT')?.lastPrice).toBe('3500')
  })

  test('a book built without a price for a symbol has none for it', () => {
    const book = new PriceBook({ BTCUSDT: '1' })
    expect(book.last('SOLUSDT')).toBeUndefined()
    expect(book.last('BTCUSDT')?.lastPrice).toBe('1')
  })
})

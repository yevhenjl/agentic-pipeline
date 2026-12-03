import { describe, expect, test } from 'bun:test'
import { parseScaled } from '@alerts/contracts'
import { PriceBook, START_PRICES } from './price-book'

describe('PriceBook', () => {
  test('starts with BTCUSDT 97000, ETHUSDT 3500, SOLUSDT 180 and no tick time', () => {
    expect(START_PRICES).toEqual({ BTCUSDT: '97000', ETHUSDT: '3500', SOLUSDT: '180' })
    const book = new PriceBook()
    expect(book.last('BTCUSDT')).toEqual({ lastPrice: '97000', lastPriceScaled: parseScaled('97000'), lastTs: null })
    expect(book.last('ETHUSDT')?.lastPrice).toBe('3500')
    expect(book.last('SOLUSDT')?.lastPrice).toBe('180')
  })

  test('apply replaces the last price of that symbol only, keeping the price string unchanged', () => {
    const book = new PriceBook()
    book.apply({ symbol: 'BTCUSDT', price: '97010.50', ts: '2026-12-03T10:00:00.000Z' })
    expect(book.last('BTCUSDT')).toEqual({
      lastPrice: '97010.50',
      lastPriceScaled: parseScaled('97010.5'),
      lastTs: '2026-12-03T10:00:00.000Z',
    })
    expect(book.last('ETHUSDT')?.lastPrice).toBe('3500')
  })

  test('a book built without a start price has no price for that symbol until a tick arrives', () => {
    const book = new PriceBook({ ETHUSDT: '3500' })
    expect(book.last('BTCUSDT')).toBeNull()
    book.apply({ symbol: 'BTCUSDT', price: '1', ts: '2026-12-03T10:00:00.000Z' })
    expect(book.last('BTCUSDT')?.lastPrice).toBe('1')
  })
})

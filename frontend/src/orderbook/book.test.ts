import { describe, expect, it } from 'vitest'
import { applyDelta, applySnapshot, bestAsk, bestBid, emptyBook, isCrossed, sortedAsks, sortedBids } from './book'
import type { DeltaMessage, PriceLevel, SnapshotMessage } from './messages'

const lvl = (price: number, size: number): PriceLevel => ({ price: BigInt(price), size: BigInt(size) })

const snapshot = (bids: PriceLevel[], asks: PriceLevel[], seq = 100): SnapshotMessage => ({
  type: 'snapshot',
  seq,
  bids,
  asks,
})
const delta = (bids: PriceLevel[], asks: PriceLevel[], seq = 101): DeltaMessage => ({
  type: 'delta',
  seq,
  bids,
  asks,
})

describe('applySnapshot', () => {
  it('builds sorted sides: bids descending, asks ascending', () => {
    const book = applySnapshot(snapshot([lvl(10, 1), lvl(12, 2), lvl(11, 3)], [lvl(22, 1), lvl(20, 2), lvl(21, 3)]))
    expect(sortedBids(book).map((level) => level.price)).toEqual([12n, 11n, 10n])
    expect(sortedAsks(book).map((level) => level.price)).toEqual([20n, 21n, 22n])
  })

  it('replaces any previous state', () => {
    const first = applySnapshot(snapshot([lvl(10, 1)], [lvl(20, 1)]))
    const second = applySnapshot(snapshot([lvl(5, 1)], [lvl(30, 1)]))
    expect(first).not.toBe(second)
    expect(sortedBids(second)).toEqual([lvl(5, 1)])
    expect(sortedAsks(second)).toEqual([lvl(30, 1)])
  })

  it('lets the last occurrence of a duplicated price win', () => {
    const book = applySnapshot(snapshot([lvl(10, 1), lvl(10, 7)], []))
    expect(sortedBids(book)).toEqual([lvl(10, 7)])
  })
})

describe('applyDelta', () => {
  const base = applySnapshot(snapshot([lvl(10, 1), lvl(9, 2)], [lvl(20, 1), lvl(21, 2)]))

  it('updates the size of an existing level and adds new ones', () => {
    const book = applyDelta(base, delta([lvl(10, 5), lvl(8, 1)], [lvl(19, 4)]))
    expect(sortedBids(book)).toEqual([lvl(10, 5), lvl(9, 2), lvl(8, 1)])
    expect(sortedAsks(book)).toEqual([lvl(19, 4), lvl(20, 1), lvl(21, 2)])
  })

  it('removes a level when the size is zero', () => {
    const book = applyDelta(base, delta([lvl(10, 0)], [lvl(21, 0)]))
    expect(sortedBids(book)).toEqual([lvl(9, 2)])
    expect(sortedAsks(book)).toEqual([lvl(20, 1)])
  })

  it('treats removal of a missing level as a no-op', () => {
    const book = applyDelta(base, delta([lvl(7, 0)], [lvl(99, 0)]))
    expect(sortedBids(book)).toEqual(sortedBids(base))
    expect(sortedAsks(book)).toEqual(sortedAsks(base))
  })

  it('lets the last occurrence of a duplicated price win', () => {
    const upsertThenRemove = applyDelta(base, delta([lvl(10, 5), lvl(10, 0)], []))
    expect(sortedBids(upsertThenRemove)).toEqual([lvl(9, 2)])
    const removeThenUpsert = applyDelta(base, delta([lvl(10, 0), lvl(10, 6)], []))
    expect(sortedBids(removeThenUpsert)).toEqual([lvl(10, 6), lvl(9, 2)])
  })

  it('does not mutate the previous book', () => {
    applyDelta(base, delta([lvl(10, 0)], [lvl(20, 0)]))
    expect(sortedBids(base)).toEqual([lvl(10, 1), lvl(9, 2)])
    expect(sortedAsks(base)).toEqual([lvl(20, 1), lvl(21, 2)])
  })
})

describe('best prices and crossed detection', () => {
  it('returns null for an empty side', () => {
    expect(bestBid(emptyBook())).toBeNull()
    expect(bestAsk(emptyBook())).toBeNull()
    expect(isCrossed(emptyBook())).toBe(false)
  })

  it('returns the highest bid and the lowest ask', () => {
    const book = applySnapshot(snapshot([lvl(10, 1), lvl(12, 1)], [lvl(20, 1), lvl(15, 1)]))
    expect(bestBid(book)).toBe(12n)
    expect(bestAsk(book)).toBe(15n)
    expect(isCrossed(book)).toBe(false)
  })

  it('is crossed when best bid is above best ask', () => {
    expect(isCrossed(applySnapshot(snapshot([lvl(16, 1)], [lvl(15, 1)])))).toBe(true)
  })

  it('is crossed when best bid equals best ask', () => {
    expect(isCrossed(applySnapshot(snapshot([lvl(15, 1)], [lvl(15, 1)])))).toBe(true)
  })

  it('is not crossed when one side is empty', () => {
    expect(isCrossed(applySnapshot(snapshot([lvl(15, 1)], [])))).toBe(false)
  })

  it('becomes crossed after a delta adds a bid at the ask price', () => {
    const book = applyDelta(applySnapshot(snapshot([lvl(10, 1)], [lvl(11, 1)])), delta([lvl(11, 1)], []))
    expect(isCrossed(book)).toBe(true)
  })
})

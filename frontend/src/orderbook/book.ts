import type { DeltaMessage, PriceLevel, SnapshotMessage } from './messages'

/** The ungrouped order book: size by price, per side (D12). Treated as immutable. */
export interface Book {
  readonly bids: ReadonlyMap<bigint, bigint>
  readonly asks: ReadonlyMap<bigint, bigint>
}

export function emptyBook(): Book {
  return { bids: new Map(), asks: new Map() }
}

function upsert(target: Map<bigint, bigint>, levels: readonly PriceLevel[]): void {
  for (const { price, size } of levels) {
    if (size === 0n) {
      target.delete(price)
    } else {
      target.set(price, size)
    }
  }
}

export function applySnapshot(snapshot: SnapshotMessage): Book {
  const bids = new Map<bigint, bigint>()
  const asks = new Map<bigint, bigint>()
  upsert(bids, snapshot.bids)
  upsert(asks, snapshot.asks)
  return { bids, asks }
}

export function applyDelta(book: Book, delta: DeltaMessage): Book {
  const bids = new Map(book.bids)
  const asks = new Map(book.asks)
  upsert(bids, delta.bids)
  upsert(asks, delta.asks)
  return { bids, asks }
}

function compare(a: bigint, b: bigint): number {
  if (a < b) {
    return -1
  }
  return a > b ? 1 : 0
}

function toLevels(side: ReadonlyMap<bigint, bigint>, direction: 1 | -1): PriceLevel[] {
  return [...side.entries()]
    .map(([price, size]) => ({ price, size }))
    .sort((a, b) => direction * compare(a.price, b.price))
}

/** Bids by price descending. */
export function sortedBids(book: Book): PriceLevel[] {
  return toLevels(book.bids, -1)
}

/** Asks by price ascending. */
export function sortedAsks(book: Book): PriceLevel[] {
  return toLevels(book.asks, 1)
}

function extreme(side: ReadonlyMap<bigint, bigint>, pickHigher: boolean): bigint | null {
  let best: bigint | null = null
  for (const price of side.keys()) {
    if (best === null || (pickHigher ? price > best : price < best)) {
      best = price
    }
  }
  return best
}

export function bestBid(book: Book): bigint | null {
  return extreme(book.bids, true)
}

export function bestAsk(book: Book): bigint | null {
  return extreme(book.asks, false)
}

/** A crossed book (best bid >= best ask) is treated as corrupted (D10). */
export function isCrossed(book: Book): boolean {
  const bid = bestBid(book)
  const ask = bestAsk(book)
  return bid !== null && ask !== null && bid >= ask
}

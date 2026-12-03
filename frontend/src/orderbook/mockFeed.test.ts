import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyDelta, applySnapshot, bestAsk, bestBid, isCrossed, type Book } from './book'
import { createMockFeed, type MockFeed } from './mockFeed'
import { parseMessage, type DeltaMessage, type FeedMessage, type SnapshotMessage } from './messages'
import { realScheduler, type FeedTransport } from './transport'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

interface Probe {
  feed: MockFeed
  raws: string[]
  opens: number
  closes: number
}

function probe(seed = 1): Probe {
  const feed = createMockFeed({ scheduler: realScheduler, seed })
  const result: Probe = { feed, raws: [], opens: 0, closes: 0 }
  feed.subscribe({
    onOpen: () => {
      result.opens += 1
    },
    onMessage: (raw) => {
      result.raws.push(raw)
    },
    onClose: () => {
      result.closes += 1
    },
  })
  return result
}

function parseAll(raws: string[]): FeedMessage[] {
  return raws.map((raw) => {
    const parsed = parseMessage(raw)
    if (parsed.kind !== 'ok') {
      throw new Error(`mock emitted an unparseable message: ${raw}`)
    }
    return parsed.message
  })
}

function asSnapshot(message: FeedMessage | undefined): SnapshotMessage {
  if (message?.type !== 'snapshot') {
    throw new Error('expected a snapshot message')
  }
  return message
}

function asDelta(message: FeedMessage | undefined): DeltaMessage {
  if (message?.type !== 'delta') {
    throw new Error('expected a delta message')
  }
  return message
}

async function snapshotOf(feed: FeedTransport): Promise<string> {
  const pending = feed.fetchSnapshot()
  await vi.advanceTimersByTimeAsync(300)
  return pending
}

describe('mock feed: connection', () => {
  it('opens asynchronously and then delivers a delta every 50 ms', async () => {
    const p = probe()
    p.feed.connect()
    expect(p.opens).toBe(0)
    await vi.advanceTimersByTimeAsync(0)
    expect(p.opens).toBe(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(p.raws).toHaveLength(20)
  })

  it('keeps seq contiguous starting after the initial snapshot seq 1000', async () => {
    const p = probe()
    p.feed.connect()
    await vi.advanceTimersByTimeAsync(2000)
    const seqs = parseAll(p.raws).map((m) => m.seq)
    expect(seqs[0]).toBe(1001)
    expect(seqs.every((seq, i) => i === 0 || seq === (seqs[i - 1] ?? 0) + 1)).toBe(true)
    expect(parseAll(p.raws).every((m) => m.type === 'delta')).toBe(true)
  })

  it('does not deliver anything before connect and after close()', async () => {
    const p = probe()
    await vi.advanceTimersByTimeAsync(1000)
    expect(p.raws).toHaveLength(0)
    p.feed.connect()
    await vi.advanceTimersByTimeAsync(200)
    const count = p.raws.length
    p.feed.close()
    await vi.advanceTimersByTimeAsync(1000)
    expect(p.raws).toHaveLength(count)
    expect(p.closes).toBe(0)
  })

  it('stops delivering to an unsubscribed handler', async () => {
    const feed = createMockFeed({ scheduler: realScheduler, seed: 1 })
    const raws: string[] = []
    const unsubscribe = feed.subscribe({
      onOpen: () => undefined,
      onMessage: (raw) => raws.push(raw),
      onClose: () => undefined,
    })
    feed.connect()
    await vi.advanceTimersByTimeAsync(200)
    unsubscribe()
    const count = raws.length
    await vi.advanceTimersByTimeAsync(500)
    expect(raws).toHaveLength(count)
  })
})

describe('mock feed: snapshot', () => {
  it('answers after 300 ms, not before', async () => {
    const p = probe()
    let resolved = false
    void p.feed.fetchSnapshot().then(() => {
      resolved = true
    })
    await vi.advanceTimersByTimeAsync(299)
    expect(resolved).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(resolved).toBe(true)
  })

  it('supports configurable delays', async () => {
    const feed = createMockFeed({ scheduler: realScheduler, seed: 1, snapshotDelayMs: 1000, deltaIntervalMs: 100 })
    const raws: string[] = []
    feed.subscribe({ onOpen: () => undefined, onMessage: (raw) => raws.push(raw), onClose: () => undefined })
    let resolved = false
    void feed.fetchSnapshot().then(() => {
      resolved = true
    })
    feed.connect()
    await vi.advanceTimersByTimeAsync(999)
    expect(resolved).toBe(false)
    expect(raws).toHaveLength(9)
    await vi.advanceTimersByTimeAsync(1)
    expect(resolved).toBe(true)
  })

  it('is a valid, uncrossed snapshot with 150 levels per side around mid 97000', async () => {
    const p = probe()
    const [message] = parseAll([await snapshotOf(p.feed)])
    expect(message?.type).toBe('snapshot')
    expect(message?.seq).toBe(1000)
    const book = applySnapshot(asSnapshot(message))
    expect(book.bids.size).toBe(150)
    expect(book.asks.size).toBe(150)
    expect(isCrossed(book)).toBe(false)
    expect(bestBid(book)).toBe(9_699_990_000_000n)
    expect(bestAsk(book)).toBe(9_700_010_000_000n)
  })

  it('carries the seq of the deltas emitted so far, so snapshot plus later deltas line up', async () => {
    const p = probe()
    p.feed.connect()
    await vi.advanceTimersByTimeAsync(500)
    const pending = p.feed.fetchSnapshot()
    const emittedAtRequest = p.raws.length
    await vi.advanceTimersByTimeAsync(300)
    const [snapshot] = parseAll([await pending])
    expect(snapshot?.seq).toBe(1000 + emittedAtRequest)
    const messages = parseAll(p.raws)
    let book = applySnapshot(asSnapshot(snapshot))
    for (const message of messages.slice(emittedAtRequest)) {
      book = applyDelta(book, asDelta(message))
    }
    expect(book.bids.size).toBeGreaterThan(0)
  })
})

describe('mock feed: content', () => {
  it('never emits an invalid message and never crosses the book over many deltas', async () => {
    const p = probe(7)
    const snapshot = parseAll([await snapshotOf(p.feed)])[0]
    p.feed.connect()
    await vi.advanceTimersByTimeAsync(120_000) // 2400 deltas, 60 mid moves
    const messages = parseAll(p.raws)
    expect(messages.length).toBeGreaterThan(2000)
    let book: Book = applySnapshot(asSnapshot(snapshot))
    let crossed = false
    let minBids = Infinity
    let minAsks = Infinity
    for (const message of messages) {
      book = applyDelta(book, asDelta(message))
      crossed ||= isCrossed(book)
      minBids = Math.min(minBids, book.bids.size)
      minAsks = Math.min(minAsks, book.asks.size)
    }
    expect(crossed).toBe(false)
    expect(minBids).toBeGreaterThanOrEqual(10)
    expect(minAsks).toBeGreaterThanOrEqual(10)
  })

  it('lets removals take a side below 10 levels and refills it to 150 in the same delta, without crossing', async () => {
    // A constant 0.6 picks the ask side and a removal on every change.
    const feed = createMockFeed({ scheduler: realScheduler, random: () => 0.6 })
    const raws: string[] = []
    feed.subscribe({ onOpen: () => undefined, onMessage: (raw) => raws.push(raw), onClose: () => undefined })
    const snapshot = parseAll([await snapshotOf(feed)])[0]
    feed.connect()
    await vi.advanceTimersByTimeAsync(10_000) // 200 deltas, 2 removals each
    let book: Book = applySnapshot(asSnapshot(snapshot))
    let crossed = false
    let minAsks = Infinity
    const refilledSizes: number[] = []
    for (const message of parseAll(raws)) {
      const delta = asDelta(message)
      book = applyDelta(book, delta)
      crossed ||= isCrossed(book)
      minAsks = Math.min(minAsks, book.asks.size)
      if (delta.asks.length > 100) {
        refilledSizes.push(book.asks.size) // only a refill changes that many levels in one delta
      }
    }
    expect(crossed).toBe(false)
    expect(refilledSizes.length).toBeGreaterThan(0)
    expect(refilledSizes.every((size) => size === 150)).toBe(true)
    expect(minAsks).toBeGreaterThanOrEqual(10)
  })

  it('changes at least one price level per delta and uses sizes of at most 4 decimals in 0.0001-5', async () => {
    const p = probe(3)
    p.feed.connect()
    await vi.advanceTimersByTimeAsync(20_000)
    for (const message of parseAll(p.raws)) {
      expect(message.bids.length + message.asks.length).toBeGreaterThanOrEqual(1)
      for (const level of [...message.bids, ...message.asks]) {
        expect(level.size === 0n || (level.size >= 10_000n && level.size <= 500_000_000n)).toBe(true)
        expect(level.size % 10_000n).toBe(0n)
      }
    }
  })

  it('never repeats a price on one side within one delta', async () => {
    const p = probe(5)
    p.feed.connect()
    await vi.advanceTimersByTimeAsync(20_000)
    for (const message of parseAll(p.raws)) {
      for (const side of [message.bids, message.asks]) {
        expect(new Set(side.map((level) => level.price)).size).toBe(side.length)
      }
    }
  })

  it('is deterministic for one seed and differs between seeds', async () => {
    const run = async (seed: number): Promise<string[]> => {
      const p = probe(seed)
      p.feed.connect()
      await vi.advanceTimersByTimeAsync(2000)
      p.feed.close()
      return p.raws
    }
    const first = await run(11)
    expect(await run(11)).toEqual(first)
    expect(await run(12)).not.toEqual(first)
  })
})

describe('mock feed: pause and kill (D18)', () => {
  it('pause stops delivery but keeps advancing seq, so resume shows a gap', async () => {
    const p = probe()
    p.feed.connect()
    await vi.advanceTimersByTimeAsync(500)
    const before = p.raws.length
    const lastSeq = parseAll(p.raws).at(-1)?.seq ?? 0
    p.feed.pause()
    await vi.advanceTimersByTimeAsync(1000)
    expect(p.raws).toHaveLength(before)
    expect(p.closes).toBe(0)
    p.feed.resume()
    await vi.advanceTimersByTimeAsync(50)
    const next = parseAll(p.raws).at(-1)?.seq ?? 0
    expect(next).toBeGreaterThan(lastSeq + 1)
    expect(next).toBe(lastSeq + 21) // 20 lost in 1000 ms, then the first delivered one
  })

  it('a snapshot requested during a pause never resolves, even after resume', async () => {
    const p = probe()
    p.feed.connect()
    await vi.advanceTimersByTimeAsync(500)
    p.feed.pause()
    let resolved = false
    void p.feed.fetchSnapshot().then(() => {
      resolved = true
    })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(resolved).toBe(false)
    p.feed.resume()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(resolved).toBe(false)
  })

  it('a snapshot requested before a pause still resolves normally', async () => {
    const p = probe()
    p.feed.connect()
    await vi.advanceTimersByTimeAsync(500)
    const pending = p.feed.fetchSnapshot()
    p.feed.pause()
    await vi.advanceTimersByTimeAsync(300)
    const [snapshot] = parseAll([await pending])
    expect(snapshot?.seq).toBe(1000 + 10)
  })

  it('kill closes the connection exactly once and stops the feed', async () => {
    const p = probe()
    p.feed.connect()
    await vi.advanceTimersByTimeAsync(300)
    p.feed.kill()
    expect(p.closes).toBe(1)
    const count = p.raws.length
    await vi.advanceTimersByTimeAsync(1000)
    expect(p.raws).toHaveLength(count)
    p.feed.kill()
    expect(p.closes).toBe(1)
  })

  it('accepts a new connection after kill', async () => {
    const p = probe()
    p.feed.connect()
    await vi.advanceTimersByTimeAsync(300)
    p.feed.kill()
    const count = p.raws.length
    p.feed.connect()
    await vi.advanceTimersByTimeAsync(300)
    expect(p.opens).toBe(2)
    expect(p.raws.length).toBeGreaterThan(count)
  })

  it('pause survives a reconnect and kill does not clear it', async () => {
    const p = probe()
    p.feed.connect()
    await vi.advanceTimersByTimeAsync(300)
    p.feed.pause()
    p.feed.kill()
    const count = p.raws.length
    p.feed.connect()
    await vi.advanceTimersByTimeAsync(1000)
    expect(p.opens).toBe(2)
    expect(p.raws).toHaveLength(count)
    expect(p.feed.paused).toBe(true)
    p.feed.resume()
    await vi.advanceTimersByTimeAsync(100)
    expect(p.raws.length).toBeGreaterThan(count)
    expect(p.feed.paused).toBe(false)
  })

  it('does not notify close when kill is called before the connection opened', () => {
    const p = probe()
    p.feed.kill()
    expect(p.closes).toBe(0)
  })
})

describe('mock feed: timer cleanup', () => {
  it('close() clears a pending snapshot timer, so no timer outlives the connection', async () => {
    const p = probe()
    p.feed.connect()
    await vi.advanceTimersByTimeAsync(100)
    void p.feed.fetchSnapshot()
    expect(vi.getTimerCount()).toBeGreaterThan(0)
    p.feed.close()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('kill() clears a pending snapshot timer too', async () => {
    const p = probe()
    p.feed.connect()
    await vi.advanceTimersByTimeAsync(100)
    void p.feed.fetchSnapshot()
    p.feed.kill()
    expect(p.closes).toBe(1)
    expect(vi.getTimerCount()).toBe(0)
  })
})

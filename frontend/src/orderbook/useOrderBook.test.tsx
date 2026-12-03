import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { parseDecimal } from './decimal'
import { createMockFeed } from './mockFeed'
import { DEFAULT_STEP } from './projection'
import { realScheduler, type FeedHandlers, type FeedTransport } from './transport'
import { useOrderBook, type Logger } from './useOrderBook'

const D = (text: string): bigint => parseDecimal(text) ?? 0n

class FakeTransport implements FeedTransport {
  handlers: FeedHandlers[] = []
  connectCalls = 0
  closeCalls = 0
  snapshotRequests: { resolve: (raw: string) => void; reject: (error: Error) => void }[] = []

  connect(): void {
    this.connectCalls += 1
  }
  close(): void {
    this.closeCalls += 1
  }
  subscribe(handlers: FeedHandlers): () => void {
    this.handlers.push(handlers)
    return () => {
      this.handlers = this.handlers.filter((h) => h !== handlers)
    }
  }
  fetchSnapshot(): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      this.snapshotRequests.push({ resolve, reject })
    })
  }

  open(): void {
    this.handlers.forEach((h) => h.onOpen())
  }
  send(raw: string): void {
    this.handlers.forEach((h) => h.onMessage(raw))
  }
  drop(): void {
    this.handlers.forEach((h) => h.onClose())
  }
}

const snapshot = (seq: number): string =>
  JSON.stringify({
    type: 'snapshot',
    seq,
    bids: [
      ['100.0', '1'],
      ['99.5', '2'],
      ['98.4', '3'],
    ],
    asks: [
      ['101.0', '1'],
      ['101.6', '2'],
    ],
  })
const delta = (seq: number, bids: string[][] = [], asks: string[][] = []): string =>
  JSON.stringify({ type: 'delta', seq, bids, asks })

interface Harness {
  transport: FakeTransport
  warn: Mock<Logger['warn']>
  renders: () => number
  view: () => ReturnType<typeof useOrderBook>
  rerender: () => void
}

function setup(): Harness {
  const transport = new FakeTransport()
  const warn = vi.fn<Logger['warn']>()
  let renders = 0
  const hook = renderHook(() => {
    renders += 1
    return useOrderBook({ transport, scheduler: realScheduler, random: () => 0.5, logger: { warn } })
  })
  return { transport, warn, renders: () => renders, view: () => hook.result.current, rerender: () => hook.rerender() }
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

/** Opens, answers the first snapshot and publishes it. */
async function goLive(h: Harness, seq = 100): Promise<void> {
  act(() => {
    h.transport.open()
  })
  await act(async () => {
    h.transport.snapshotRequests.at(-1)?.resolve(snapshot(seq))
    await Promise.resolve()
  })
  await advance(100)
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('useOrderBook: lifecycle', () => {
  it('connects on mount and starts in connecting with empty sides', () => {
    const h = setup()
    expect(h.transport.connectCalls).toBe(1)
    expect(h.view().view.status).toBe('connecting')
    expect(h.view().view.bids).toEqual([])
    expect(h.view().view.asks).toEqual([])
    expect(h.view().view.step).toBe(DEFAULT_STEP)
  })

  it('does not reconnect when the caller passes new inline logger and random functions', () => {
    const h = setup()
    h.rerender()
    h.rerender()
    expect(h.transport.connectCalls).toBe(1)
    expect(h.transport.closeCalls).toBe(0)
  })

  it('shows syncing after open, then live rows after the snapshot', async () => {
    const h = setup()
    act(() => {
      h.transport.open()
    })
    await advance(100)
    expect(h.view().view.status).toBe('syncing')
    expect(h.transport.snapshotRequests).toHaveLength(1)
    await goLive(h)
    const { view } = h.view()
    expect(view.status).toBe('live')
    expect(view.bids.map((r) => r.price)).toEqual(['100.0', '99.5', '98.0'])
    expect(view.asks.map((r) => r.price)).toEqual(['102.0', '101.0'])
    expect(view.mid).toBe('100.5')
    expect(view.spread).toBe('1.0')
  })
})

describe('useOrderBook: batching (D20)', () => {
  it('publishes at most once for 20 messages within 100 ms', async () => {
    const h = setup()
    await goLive(h)
    const before = h.renders()
    for (let i = 1; i <= 20; i += 1) {
      act(() => {
        h.transport.send(delta(100 + i, [['100.0', String(i)]]))
      })
      expect(h.renders()).toBe(before) // no render per message
      await advance(4)
    }
    await advance(100)
    expect(h.renders() - before).toBeLessThanOrEqual(1)
    expect(h.view().view.bids[0]?.size).toBe('20.0000')
  })

  it('does not publish again when nothing changed', async () => {
    const h = setup()
    await goLive(h)
    const before = h.renders()
    await advance(3000)
    expect(h.renders()).toBe(before)
  })

  it('does not publish for an ignored duplicate delta', async () => {
    const h = setup()
    await goLive(h)
    const before = h.renders()
    act(() => {
      h.transport.send(delta(100, [['100.0', '9']]))
    })
    await advance(300)
    expect(h.renders()).toBe(before)
    expect(h.warn).toHaveBeenCalledTimes(1)
  })

  it('publishes a grouping step change immediately, outside the tick', async () => {
    const h = setup()
    await goLive(h)
    act(() => {
      h.view().setStep(D('1'))
    })
    expect(h.view().view.step).toBe(D('1'))
    expect(h.view().view.bids.map((r) => r.price)).toEqual(['100', '99', '98'])
    expect(h.view().view.asks.map((r) => r.price)).toEqual(['102', '101'])
  })
})

describe('useOrderBook: grouping step while the book is discarded (D13, D19, D20)', () => {
  it('re-projects the last applied book under the new step while resyncing', async () => {
    const h = setup()
    await goLive(h)
    act(() => {
      h.transport.send(delta(102)) // gap: the book is discarded, the last rows stay visible
    })
    await advance(100)
    expect(h.view().view.status).toBe('resyncing')
    act(() => {
      h.view().setStep(D('1'))
    })
    expect(h.view().view.step).toBe(D('1'))
    expect(h.view().view.bids.map((r) => r.price)).toEqual(['100', '99', '98'])
    expect(h.view().view.asks.map((r) => r.price)).toEqual(['102', '101'])
  })

  it('re-projects the last applied book under the new step while reconnecting', async () => {
    const h = setup()
    await goLive(h)
    act(() => {
      h.transport.drop()
    })
    await advance(100)
    expect(h.view().view.status).toBe('reconnecting')
    act(() => {
      h.view().setStep(D('10'))
    })
    expect(h.view().view.bids.map((r) => r.price)).toEqual(['100', '90'])
    expect(h.view().view.asks.map((r) => r.price)).toEqual(['110'])
  })
})

describe('useOrderBook: reliability', () => {
  it('resyncs on a gap by fetching a new snapshot and keeps the last rows visible', async () => {
    const h = setup()
    await goLive(h)
    act(() => {
      h.transport.send(delta(102))
    })
    await advance(100)
    expect(h.transport.snapshotRequests).toHaveLength(2)
    expect(h.view().view.status).toBe('resyncing')
    expect(h.view().view.bids).toHaveLength(3) // last projection stays visible
    expect(h.warn).toHaveBeenCalledTimes(1)
    await act(async () => {
      h.transport.snapshotRequests[1]?.resolve(snapshot(200))
      await Promise.resolve()
    })
    await advance(100)
    expect(h.view().view.status).toBe('live')
  })

  it('ignores a snapshot response that belongs to an older request', async () => {
    const h = setup()
    await goLive(h)
    act(() => {
      h.transport.send(delta(102))
    })
    await act(async () => {
      h.transport.snapshotRequests[0]?.resolve(snapshot(500))
      await Promise.resolve()
    })
    await advance(100)
    expect(h.view().view.status).toBe('resyncing')
  })

  it('Pause then resume within 5 s: the lost deltas show up as a gap and trigger a resync', async () => {
    const h = setup()
    await goLive(h)
    await advance(2000) // paused: nothing arrives
    act(() => {
      h.transport.send(delta(141)) // 40 lost
    })
    expect(h.transport.snapshotRequests).toHaveLength(2)
    expect(h.transport.closeCalls).toBe(0)
  })

  it('Pause longer than 5 s: the watchdog closes the connection and reconnects with backoff', async () => {
    const h = setup()
    await goLive(h)
    await advance(4800)
    expect(h.transport.closeCalls).toBe(0)
    await advance(300) // watchdog is evaluated on the 100 ms tick
    expect(h.transport.closeCalls).toBe(1)
    expect(h.view().view.status).toBe('reconnecting')
    expect(h.transport.connectCalls).toBe(1)
    await advance(500)
    expect(h.transport.connectCalls).toBe(2)
    act(() => {
      h.transport.open()
    })
    expect(h.transport.snapshotRequests).toHaveLength(2)
  })

  it('Kill: a closed connection reconnects after backoff and fetches a new snapshot', async () => {
    const h = setup()
    await goLive(h)
    act(() => {
      h.transport.drop()
    })
    await advance(100)
    expect(h.view().view.status).toBe('reconnecting')
    expect(h.view().view.bids).toHaveLength(3)
    expect(h.transport.connectCalls).toBe(1)
    await advance(450) // 500 ms backoff since the drop
    expect(h.transport.connectCalls).toBe(2)
    act(() => {
      h.transport.open()
    })
    expect(h.transport.snapshotRequests).toHaveLength(2)
    await act(async () => {
      h.transport.snapshotRequests[1]?.resolve(snapshot(300))
      await Promise.resolve()
    })
    await advance(100)
    expect(h.view().view.status).toBe('live')
  })

  it('retries a rejected snapshot request after the backoff delay', async () => {
    const h = setup()
    act(() => {
      h.transport.open()
    })
    await act(async () => {
      h.transport.snapshotRequests[0]?.reject(new Error('boom'))
      await Promise.resolve()
    })
    expect(h.transport.snapshotRequests).toHaveLength(1)
    await advance(499)
    expect(h.transport.snapshotRequests).toHaveLength(1)
    await advance(1)
    expect(h.transport.snapshotRequests).toHaveLength(2)
    expect(h.warn).toHaveBeenCalledTimes(1)
  })

  it('retries a snapshot that does not answer within 5 s', async () => {
    const h = setup()
    act(() => {
      h.transport.open()
    })
    for (let i = 0; i < 49; i += 1) {
      act(() => {
        h.transport.send(delta(1000 + i)) // keeps the watchdog quiet while the snapshot hangs
      })
      await advance(100)
    }
    expect(h.transport.snapshotRequests).toHaveLength(1)
    await advance(100)
    await advance(600)
    expect(h.transport.snapshotRequests).toHaveLength(2)
  })
})

describe('useOrderBook: cleanup', () => {
  it('closes the transport, unsubscribes and clears every timer on unmount', async () => {
    const transport = new FakeTransport()
    const hook = renderHook(() => useOrderBook({ transport, scheduler: realScheduler, random: () => 0.5 }))
    act(() => {
      transport.open()
    })
    expect(vi.getTimerCount()).toBeGreaterThan(0)
    hook.unmount()
    expect(transport.closeCalls).toBe(1)
    expect(transport.handlers).toHaveLength(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('ignores a snapshot response that arrives after unmount', async () => {
    const transport = new FakeTransport()
    const warn = vi.fn<Logger['warn']>()
    const hook = renderHook(() => useOrderBook({ transport, scheduler: realScheduler, logger: { warn } }))
    act(() => {
      transport.open()
    })
    hook.unmount()
    transport.snapshotRequests[0]?.resolve(snapshot(100))
    await vi.advanceTimersByTimeAsync(1000)
    expect(vi.getTimerCount()).toBe(0)
    expect(warn).not.toHaveBeenCalled()
  })

  it('clears a pending reconnect timer on unmount', () => {
    const transport = new FakeTransport()
    const hook = renderHook(() => useOrderBook({ transport, scheduler: realScheduler, random: () => 0.5 }))
    act(() => {
      transport.drop()
    })
    expect(vi.getTimerCount()).toBeGreaterThan(0)
    hook.unmount()
    expect(vi.getTimerCount()).toBe(0)
    expect(transport.connectCalls).toBe(1)
  })
})

describe('useOrderBook with the mock feed: pause stalls snapshots (D18)', () => {
  it('keeps growing the reconnect backoff during a long pause and gets live again after resume', async () => {
    const feed = createMockFeed({ scheduler: realScheduler, seed: 1 })
    const connectTimes: number[] = []
    const connect = feed.connect.bind(feed)
    feed.connect = () => {
      connectTimes.push(Date.now())
      connect()
    }
    const warn = vi.fn<Logger['warn']>()
    const hook = renderHook(() =>
      useOrderBook({ transport: feed, scheduler: realScheduler, random: () => 0.5, logger: { warn } }),
    )
    await advance(1000)
    expect(hook.result.current.view.status).toBe('live')

    feed.pause()
    const connectsBeforePause = connectTimes.length
    await advance(60_000)
    expect(hook.result.current.view.status).not.toBe('live')

    const afterPause = connectTimes.slice(connectsBeforePause)
    const gaps = afterPause.slice(1).map((time, i) => time - (afterPause[i] ?? 0))
    expect(gaps.length).toBeGreaterThanOrEqual(4)
    for (let i = 1; i < 4; i += 1) {
      expect(gaps[i] ?? 0).toBeGreaterThan(gaps[i - 1] ?? 0) // attempt is never reset: 1 s, 2 s, 4 s, 8 s on top of the watchdog
    }

    feed.resume()
    await advance(30_000)
    expect(hook.result.current.view.status).toBe('live')
    hook.unmount()
  })
})

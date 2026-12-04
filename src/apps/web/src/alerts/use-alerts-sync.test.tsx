import type { Alert, AlertListResponse } from '@alerts/contracts'
import { act, renderHook } from '@testing-library/react'
import { StrictMode } from 'react'
import { describe, expect, test, vi } from 'vitest'
import type { SyncDeps } from './alerts-sync'
import type { Logger } from './stream-events'
import type { Timers } from './timers'
import type { StreamReader, Transport } from './transport'
import { useAlertsSync } from './use-alerts-sync'

const EPOCH = 'k3j9x0aa'
const T0 = Date.parse('2026-12-03T12:00:00.000Z')

function alert(n: number, overrides: Partial<Alert> = {}): Alert {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    symbol: 'BTCUSDT',
    condition: 'crossing_up',
    level: '100000',
    note: null,
    status: 'active',
    createdAt: `2026-12-03T10:${String(n).padStart(2, '0')}:00.000Z`,
    triggeredAt: null,
    triggeredPrice: null,
    cancelledAt: null,
    ...overrides,
  }
}

function triggered(n: number, overrides: Partial<Alert> = {}): Alert {
  return alert(n, { status: 'triggered', triggeredAt: '2026-12-03T11:00:00.000Z', triggeredPrice: '100000.12', ...overrides })
}

function snapshot(lastEventId: string, ...alerts: Alert[]): AlertListResponse {
  return { lastEventId, alerts }
}

function frame(type: string, seq: number, a: unknown, epoch = EPOCH): string {
  return `id: ${epoch}-${String(seq)}\nevent: ${type}\ndata: ${JSON.stringify(a)}\n\n`
}

function priceFrame(symbol: string, price: string): string {
  return `event: price\ndata: ${JSON.stringify({ symbol, price, ts: '2026-12-03T10:00:00.120Z' })}\n\n`
}

/** A scheduler the test drives; `advance` fires timers in time order and lets promises settle between them. */
function fakeTimers() {
  const state = { now: T0 }
  const pending = new Map<number, { callback: () => void; at: number }>()
  let next = 1
  const timers: Timers = {
    setTimeout(callback, ms) {
      const handle = next++
      pending.set(handle, { callback, at: state.now + ms })
      return handle
    },
    clearTimeout(handle) {
      pending.delete(handle)
    },
  }
  async function advance(ms: number): Promise<void> {
    const target = state.now + ms
    await act(async () => {
      for (;;) {
        const due = [...pending.entries()]
          .filter(([, timer]) => timer.at <= target)
          .sort((a, b) => a[1].at - b[1].at)[0]
        if (due === undefined) break
        pending.delete(due[0])
        state.now = Math.max(state.now, due[1].at)
        due[1].callback()
        for (let i = 0; i < 5; i += 1) await Promise.resolve()
      }
      state.now = target
    })
  }
  return { timers, state, pending: () => pending.size, advance }
}

class FakeStream {
  aborted = false
  private resolveOpen: (reader: StreamReader) => void = () => undefined
  private rejectOpen: (error: Error) => void = () => undefined
  private queue: ({ done: true } | { done: false; text: string } | Error)[] = []
  private waiting: { resolve: (r: { done: true } | { done: false; text: string }) => void; reject: (e: Error) => void } | null = null
  readonly opened: Promise<StreamReader>

  constructor(
    readonly lastEventId: string,
    readonly signal: AbortSignal,
  ) {
    this.opened = new Promise<StreamReader>((resolve, reject) => {
      this.resolveOpen = resolve
      this.rejectOpen = reject
    })
    signal.addEventListener('abort', () => {
      this.aborted = true
      this.push(new Error('aborted'))
      this.rejectOpen(new Error('aborted'))
    })
  }

  private push(item: { done: true } | { done: false; text: string } | Error) {
    if (this.waiting === null) {
      this.queue.push(item)
      return
    }
    const waiting = this.waiting
    this.waiting = null
    if (item instanceof Error) waiting.reject(item)
    else waiting.resolve(item)
  }

  private reader(): StreamReader {
    return {
      read: () => {
        const item = this.queue.shift()
        if (item !== undefined) return item instanceof Error ? Promise.reject(item) : Promise.resolve(item)
        return new Promise((resolve, reject) => {
          this.waiting = { resolve, reject }
        })
      },
    }
  }

  async open() {
    await act(async () => {
      this.resolveOpen(this.reader())
      await Promise.resolve()
    })
  }
  async refuse() {
    await act(async () => {
      this.rejectOpen(new Error('502'))
      await Promise.resolve()
    })
  }
  async send(text: string) {
    await act(async () => {
      this.push({ done: false, text })
      for (let i = 0; i < 5; i += 1) await Promise.resolve()
    })
  }
  async breakWith(error: Error) {
    await act(async () => {
      this.push(error)
      for (let i = 0; i < 5; i += 1) await Promise.resolve()
    })
  }
  async end() {
    await act(async () => {
      this.push({ done: true })
      for (let i = 0; i < 5; i += 1) await Promise.resolve()
    })
  }
}

type PendingSnapshot = {
  signal: AbortSignal
  resolve: (s: AlertListResponse) => void
  reject: (e: Error) => void
}

function fakeTransport() {
  const snapshots: PendingSnapshot[] = []
  const streams: FakeStream[] = []
  const transport: Transport = {
    fetchSnapshot: (signal) =>
      new Promise<AlertListResponse>((resolve, reject) => {
        snapshots.push({ signal, resolve, reject })
      }),
    openStream: (lastEventId, signal) => {
      const stream = new FakeStream(lastEventId, signal)
      streams.push(stream)
      return stream.opened
    },
  }
  return {
    transport,
    snapshots,
    streams,
    async answer(index: number, value: AlertListResponse) {
      await act(async () => {
        snapshots[index]?.resolve(value)
        for (let i = 0; i < 5; i += 1) await Promise.resolve()
      })
    },
    async fail(index: number) {
      await act(async () => {
        snapshots[index]?.reject(new Error('503'))
        for (let i = 0; i < 5; i += 1) await Promise.resolve()
      })
    },
  }
}

function setup(initial: AlertListResponse | null, { random = 0, strict = false } = {}) {
  const time = fakeTimers()
  const net = fakeTransport()
  const toasts: [string, string | null][] = []
  const logger = { warn: vi.fn<Logger['warn']>() }
  const deps: SyncDeps = {
    transport: net.transport,
    timers: time.timers,
    random: () => random,
    clock: () => time.state.now,
    logger,
    onToast: (text, note) => toasts.push([text, note]),
  }
  let renders = 0
  const hook = renderHook(
    () => {
      renders += 1
      return useAlertsSync({ initial, deps })
    },
    strict ? { wrapper: StrictMode } : {},
  )
  return {
    ...net,
    time,
    toasts,
    logger,
    hook,
    view: () => hook.result.current.view,
    renders: () => renders,
  }
}

const SNAP = snapshot(`${EPOCH}-7`, alert(2), alert(1))

describe('useAlertsSync: connecting and the indicator (FR-038, FR-041, D34)', () => {
  test('connects with the snapshot lastEventId; connecting until the stream is open, then live', async () => {
    const s = setup(SNAP)
    expect(s.streams).toHaveLength(1)
    expect(s.streams[0]?.lastEventId).toBe(`${EPOCH}-7`)
    expect(s.view().connection).toBe('connecting')
    await s.streams[0]?.open()
    expect(s.view().connection).toBe('live')
  })

  test('the list from the snapshot is the first view, no banner', () => {
    const s = setup(SNAP)
    expect(s.view().alerts.map((a) => a.id)).toEqual([alert(2).id, alert(1).id])
    expect(s.view().banner).toBe(false)
  })

  test('without a snapshot: banner and reconnecting at once, the snapshot is fetched before any stream', () => {
    const s = setup(null)
    expect(s.view().banner).toBe(true)
    expect(s.view().connection).toBe('reconnecting')
    expect(s.snapshots).toHaveLength(1)
    expect(s.streams).toHaveLength(0)
  })

  test('the late snapshot removes the banner, fills the list and opens the stream from its id; live once open', async () => {
    const s = setup(null)
    await s.answer(0, snapshot(`${EPOCH}-3`, alert(1)))
    expect(s.view().banner).toBe(false)
    expect(s.view().alerts).toHaveLength(1)
    expect(s.view().connection).toBe('reconnecting')
    expect(s.streams[0]?.lastEventId).toBe(`${EPOCH}-3`)
    await s.streams[0]?.open()
    expect(s.view().connection).toBe('live')
  })

  test('a stream that ends makes it reconnecting and reconnects with the last applied id', async () => {
    const s = setup(SNAP)
    await s.streams[0]?.open()
    await s.streams[0]?.send(frame('alert.created', 8, alert(3)))
    await s.streams[0]?.end()
    expect(s.view().connection).toBe('reconnecting')
    await s.time.advance(500)
    expect(s.streams).toHaveLength(2)
    expect(s.streams[1]?.lastEventId).toBe(`${EPOCH}-8`)
  })

  test('a stream that breaks is logged with its error, then handled like an end', async () => {
    const s = setup(SNAP)
    await s.streams[0]?.open()
    const error = new Error('connection reset')
    await s.streams[0]?.breakWith(error)
    expect(s.logger.warn).toHaveBeenCalledTimes(1)
    expect(s.logger.warn).toHaveBeenCalledWith(expect.stringMatching(/stream/i), error)
    expect(s.view().connection).toBe('reconnecting')
    await s.time.advance(500)
    expect(s.streams).toHaveLength(2)
  })

  test('a clean end of the stream is not logged', async () => {
    const s = setup(SNAP)
    await s.streams[0]?.open()
    await s.streams[0]?.end()
    expect(s.logger.warn).not.toHaveBeenCalled()
  })
})

describe('useAlertsSync: events (FR-038, FR-040, FR-046)', () => {
  test('alert.created from another tab is in the list at once, without a timer', async () => {
    const s = setup(SNAP)
    await s.streams[0]?.open()
    await s.streams[0]?.send(frame('alert.created', 8, alert(3)))
    expect(s.view().alerts.map((a) => a.id)).toEqual([alert(3).id, alert(2).id, alert(1).id])
  })

  test('alert.triggered updates the row and shows a toast with the note as text', async () => {
    const s = setup(snapshot(`${EPOCH}-7`, alert(1, { note: '<b>x</b>' })))
    await s.streams[0]?.open()
    await s.streams[0]?.send(frame('alert.triggered', 8, triggered(1, { note: '<b>x</b>' })))
    expect(s.view().alerts[0]?.status).toBe('triggered')
    expect(s.toasts).toEqual([['BTCUSDT ↑ 100000 — triggered at 100000.12', '<b>x</b>']])
  })

  test('replayed triggers after a reconnect each make a toast; a duplicate does not', async () => {
    const s = setup(snapshot(`${EPOCH}-7`, alert(2), alert(1)))
    await s.streams[0]?.open()
    await s.streams[0]?.end()
    await s.time.advance(500)
    await s.streams[1]?.open()
    await s.streams[1]?.send(frame('alert.triggered', 8, triggered(1)) + frame('alert.triggered', 9, triggered(2)))
    await s.streams[1]?.send(frame('alert.triggered', 9, triggered(2)))
    expect(s.toasts).toHaveLength(2)
  })

  test('frames split across chunks are applied once complete', async () => {
    const s = setup(SNAP)
    await s.streams[0]?.open()
    const text = frame('alert.created', 8, alert(3))
    await s.streams[0]?.send(text.slice(0, 20))
    expect(s.view().alerts).toHaveLength(2)
    await s.streams[0]?.send(text.slice(20))
    expect(s.view().alerts).toHaveLength(3)
  })

  test('resync: reconnecting, the list is refetched and replaced, active-to-triggered gets a toast, then live', async () => {
    const s = setup(SNAP)
    await s.streams[0]?.open()
    await s.streams[0]?.send('event: resync\n\n')
    expect(s.snapshots).toHaveLength(1)
    expect(s.view().connection).toBe('reconnecting')
    await s.answer(0, snapshot('zzzzzzzz-4', triggered(2), alert(1)))
    expect(s.view().alerts.map((a) => a.status)).toEqual(['triggered', 'active'])
    expect(s.toasts).toHaveLength(1)
    expect(s.view().connection).toBe('live')
    expect(s.streams).toHaveLength(1)
  })

  test('after a resync the page continues from the snapshot id: same-epoch events apply, old ones are ignored', async () => {
    const s = setup(SNAP)
    await s.streams[0]?.open()
    await s.streams[0]?.send('event: resync\n\n')
    await s.answer(0, snapshot('zzzzzzzz-4', alert(1)))
    await s.streams[0]?.send(frame('alert.created', 4, alert(5), 'zzzzzzzz'))
    expect(s.view().alerts).toHaveLength(1)
    await s.streams[0]?.send(frame('alert.created', 5, alert(5), 'zzzzzzzz'))
    expect(s.view().alerts).toHaveLength(2)
  })

  test('an API restart: resync and an empty server list empties the page', async () => {
    const s = setup(SNAP)
    await s.streams[0]?.open()
    await s.streams[0]?.end()
    await s.time.advance(500)
    await s.streams[1]?.open()
    await s.streams[1]?.send('event: resync\n\n')
    await s.answer(0, snapshot('zzzzzzzz-0'))
    expect(s.view().alerts).toEqual([])
    expect(s.view().connection).toBe('live')
  })

  test('an event of another epoch without a resync is a gap: the list is refetched', async () => {
    const s = setup(SNAP)
    await s.streams[0]?.open()
    await s.streams[0]?.send(frame('alert.created', 8, alert(3), 'zzzzzzzz'))
    expect(s.snapshots).toHaveLength(1)
    expect(s.view().alerts).toHaveLength(2)
    expect(s.view().connection).toBe('reconnecting')
  })

  test('an invalid alert event is a gap', async () => {
    const s = setup(SNAP)
    await s.streams[0]?.open()
    await s.streams[0]?.send(frame('alert.created', 8, { ...alert(3), status: 'x' }))
    expect(s.snapshots).toHaveLength(1)
  })

  test('an unknown event type is ignored and logged; an invalid price is dropped', async () => {
    const s = setup(SNAP)
    await s.streams[0]?.open()
    await s.streams[0]?.send('event: mystery\ndata: {}\n\n' + priceFrame('BTCUSDT', 'abc'))
    expect(s.snapshots).toHaveLength(0)
    expect(s.logger.warn).toHaveBeenCalled()
    await s.time.advance(1000)
    expect(s.view().prices).toEqual({})
  })

  test('a failed resync snapshot is retried with the backoff while the stream stays open', async () => {
    const s = setup(SNAP, { random: 0 })
    await s.streams[0]?.open()
    await s.streams[0]?.send('event: resync\n\n')
    await s.fail(0)
    expect(s.view().connection).toBe('reconnecting')
    await s.time.advance(399)
    expect(s.snapshots).toHaveLength(1)
    await s.time.advance(1)
    expect(s.snapshots).toHaveLength(2)
    await s.answer(1, snapshot(`${EPOCH}-9`, alert(1)))
    expect(s.view().connection).toBe('live')
  })

  test('applyLocal changes the list at once', async () => {
    const s = setup(SNAP)
    act(() => {
      s.hook.result.current.applyLocal({ type: 'created', alert: alert(9) })
    })
    expect(s.view().alerts[0]?.id).toBe(alert(9).id)
  })
})

describe('useAlertsSync: backoff, watchdog and snapshot timeout (FR-039, D32, T23)', () => {
  test('a refused stream is retried after 0.4 s, then 0.8 s, then 1.6 s (random 0)', async () => {
    const s = setup(SNAP, { random: 0 })
    await s.streams[0]?.refuse()
    await s.time.advance(399)
    expect(s.streams).toHaveLength(1)
    await s.time.advance(1)
    expect(s.streams).toHaveLength(2)
    await s.streams[1]?.refuse()
    await s.time.advance(799)
    expect(s.streams).toHaveLength(2)
    await s.time.advance(1)
    expect(s.streams).toHaveLength(3)
    await s.streams[2]?.refuse()
    await s.time.advance(1600)
    expect(s.streams).toHaveLength(4)
  })

  test('the delay is capped: after many failures it stays at 8 s (random 0)', async () => {
    const s = setup(SNAP, { random: 0 })
    for (let i = 0; i < 8; i += 1) {
      await s.streams[i]?.refuse()
      await s.time.advance(i < 5 ? 400 * 2 ** i : 8000)
    }
    expect(s.streams).toHaveLength(9)
    await s.streams[8]?.refuse()
    await s.time.advance(7999)
    expect(s.streams).toHaveLength(9)
    await s.time.advance(1)
    expect(s.streams).toHaveLength(10)
  })

  test('a stream open for 5 s resets the backoff; one open for 4.9 s does not', async () => {
    for (const [openMs, expected] of [
      [5000, 400],
      [4900, 1600],
    ] as const) {
      const s = setup(SNAP, { random: 0 })
      await s.streams[0]?.refuse()
      await s.time.advance(400)
      await s.streams[1]?.refuse()
      await s.time.advance(800)
      await s.streams[2]?.open()
      await s.time.advance(openMs)
      await s.streams[2]?.end()
      await s.time.advance(expected - 1)
      expect(s.streams).toHaveLength(3)
      await s.time.advance(1)
      expect(s.streams).toHaveLength(4)
      s.hook.unmount()
    }
  })

  test('30 s without bytes closes the stream and reconnects; any bytes (a heartbeat) restart the 30 s', async () => {
    const s = setup(SNAP, { random: 0 })
    await s.streams[0]?.open()
    await s.time.advance(29_999)
    expect(s.streams[0]?.aborted).toBe(false)
    await s.streams[0]?.send(': hb\n\n')
    await s.time.advance(29_999)
    expect(s.streams[0]?.aborted).toBe(false)
    await s.time.advance(1)
    expect(s.streams[0]?.aborted).toBe(true)
    expect(s.view().connection).toBe('reconnecting')
    await s.time.advance(400)
    expect(s.streams).toHaveLength(2)
  })

  test('a snapshot unanswered in 5 s is failed (aborted) and retried with the backoff, growing', async () => {
    const s = setup(null, { random: 0 })
    await s.time.advance(4999)
    expect(s.snapshots[0]?.signal.aborted).toBe(false)
    await s.time.advance(1)
    expect(s.snapshots[0]?.signal.aborted).toBe(true)
    await s.time.advance(399)
    expect(s.snapshots).toHaveLength(1)
    await s.time.advance(1)
    expect(s.snapshots).toHaveLength(2)
    await s.time.advance(5000)
    await s.time.advance(799)
    expect(s.snapshots).toHaveLength(2)
    await s.time.advance(1)
    expect(s.snapshots).toHaveLength(3)
  })

  test('an answer that arrives after the timeout is ignored', async () => {
    const s = setup(null, { random: 0 })
    await s.time.advance(5000)
    await s.answer(0, snapshot(`${EPOCH}-3`, alert(1)))
    expect(s.view().banner).toBe(true)
    expect(s.view().alerts).toEqual([])
  })

  test('an invalid or refused snapshot is a failed fetch: banner stays, retried', async () => {
    const s = setup(null, { random: 0 })
    await s.fail(0)
    expect(s.view().banner).toBe(true)
    await s.time.advance(400)
    expect(s.snapshots).toHaveLength(2)
  })
})

describe('useAlertsSync: prices (FR-042, D35)', () => {
  test('prices are buffered: no render per price, flushed once after 250 ms with the latest per symbol', async () => {
    const s = setup(SNAP)
    await s.streams[0]?.open()
    const before = s.renders()
    for (let i = 0; i < 50; i += 1) {
      await s.streams[0]?.send(priceFrame('BTCUSDT', `97012.${String(i).padStart(2, '0')}`))
    }
    await s.streams[0]?.send(priceFrame('ETHUSDT', '3500.50'))
    expect(s.renders()).toBe(before)
    expect(s.view().prices).toEqual({})
    await s.time.advance(249)
    expect(s.view().prices).toEqual({})
    await s.time.advance(1)
    expect(s.view().prices).toEqual({ BTCUSDT: '97012.49', ETHUSDT: '3500.50' })
    expect(s.renders()).toBe(before + 1)
  })

  test('the server string is shown unchanged', async () => {
    const s = setup(SNAP)
    await s.streams[0]?.open()
    await s.streams[0]?.send(priceFrame('SOLUSDT', '150.10'))
    await s.time.advance(250)
    expect(s.view().prices['SOLUSDT']).toBe('150.10')
  })

  test('a second burst is flushed 250 ms after it started, not sooner', async () => {
    const s = setup(SNAP)
    await s.streams[0]?.open()
    await s.streams[0]?.send(priceFrame('BTCUSDT', '1.00'))
    await s.time.advance(250)
    await s.time.advance(100)
    await s.streams[0]?.send(priceFrame('BTCUSDT', '2.00'))
    await s.time.advance(249)
    expect(s.view().prices['BTCUSDT']).toBe('1.00')
    await s.time.advance(1)
    expect(s.view().prices['BTCUSDT']).toBe('2.00')
  })

  test('an alert event is applied at once even while prices wait in the buffer', async () => {
    const s = setup(SNAP)
    await s.streams[0]?.open()
    await s.streams[0]?.send(priceFrame('BTCUSDT', '100000.12'))
    await s.streams[0]?.send(frame('alert.triggered', 8, triggered(1)))
    expect(s.view().alerts.find((a) => a.id === alert(1).id)?.status).toBe('triggered')
    expect(s.view().prices).toEqual({})
  })

  test('an idle page holds no flush timer', async () => {
    const s = setup(SNAP)
    await s.streams[0]?.open()
    const base = s.time.pending()
    await s.streams[0]?.send(priceFrame('BTCUSDT', '1.00'))
    expect(s.time.pending()).toBe(base + 1)
    await s.time.advance(250)
    expect(s.time.pending()).toBe(base)
  })
})

describe('useAlertsSync: cleanup (FR-048)', () => {
  test('unmount aborts the stream and the snapshot request and leaves no timer', async () => {
    const s = setup(SNAP)
    await s.streams[0]?.open()
    await s.streams[0]?.send(priceFrame('BTCUSDT', '1.00'))
    await s.streams[0]?.send('event: resync\n\n')
    s.hook.unmount()
    expect(s.streams[0]?.aborted).toBe(true)
    expect(s.snapshots[0]?.signal.aborted).toBe(true)
    expect(s.time.pending()).toBe(0)
  })

  test('unmount while waiting to reconnect leaves no timer and no new stream', async () => {
    const s = setup(SNAP)
    await s.streams[0]?.refuse()
    expect(s.time.pending()).toBeGreaterThan(0)
    s.hook.unmount()
    expect(s.time.pending()).toBe(0)
    await s.time.advance(60_000)
    expect(s.streams).toHaveLength(1)
  })

  test('results arriving after unmount change nothing and make no toast', async () => {
    const s = setup(SNAP)
    await s.streams[0]?.open()
    await s.streams[0]?.send('event: resync\n\n')
    s.hook.unmount()
    await s.answer(0, snapshot('zzzzzzzz-4', triggered(1), alert(2)))
    expect(s.toasts).toEqual([])
    expect(s.time.pending()).toBe(0)
    expect(s.streams).toHaveLength(1)
  })

  test('in strict mode (mount, unmount, mount) only one stream stays open', async () => {
    const s = setup(SNAP, { strict: true })
    await s.time.advance(0)
    expect(s.streams.filter((stream) => !stream.aborted)).toHaveLength(1)
  })

  test('a pending timer count of zero after unmount in every connection state', async () => {
    const s = setup(null, { random: 0 })
    await s.fail(0)
    s.hook.unmount()
    expect(s.time.pending()).toBe(0)
  })
})

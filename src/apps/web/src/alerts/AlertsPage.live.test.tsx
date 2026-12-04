import type { Alert, AlertListResponse } from '@alerts/contracts'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test } from 'vitest'
import { AlertsPage } from './AlertsPage'
import type { PageDeps } from './AlertsPage'
import type { Timers } from './timers'
import type { StreamReader, Transport } from './transport'

const EPOCH = 'k3j9x0aa'
const NOW = Date.parse('2026-12-03T12:00:00.000Z')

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

function frame(type: string, seq: number, a: unknown): string {
  return `id: ${EPOCH}-${String(seq)}\nevent: ${type}\ndata: ${JSON.stringify(a)}\n\n`
}

function priceFrame(symbol: string, price: string): string {
  return `event: price\ndata: ${JSON.stringify({ symbol, price, ts: '2026-12-03T10:00:00.120Z' })}\n\n`
}

function snapshot(...alerts: Alert[]): AlertListResponse {
  return { lastEventId: `${EPOCH}-7`, alerts }
}

const flush = async () => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve()
}

function fakeTimers() {
  const state = { now: NOW }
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
  async function advance(ms: number) {
    const target = state.now + ms
    await act(async () => {
      for (;;) {
        const due = [...pending.entries()].filter(([, t]) => t.at <= target).sort((a, b) => a[1].at - b[1].at)[0]
        if (due === undefined) break
        pending.delete(due[0])
        state.now = Math.max(state.now, due[1].at)
        due[1].callback()
        await flush()
      }
      state.now = target
    })
  }
  return { timers, state, advance, pending: () => pending.size }
}

/** One stream the test feeds by hand, and snapshot requests it answers by hand. */
function fakeNet() {
  const streams: {
    signal: AbortSignal
    open: () => Promise<void>
    send: (text: string) => Promise<void>
    end: () => Promise<void>
  }[] = []
  const snapshots: { signal: AbortSignal; resolve: (s: AlertListResponse) => void }[] = []
  const transport: Transport = {
    fetchSnapshot: (signal) =>
      new Promise((resolve) => {
        snapshots.push({ signal, resolve })
      }),
    openStream: (_id, signal) =>
      new Promise<StreamReader>((resolveOpen, rejectOpen) => {
        const queue: ({ done: true } | { done: false; text: string })[] = []
        let waiting: ((r: { done: true } | { done: false; text: string }) => void) | null = null
        const push = (item: { done: true } | { done: false; text: string }) => {
          if (waiting === null) queue.push(item)
          else {
            const w = waiting
            waiting = null
            w(item)
          }
        }
        signal.addEventListener('abort', () => {
          rejectOpen(new Error('aborted'))
        })
        streams.push({
          signal,
          open: async () => {
            await act(async () => {
              resolveOpen({
                read: () => {
                  const item = queue.shift()
                  return item !== undefined ? Promise.resolve(item) : new Promise((r) => (waiting = r))
                },
              })
              await flush()
            })
          },
          send: async (text) => {
            await act(async () => {
              push({ done: false, text })
              await flush()
            })
          },
          end: async () => {
            await act(async () => {
              push({ done: true })
              await flush()
            })
          },
        })
      }),
  }
  return { transport, streams, snapshots }
}

function setup(initial: AlertListResponse | null) {
  const time = fakeTimers()
  const net = fakeNet()
  const deps: Partial<PageDeps> = {
    fetch: () => Promise.reject(new Error('no HTTP in this test')),
    clock: () => time.state.now,
    timers: time.timers,
    transport: net.transport,
    random: () => 0,
    logger: { warn: () => undefined },
    zone: 'UTC',
  }
  const view = render(<AlertsPage initial={initial} uid="alice" deps={deps} />)
  return { ...view, ...net, time, user: userEvent.setup({ advanceTimers: () => undefined }) }
}

const indicator = () => screen.getByRole('status', { name: 'Connection' })
const table = () => screen.getByRole('table', { name: 'Alerts' })
const price = () => screen.getByRole('status', { name: 'Current price' })
const region = () => screen.getByRole('region', { name: 'Notifications' })

describe('AlertsPage: connection indicator and dimming (FR-041, D34)', () => {
  test('connecting first, with the list visible and dimmed', () => {
    setup(snapshot(alert(1)))
    expect(indicator()).toHaveTextContent(/^connecting$/)
    expect(table()).toHaveAttribute('data-stale', 'true')
    expect(table()).toHaveStyle({ opacity: '0.5' })
    expect(within(table()).getAllByRole('row')).toHaveLength(2)
  })

  test('live once the stream is open: not dimmed', async () => {
    const { streams } = setup(snapshot(alert(1)))
    await streams[0]?.open()
    expect(indicator()).toHaveTextContent(/^live$/)
    expect(table()).not.toHaveAttribute('data-stale')
  })

  test('reconnecting and dimmed again when the stream ends, and while a resync snapshot is pending', async () => {
    const { streams } = setup(snapshot(alert(1)))
    await streams[0]?.open()
    await streams[0]?.send('event: resync\n\n')
    expect(indicator()).toHaveTextContent(/^reconnecting$/)
    expect(table()).toHaveAttribute('data-stale', 'true')
  })

  test('the resync snapshot applied: live, not dimmed, list replaced', async () => {
    const { streams, snapshots } = setup(snapshot(alert(1)))
    await streams[0]?.open()
    await streams[0]?.send('event: resync\n\n')
    await act(async () => {
      snapshots[0]?.resolve({ lastEventId: 'zzzzzzzz-0', alerts: [] })
      await flush()
    })
    expect(indicator()).toHaveTextContent(/^live$/)
    expect(table()).not.toHaveAttribute('data-stale')
    expect(screen.getByText('No alerts yet')).toBeInTheDocument()
  })
})

describe('AlertsPage: banner after a failed load (FR-037, FR-041)', () => {
  test('without a snapshot: banner, reconnecting, then the snapshot removes the banner and shows the list', async () => {
    const { snapshots, streams } = setup(null)
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load alerts')
    expect(indicator()).toHaveTextContent(/^reconnecting$/)
    await act(async () => {
      snapshots[0]?.resolve(snapshot(alert(1)))
      await flush()
    })
    expect(screen.queryByText('Could not load alerts')).not.toBeInTheDocument()
    expect(within(table()).getAllByRole('row')).toHaveLength(2)
    await streams[0]?.open()
    expect(indicator()).toHaveTextContent(/^live$/)
  })
})

describe('AlertsPage: current price next to the form (FR-042, D35)', () => {
  test('— before the first price, then the server string for the selected symbol, at most every 250 ms', async () => {
    const { streams, time } = setup(snapshot())
    await streams[0]?.open()
    expect(price()).toHaveTextContent('—')
    expect(screen.getByRole('form', { name: 'New alert' })).toContainElement(price())
    await streams[0]?.send(priceFrame('BTCUSDT', '97012.50'))
    expect(price()).toHaveTextContent('—')
    await time.advance(250)
    expect(price()).toHaveTextContent(/^97012\.50$/)
  })

  test('changing the symbol shows that symbol, or — if it has no price yet', async () => {
    const { streams, time } = setup(snapshot())
    await streams[0]?.open()
    await streams[0]?.send(priceFrame('BTCUSDT', '97012.50') + priceFrame('ETHUSDT', '3500.1'))
    await time.advance(250)
    await userEvent.setup().selectOptions(screen.getByRole('combobox', { name: 'Symbol' }), 'ETHUSDT')
    expect(price()).toHaveTextContent(/^3500\.1$/)
    await userEvent.setup().selectOptions(screen.getByRole('combobox', { name: 'Symbol' }), 'SOLUSDT')
    expect(price()).toHaveTextContent('—')
  })
})

describe('AlertsPage: live rows and trigger toasts (FR-046, D38, T12)', () => {
  test('a trigger changes the row at once and shows "BTCUSDT ↑ 100000 — triggered at 100000.12" for 8 s', async () => {
    const { streams, time } = setup(snapshot(alert(1)))
    await streams[0]?.open()
    await streams[0]?.send(frame('alert.triggered', 8, triggered(1)))
    const row = document.querySelector(`[data-alert-id="${alert(1).id}"]`)
    if (!(row instanceof HTMLElement)) throw new Error('row not found')
    expect(row).toHaveTextContent('triggered')
    expect(within(row).queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument()
    expect(within(region()).getByRole('alert')).toHaveTextContent('BTCUSDT ↑ 100000 — triggered at 100000.12')
    await time.advance(7999)
    expect(within(region()).getAllByRole('alert')).toHaveLength(1)
    await time.advance(1)
    expect(within(region()).queryAllByRole('alert')).toHaveLength(0)
  })

  test('the note of a triggered alert is shown as text, never as markup', async () => {
    const note = '<img src=x onerror=alert(1)>'
    const { streams, container } = setup(snapshot(alert(1, { note })))
    await streams[0]?.open()
    await streams[0]?.send(frame('alert.triggered', 8, triggered(1, { note })))
    expect(within(region()).getByRole('alert')).toHaveTextContent(note)
    expect(container.querySelector('img')).toBeNull()
  })

  test('five triggers at once: three toasts and "+2 more"', async () => {
    const list = [5, 4, 3, 2, 1].map((n) => alert(n))
    const { streams } = setup(snapshot(...list))
    await streams[0]?.open()
    const text = [1, 2, 3, 4, 5].map((n) => frame('alert.triggered', 7 + n, triggered(n))).join('')
    await streams[0]?.send(text)
    expect(within(region()).getAllByRole('alert')).toHaveLength(3)
    expect(within(region()).getByText('+2 more')).toBeInTheDocument()
  })

  test('an alert created in another tab appears without a reload', async () => {
    const { streams } = setup(snapshot())
    await streams[0]?.open()
    await streams[0]?.send(frame('alert.created', 8, alert(3)))
    expect(document.querySelector(`[data-alert-id="${alert(3).id}"]`)).not.toBeNull()
    expect(screen.queryByText('No alerts yet')).not.toBeInTheDocument()
  })

  test('after a resync, an alert active here and triggered there shows a toast', async () => {
    const { streams, snapshots } = setup(snapshot(alert(1)))
    await streams[0]?.open()
    await streams[0]?.send('event: resync\n\n')
    await act(async () => {
      snapshots[0]?.resolve({ lastEventId: 'zzzzzzzz-3', alerts: [triggered(1)] })
      await flush()
    })
    expect(within(region()).getByRole('alert')).toHaveTextContent('BTCUSDT ↑ 100000 — triggered at 100000.12')
  })
})

describe('AlertsPage: cleanup (FR-048)', () => {
  test('unmount aborts the stream and leaves no timer', async () => {
    const { streams, unmount, time } = setup(snapshot(alert(1)))
    await streams[0]?.open()
    await streams[0]?.send(priceFrame('BTCUSDT', '1.00'))
    await streams[0]?.send(frame('alert.triggered', 8, triggered(1)))
    unmount()
    expect(streams[0]?.signal.aborted).toBe(true)
    expect(time.pending()).toBe(0)
  })
})

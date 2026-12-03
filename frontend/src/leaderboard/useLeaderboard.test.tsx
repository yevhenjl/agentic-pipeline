import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeTransport } from './fakeTransport'
import type { Entry, Leaderboard } from './messages'
import { useLeaderboard, type Logger } from './useLeaderboard'

const entry = (rank: number, user_id: string, pnl_pct = '0.00'): Entry => ({ rank, user_id, pnl_pct })
const board = (seq: number, entries: Entry[] = [entry(1, 'a')], standing: Entry | null = null): Leaderboard => ({
  seq,
  entries,
  standing,
})
const snapshot = (b: Leaderboard): string => JSON.stringify(b)
const update = (b: Leaderboard): string => JSON.stringify({ type: 'update', ...b })

function setup() {
  const transport = new FakeTransport()
  const warn = vi.fn<Logger['warn']>()
  const logger: Logger = { warn }
  const renders = { count: 0 }
  const hook = renderHook(() => {
    renders.count += 1
    return useLeaderboard({ transport, logger, random: () => 0.5 })
  })
  return { transport, warn, renders, hook }
}

async function goLive(transport: FakeTransport, seq = 10): Promise<void> {
  act(() => {
    transport.open()
  })
  await act(async () => {
    transport.snapshotRequests[0].resolve(snapshot(board(seq)))
    await Promise.resolve()
  })
}

describe('useLeaderboard', () => {
  it('connects on mount and starts connecting with nothing applied', () => {
    const { transport, hook } = setup()
    expect(transport.connectCalls).toBe(1)
    expect(hook.result.current.status).toBe('connecting')
    expect(hook.result.current.applied).toBeNull()
  })

  it('goes syncing on open, then live with the snapshot applied', async () => {
    const { transport, hook } = setup()
    act(() => {
      transport.open()
    })
    expect(hook.result.current.status).toBe('syncing')
    expect(transport.snapshotRequests).toHaveLength(1)
    await act(async () => {
      transport.snapshotRequests[0].resolve(snapshot(board(10)))
      await Promise.resolve()
    })
    expect(hook.result.current.status).toBe('live')
    expect(hook.result.current.applied).toEqual(board(10))
  })

  it('does not re-render for messages buffered before the snapshot', () => {
    const { transport, renders } = setup()
    act(() => {
      transport.open()
    })
    const before = renders.count
    act(() => {
      transport.send(update(board(11)))
      transport.send(update(board(12)))
    })
    expect(renders.count).toBe(before)
  })

  it('calls setState once per applied message', async () => {
    const { transport, renders, hook } = setup()
    await goLive(transport)
    const before = renders.count
    act(() => {
      transport.send(update(board(11, [entry(1, 'b'), entry(2, 'a')])))
    })
    expect(renders.count).toBe(before + 1)
    expect(hook.result.current.applied?.seq).toBe(11)
    expect(hook.result.current.moves.get('b')).toBe('up')
    act(() => {
      transport.send(update(board(15)))
    })
    expect(renders.count).toBe(before + 2)
    expect(hook.result.current.applied?.seq).toBe(15)
  })

  it('never calls setState for stale messages', async () => {
    const { transport, renders } = setup()
    await goLive(transport)
    const before = renders.count
    act(() => {
      transport.send(update(board(10)))
      transport.send(update(board(3)))
    })
    expect(renders.count).toBe(before)
  })

  it('never calls setState for invalid or unknown messages, and logs them', async () => {
    const { transport, renders, warn } = setup()
    await goLive(transport)
    const before = renders.count
    act(() => {
      transport.send(JSON.stringify({ type: 'update', seq: 11, entries: [entry(0, 'a')], standing: null }))
      transport.send('not json')
      transport.send(JSON.stringify({ type: 'ping' }))
    })
    expect(renders.count).toBe(before)
    expect(warn).toHaveBeenCalledTimes(3)
  })

  it('keeps the indicators of the last applied state through stale messages', async () => {
    const { transport, hook } = setup()
    await goLive(transport)
    act(() => {
      transport.send(update(board(11, [entry(1, 'b'), entry(2, 'a')])))
    })
    const moves = hook.result.current.moves
    act(() => {
      transport.send(update(board(11, [entry(1, 'a'), entry(2, 'b')])))
    })
    expect(hook.result.current.moves).toBe(moves)
  })

  it('logs a failed snapshot request instead of throwing', async () => {
    const { transport, warn, hook } = setup()
    act(() => {
      transport.open()
    })
    await act(async () => {
      transport.snapshotRequests[0].reject(new Error('boom'))
      await Promise.resolve()
    })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(hook.result.current.status).toBe('syncing')
  })

  it('on unmount closes the transport, unsubscribes and ignores late snapshot responses', () => {
    const { transport, renders, hook, warn } = setup()
    act(() => {
      transport.open()
    })
    const before = renders.count
    hook.unmount()
    expect(transport.closeCalls).toBeGreaterThanOrEqual(1)
    expect(transport.handlers).toHaveLength(0)
    transport.snapshotRequests[0].resolve(snapshot(board(10)))
    transport.snapshotRequests[0].reject(new Error('late'))
    return Promise.resolve().then(() => {
      expect(renders.count).toBe(before)
      expect(warn).not.toHaveBeenCalled()
    })
  })
})


describe('useLeaderboard: reconnect', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const advance = async (ms: number): Promise<void> => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms)
    })
  }

  const resolveSnapshot = async (transport: FakeTransport, index: number, seq: number): Promise<void> => {
    await act(async () => {
      transport.snapshotRequests[index].resolve(snapshot(board(seq)))
      await Promise.resolve()
    })
  }

  it('on close shows reconnecting with the last state, closes the transport and reconnects after 500 ms', async () => {
    const { transport, hook } = setup()
    await goLive(transport)
    act(() => {
      transport.drop()
    })
    expect(hook.result.current.status).toBe('reconnecting')
    expect(hook.result.current.applied).toEqual(board(10))
    expect(transport.closeCalls).toBe(1)
    await advance(499)
    expect(transport.connectCalls).toBe(1)
    await advance(1)
    expect(transport.connectCalls).toBe(2)
  })

  it('keeps reconnecting with growing delays when reconnect attempts fail before opening, one socket per attempt', async () => {
    const { transport, hook } = setup()
    await goLive(transport)
    act(() => {
      transport.drop()
    })
    const delays = [500, 1000, 2000, 4000]
    for (const [i, delay] of delays.entries()) {
      expect(hook.result.current.status).toBe('reconnecting')
      await advance(delay - 1)
      expect(transport.connectCalls).toBe(1 + i)
      await advance(1)
      expect(transport.connectCalls).toBe(2 + i)
      act(() => {
        transport.drop() // the attempt failed before opening
      })
    }
    await advance(7999)
    expect(transport.connectCalls).toBe(5)
    await advance(1)
    expect(transport.connectCalls).toBe(6)
    expect(hook.result.current.status).toBe('reconnecting')
    act(() => {
      transport.open()
    })
    expect(hook.result.current.status).toBe('syncing')
    expect(transport.snapshotRequests).toHaveLength(2)
  })

  it('fetches a fresh snapshot after the reconnect and compares moves with the state before the disconnect', async () => {
    const { transport, hook } = setup()
    act(() => {
      transport.open()
    })
    await act(async () => {
      transport.snapshotRequests[0].resolve(snapshot(board(10, [entry(1, 'a'), entry(2, 'b')])))
      await Promise.resolve()
    })
    act(() => {
      transport.drop()
    })
    await advance(500)
    act(() => {
      transport.open()
    })
    expect(transport.snapshotRequests).toHaveLength(2)
    act(() => {
      transport.send(update(board(21, [entry(1, 'b'), entry(2, 'a')])))
    })
    await act(async () => {
      transport.snapshotRequests[1].resolve(snapshot(board(20, [entry(1, 'a'), entry(2, 'b')])))
      await Promise.resolve()
    })
    expect(hook.result.current.status).toBe('live')
    expect(hook.result.current.applied?.seq).toBe(21)
    expect(hook.result.current.moves.get('b')).toBe('up')
    expect(hook.result.current.moves.get('a')).toBe('down')
  })

  it('doubles the delay while connections keep dying right after the snapshot, and resets after 5 s stable', async () => {
    const { transport } = setup()
    const connectsAfter = async (waitMs: number): Promise<number> => {
      await advance(waitMs)
      return transport.connectCalls
    }
    await goLive(transport, 10) // snapshot request 0
    act(() => {
      transport.drop()
    })
    expect(await connectsAfter(500)).toBe(2)
    act(() => {
      transport.open()
    })
    await resolveSnapshot(transport, 1, 11)
    await advance(4999) // not yet stable
    act(() => {
      transport.drop()
    })
    expect(await connectsAfter(999)).toBe(2) // delay is now 1000
    expect(await connectsAfter(1)).toBe(3)
    act(() => {
      transport.open()
    })
    await resolveSnapshot(transport, 2, 12)
    await advance(5000) // stable: the counter resets
    act(() => {
      transport.drop()
    })
    expect(await connectsAfter(500)).toBe(4)
  })

  it('retries a rejected snapshot request after the backoff delay while the socket is open', async () => {
    const { transport, warn } = setup()
    act(() => {
      transport.open()
    })
    await act(async () => {
      transport.snapshotRequests[0].reject(new Error('boom'))
      await Promise.resolve()
    })
    expect(warn).toHaveBeenCalledTimes(1)
    await advance(499)
    expect(transport.snapshotRequests).toHaveLength(1)
    await advance(1)
    expect(transport.snapshotRequests).toHaveLength(2)
    await resolveSnapshot(transport, 1, 5)
  })

  it('counts a snapshot request not answered within 5000 ms as failed and retries with the backoff', async () => {
    const { transport, hook, warn } = setup()
    act(() => {
      transport.open()
    })
    expect(transport.snapshotRequests).toHaveLength(1)
    await advance(4999)
    expect(transport.snapshotRequests).toHaveLength(1)
    expect(warn).not.toHaveBeenCalled()
    await advance(1)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(hook.result.current.status).toBe('syncing')
    await advance(499)
    expect(transport.snapshotRequests).toHaveLength(1)
    await advance(1)
    expect(transport.snapshotRequests).toHaveLength(2)
    // The second request hangs too: the next retry waits the next backoff step (1000 ms) after the timeout.
    await advance(5000 + 999)
    expect(transport.snapshotRequests).toHaveLength(2)
    await advance(1)
    expect(transport.snapshotRequests).toHaveLength(3)
    await resolveSnapshot(transport, 2, 9)
    expect(hook.result.current.status).toBe('live')
    expect(hook.result.current.applied?.seq).toBe(9)
  })

  it('ignores a snapshot that arrives after its request timed out', async () => {
    const { transport, hook } = setup()
    act(() => {
      transport.open()
    })
    await advance(5000)
    await resolveSnapshot(transport, 0, 99) // late answer of the timed-out request
    expect(hook.result.current.status).toBe('syncing')
    expect(hook.result.current.applied).toBeNull()
    await advance(500)
    await resolveSnapshot(transport, 1, 7)
    expect(hook.result.current.applied?.seq).toBe(7)
  })

  it('does not time out a snapshot request that was answered', async () => {
    const { transport, warn } = setup()
    act(() => {
      transport.open()
    })
    await resolveSnapshot(transport, 0, 5)
    await advance(5000)
    expect(warn).not.toHaveBeenCalled()
    expect(transport.snapshotRequests).toHaveLength(1)
  })

  it('retries an invalid snapshot with the next backoff step', async () => {
    const { transport, hook } = setup()
    act(() => {
      transport.open()
    })
    await act(async () => {
      transport.snapshotRequests[0].resolve('{"seq":1}')
      await Promise.resolve()
    })
    await advance(500)
    expect(transport.snapshotRequests).toHaveLength(2)
    await act(async () => {
      transport.snapshotRequests[1].resolve('nope')
      await Promise.resolve()
    })
    await advance(999)
    expect(transport.snapshotRequests).toHaveLength(2)
    await advance(1)
    expect(transport.snapshotRequests).toHaveLength(3)
    expect(hook.result.current.status).toBe('syncing')
  })

  it('ignores the response of a snapshot request of an older attempt', async () => {
    const { transport, hook } = setup()
    act(() => {
      transport.open()
    })
    act(() => {
      transport.drop()
    })
    await advance(500)
    act(() => {
      transport.open()
    })
    await resolveSnapshot(transport, 0, 99) // belongs to the closed connection
    expect(hook.result.current.status).toBe('syncing')
    expect(hook.result.current.applied).toBeNull()
    await resolveSnapshot(transport, 1, 7)
    expect(hook.result.current.applied?.seq).toBe(7)
  })

  it('does not call setState for the backoff bookkeeping of a stable connection', async () => {
    const { transport, renders } = setup()
    await goLive(transport)
    const before = renders.count
    await advance(5000)
    expect(renders.count).toBe(before)
  })

  it('on unmount leaves no timers behind and does not reconnect', async () => {
    const { transport, hook } = setup()
    await goLive(transport)
    act(() => {
      transport.drop()
    })
    expect(vi.getTimerCount()).toBeGreaterThan(0)
    hook.unmount()
    expect(vi.getTimerCount()).toBe(0)
    await advance(20_000)
    expect(transport.connectCalls).toBe(1)
  })

  it('on unmount clears the pending stable timer', async () => {
    const { transport, hook } = setup()
    await goLive(transport)
    expect(vi.getTimerCount()).toBe(1)
    hook.unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})

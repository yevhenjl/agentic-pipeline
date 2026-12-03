import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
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
    return useLeaderboard({ transport, logger })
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

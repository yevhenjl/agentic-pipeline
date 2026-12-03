import { describe, expect, it } from 'vitest'
import type { Entry, Leaderboard } from './messages'
import {
  createInitialState,
  leaderboardReducer,
  rankMoves,
  STABLE_MS,
  type SyncCommand,
  type SyncEvent,
  type SyncResult,
  type SyncState,
} from './sync'

const entry = (rank: number, user_id: string, pnl_pct = '0.00'): Entry => ({ rank, user_id, pnl_pct })
const board = (seq: number, entries: Entry[] = [entry(1, 'a')], standing: Entry | null = null): Leaderboard => ({ seq, entries, standing })
const wire = (b: Leaderboard, type?: string): string => JSON.stringify(type === undefined ? b : { type, ...b })
const update = (seq: number, entries: Entry[] = [entry(1, 'a')], standing: Entry | null = null): string =>
  wire(board(seq, entries, standing), 'update')

const MID = () => 0.5 // jitter factor exactly 1.0

function step(state: SyncState, event: SyncEvent, random: () => number = MID): SyncResult {
  return leaderboardReducer(state, event, random)
}

function syncing(): SyncState {
  const opened = step(createInitialState(), { type: 'open' }).state
  return opened
}

function live(seq: number, entries: Entry[] = [entry(1, 'a')], standing: Entry | null = null): SyncState {
  const opened = syncing()
  return step(opened, { type: 'snapshot', epoch: opened.epoch, raw: wire(board(seq, entries, standing)) }).state
}

describe('rankMoves', () => {
  it('marks a better rank up, a worse rank down and an unchanged rank with nothing', () => {
    const previous = board(1, [entry(5, 'up'), entry(6, 'down'), entry(7, 'same')])
    const next = board(2, [entry(3, 'up'), entry(7, 'down'), entry(7, 'same')])
    expect(rankMoves(previous, next)).toEqual(
      new Map([
        ['up', 'up'],
        ['down', 'down'],
      ]),
    )
  })

  it('marks a participant that was not present before as up', () => {
    const moves = rankMoves(board(1, [entry(1, 'a')]), board(2, [entry(1, 'a'), entry(2, 'new')]))
    expect(moves).toEqual(new Map([['new', 'up']]))
  })

  it('compares the standing row with the previous standing row', () => {
    const previous = board(1, [entry(1, 'a')], entry(23, 'me'))
    expect(rankMoves(previous, board(2, [entry(1, 'a')], entry(20, 'me')))).toEqual(new Map([['me', 'up']]))
    expect(rankMoves(previous, board(2, [entry(1, 'a')], entry(25, 'me')))).toEqual(new Map([['me', 'down']]))
    expect(rankMoves(previous, board(2, [entry(1, 'a')], entry(23, 'me')))).toEqual(new Map())
  })

  it('compares a user that moved from the standing into the top with the standing rank', () => {
    const previous = board(1, [entry(1, 'a')], entry(23, 'me'))
    const next = board(2, [entry(1, 'a'), entry(2, 'me')], entry(2, 'me'))
    expect(rankMoves(previous, next)).toEqual(new Map([['me', 'up']]))
  })

  it('marks a standing that appears for the first time as up', () => {
    const previous = board(1, [entry(1, 'a')], null)
    expect(rankMoves(previous, board(2, [entry(1, 'a')], entry(30, 'me')))).toEqual(new Map([['me', 'up']]))
  })

  it('has no base before the first applied state, so nothing is marked', () => {
    expect(rankMoves(null, board(1, [entry(1, 'a')], entry(2, 'me')))).toEqual(new Map())
  })

  it('treats an empty previous state as a base where everything is new', () => {
    expect(rankMoves(board(1, []), board(2, [entry(1, 'a')]))).toEqual(new Map([['a', 'up']]))
  })
})

describe('leaderboardReducer: connection and snapshot', () => {
  it('starts connecting with nothing applied', () => {
    const state = createInitialState()
    expect(state.status).toBe('connecting')
    expect(state.applied).toBeNull()
  })

  it('goes syncing on open and asks for a snapshot of the new epoch', () => {
    const result = step(createInitialState(), { type: 'open' })
    expect(result.state.status).toBe('syncing')
    expect(result.commands).toEqual([{ type: 'fetchSnapshot', epoch: result.state.epoch, delayMs: 0 }])
  })

  it('ignores a second open while syncing', () => {
    const state = syncing()
    const result = step(state, { type: 'open' })
    expect(result.state).toBe(state)
    expect(result.commands).toEqual([])
  })

  it('applies the snapshot and goes live', () => {
    const opened = syncing()
    const result = step(opened, {
      type: 'snapshot',
      epoch: opened.epoch,
      raw: wire(board(10, [entry(1, 'a', '1.00')], entry(23, 'me', '-0.50'))),
    })
    expect(result.state.status).toBe('live')
    expect(result.state.applied).toEqual(board(10, [entry(1, 'a', '1.00')], entry(23, 'me', '-0.50')))
    expect(result.state.moves.size).toBe(0)
  })

  it('ignores a snapshot of another epoch', () => {
    const opened = syncing()
    const result = step(opened, { type: 'snapshot', epoch: opened.epoch + 1, raw: wire(board(10, [])) })
    expect(result.state).toBe(opened)
  })

  it('logs an invalid snapshot, stays syncing and applies nothing', () => {
    const opened = syncing()
    const result = step(opened, { type: 'snapshot', epoch: opened.epoch, raw: '{"seq":1}' })
    expect(result.state.status).toBe('syncing')
    expect(result.state.applied).toBeNull()
    expect(result.commands.map((c) => c.type)).toEqual(['log', 'fetchSnapshot'])
  })
})

describe('leaderboardReducer: buffering before the snapshot', () => {
  it('buffers feed messages and applies only those newer than the snapshot', () => {
    let state = syncing()
    const { epoch } = state
    state = step(state, { type: 'message', raw: update(9, [entry(1, 'old')]) }).state
    state = step(state, { type: 'message', raw: update(10, [entry(1, 'same')]) }).state
    state = step(state, { type: 'message', raw: update(11, [entry(1, 'newer')]) }).state
    expect(state.status).toBe('syncing')
    expect(state.applied).toBeNull()
    const result = step(state, { type: 'snapshot', epoch, raw: wire(board(10, [entry(1, 'snap')])) })
    expect(result.state.status).toBe('live')
    expect(result.state.applied?.seq).toBe(11)
    expect(result.state.applied?.entries).toEqual([entry(1, 'newer')])
    expect(result.state.buffer).toEqual([])
  })

  it('applies the snapshot alone when every buffered message is not newer', () => {
    let state = syncing()
    state = step(state, { type: 'message', raw: update(4) }).state
    const result = step(state, { type: 'snapshot', epoch: state.epoch, raw: wire(board(4, [entry(1, 'snap')])) })
    expect(result.state.applied).toEqual(board(4, [entry(1, 'snap')]))
  })

  it('ignores buffered messages that are out of order and keeps the highest seq', () => {
    let state = syncing()
    state = step(state, { type: 'message', raw: update(13, [entry(1, 'x13')]) }).state
    state = step(state, { type: 'message', raw: update(12, [entry(1, 'x12')]) }).state
    const result = step(state, { type: 'snapshot', epoch: state.epoch, raw: wire(board(10, [])) })
    expect(result.state.applied?.seq).toBe(13)
  })

  it('compares the indicators of the snapshot step with the state applied before', () => {
    const before = live(5, [entry(1, 'a'), entry(2, 'b')])
    const reopened: SyncState = { ...before, status: 'syncing', epoch: before.epoch + 1, buffer: [] }
    const result = step(reopened, {
      type: 'snapshot',
      epoch: reopened.epoch,
      raw: wire(board(9, [entry(1, 'b'), entry(2, 'a')])),
    })
    expect(result.state.moves).toEqual(
      new Map([
        ['b', 'up'],
        ['a', 'down'],
      ]),
    )
  })

  it('keeps at most 100 buffered messages, dropping the oldest', () => {
    let state = syncing()
    for (let seq = 1; seq <= 101; seq += 1) {
      state = step(state, { type: 'message', raw: update(seq) }).state
    }
    expect(state.buffer).toHaveLength(100)
    expect(state.buffer[0].seq).toBe(2)
  })

  it('ignores messages before the connection opened', () => {
    const state = createInitialState()
    const result = step(state, { type: 'message', raw: update(1) })
    expect(result.state).toBe(state)
  })
})

describe('leaderboardReducer: live messages', () => {
  it('applies a message with a higher seq and computes the indicators', () => {
    const state = live(12, [entry(1, 'a'), entry(2, 'b')])
    const result = step(state, { type: 'message', raw: update(13, [entry(1, 'b'), entry(2, 'a')]) })
    expect(result.state.applied?.seq).toBe(13)
    expect(result.state.moves).toEqual(
      new Map([
        ['b', 'up'],
        ['a', 'down'],
      ]),
    )
  })

  it('applies a jump from 12 to 15', () => {
    const result = step(live(12), { type: 'message', raw: update(15) })
    expect(result.state.applied?.seq).toBe(15)
  })

  it('applies a snapshot-typed feed message like an update', () => {
    const result = step(live(12), { type: 'message', raw: wire(board(14, [entry(1, 'z')]), 'snapshot') })
    expect(result.state.applied?.seq).toBe(14)
  })

  it('ignores seq equal to or lower than the last applied and returns the same state object', () => {
    const state = live(12)
    for (const seq of [12, 11, 0]) {
      const result = step(state, { type: 'message', raw: update(seq) })
      expect(result.state).toBe(state)
    }
  })

  it('drops and logs an invalid message and returns the same state object', () => {
    const state = live(12)
    const bad = [
      JSON.stringify({ type: 'update', seq: 13, entries: [entry(1, 'a', '0.5')], standing: null }),
      JSON.stringify({ type: 'update', seq: 13, entries: [entry(0, 'a')], standing: null }),
      JSON.stringify({ type: 'update', seq: -1, entries: [], standing: null }),
      'not json',
    ]
    for (const raw of bad) {
      const result = step(state, { type: 'message', raw })
      expect(result.state).toBe(state)
      expect(result.commands.map((c) => c.type)).toEqual(['log'])
    }
  })

  it('ignores and logs an unknown type and returns the same state object', () => {
    const state = live(12)
    const result = step(state, { type: 'message', raw: JSON.stringify({ type: 'ping', seq: 99 }) })
    expect(result.state).toBe(state)
    expect(result.commands.map((c) => c.type)).toEqual(['log'])
  })

  it('does not apply a message after an invalid one differently from before', () => {
    const state = live(12)
    const afterBad = step(state, { type: 'message', raw: 'x' }).state
    const result = step(afterBad, { type: 'message', raw: update(13) })
    expect(result.state.applied?.seq).toBe(13)
  })
})


const closed: SyncEvent = { type: 'closed' }

function commandsOf<T extends SyncCommand['type']>(result: { commands: SyncCommand[] }, type: T) {
  return result.commands.filter((c): c is Extract<SyncCommand, { type: T }> => c.type === type)
}

/** Drops the connection `times` times, each time reopening it without applying a snapshot. */
function failedConnections(times: number): { state: SyncState; delays: number[] } {
  let state = createInitialState()
  const delays: number[] = []
  for (let i = 0; i < times; i += 1) {
    const result = step(state, closed)
    delays.push(commandsOf(result, 'reconnect')[0].delayMs)
    state = step(result.state, { type: 'open' }).state
  }
  return { state, delays }
}

describe('leaderboardReducer: reconnect (D25)', () => {
  it('goes reconnecting on close, keeps the last applied state and schedules a reconnect', () => {
    const state = live(12, [entry(1, 'a')])
    const result = step(state, closed)
    expect(result.state.status).toBe('reconnecting')
    expect(result.state.applied).toBe(state.applied)
    expect(result.commands).toEqual([{ type: 'reconnect', delayMs: 500 }])
  })

  it('also reconnects when the very first connection closes', () => {
    const result = step(createInitialState(), closed)
    expect(result.state.status).toBe('reconnecting')
    expect(commandsOf(result, 'reconnect')).toHaveLength(1)
  })

  it('doubles the delay from 500 ms and caps it at 10000 ms with a fixed random', () => {
    expect(failedConnections(8).delays).toEqual([500, 1000, 2000, 4000, 8000, 10000, 10000, 10000])
  })

  it('applies the jitter 0.8 to 1.2 including at the cap', () => {
    const low = step(createInitialState(), closed, () => 0)
    expect(commandsOf(low, 'reconnect')[0].delayMs).toBeCloseTo(400, 6)
    const { state } = failedConnections(8)
    expect(commandsOf(step(state, closed, () => 1), 'reconnect')[0].delayMs).toBeCloseTo(12000, 6)
    expect(commandsOf(step(state, closed, () => 0), 'reconnect')[0].delayMs).toBeCloseTo(8000, 6)
  })

  it('schedules the next reconnect with the next backoff step when an attempt fails before opening', () => {
    let state = step(live(12), closed).state // reconnecting, attempt 1 (500 ms was scheduled with attempt 0)
    const delays: number[] = []
    for (let i = 0; i < 7; i += 1) {
      const result = step(state, closed) // the reconnect attempt never opened
      expect(result.state.status).toBe('reconnecting')
      expect(result.state.attempt).toBe(state.attempt + 1)
      delays.push(commandsOf(result, 'reconnect')[0].delayMs)
      state = result.state
    }
    expect(delays).toEqual([1000, 2000, 4000, 8000, 10000, 10000, 10000])
  })

  it('moves the epoch on when a reconnect attempt fails, so stale snapshots and stable timers stay dropped', () => {
    const reconnecting = step(live(12), closed).state
    const failed = step(reconnecting, closed).state
    expect(failed.epoch).toBeGreaterThan(reconnecting.epoch)
    expect(failed.applied).toBe(reconnecting.applied)
    expect(step(failed, { type: 'snapshot', epoch: reconnecting.epoch, raw: wire(board(20, [])) }).state).toBe(failed)
    expect(step(failed, { type: 'stable', epoch: reconnecting.epoch }).state).toBe(failed)
  })

  it('reconnects again after a failed attempt and still recovers when a later attempt opens', () => {
    let state = step(live(12), closed).state
    state = step(state, closed).state
    state = step(state, closed).state
    const opened = step(state, { type: 'open' })
    expect(opened.state.status).toBe('syncing')
    expect(opened.commands).toEqual([{ type: 'fetchSnapshot', epoch: opened.state.epoch, delayMs: 0 }])
  })

  it('ignores feed messages, snapshots and stable timers while reconnecting', () => {
    const before = live(12)
    const reconnecting = step(before, closed).state
    expect(step(reconnecting, { type: 'message', raw: update(20) }).state).toBe(reconnecting)
    expect(step(reconnecting, { type: 'snapshot', epoch: before.epoch, raw: wire(board(20, [])) }).state).toBe(reconnecting)
    expect(step(reconnecting, { type: 'stable', epoch: before.epoch }).state).toBe(reconnecting)
  })

  it('drops the buffer and ignores a late snapshot of the connection that closed while syncing', () => {
    let state = syncing()
    const oldEpoch = state.epoch
    state = step(state, { type: 'message', raw: update(11) }).state
    state = step(state, closed).state
    expect(state.buffer).toEqual([])
    expect(step(state, { type: 'snapshot', epoch: oldEpoch, raw: wire(board(10, [])) }).state).toBe(state)
  })

  it('fetches a fresh snapshot when the connection reopens', () => {
    const reconnecting = step(live(12), closed).state
    const result = step(reconnecting, { type: 'open' })
    expect(result.state.status).toBe('syncing')
    expect(result.state.applied?.seq).toBe(12)
    expect(result.commands).toEqual([{ type: 'fetchSnapshot', epoch: result.state.epoch, delayMs: 0 }])
    expect(result.state.epoch).toBeGreaterThan(reconnecting.epoch)
  })

  it('applies the new snapshot and newer buffered messages and compares moves with the state before the disconnect', () => {
    const before = live(12, [entry(1, 'a'), entry(2, 'b')])
    let state = step(step(before, closed).state, { type: 'open' }).state
    state = step(state, { type: 'message', raw: update(21, [entry(1, 'b'), entry(2, 'a'), entry(3, 'c')]) }).state
    const result = step(state, { type: 'snapshot', epoch: state.epoch, raw: wire(board(20, [entry(1, 'a'), entry(2, 'b')])) })
    expect(result.state.status).toBe('live')
    expect(result.state.applied?.seq).toBe(21)
    expect(result.state.moves).toEqual(
      new Map([
        ['b', 'up'],
        ['a', 'down'],
        ['c', 'up'],
      ]),
    )
  })

  it('applies a snapshot with a lower seq after a backend restart', () => {
    const state = step(step(live(500), closed).state, { type: 'open' }).state
    const result = step(state, { type: 'snapshot', epoch: state.epoch, raw: wire(board(3, [entry(1, 'z')])) })
    expect(result.state.applied?.seq).toBe(3)
    expect(result.state.status).toBe('live')
  })
})

describe('leaderboardReducer: backoff reset after a stable connection (D25)', () => {
  it('starts a stable timer of 5 s for the epoch when a snapshot is applied', () => {
    const opened = syncing()
    const result = step(opened, { type: 'snapshot', epoch: opened.epoch, raw: wire(board(10)) })
    expect(STABLE_MS).toBe(5000)
    expect(commandsOf(result, 'startStableTimer')).toEqual([
      { type: 'startStableTimer', epoch: opened.epoch, delayMs: STABLE_MS },
    ])
    expect(result.state.attempt).toBe(0)
  })

  it('keeps the attempt counter after a snapshot is applied and resets it only on stable', () => {
    let state = failedConnections(3).state // attempt 3
    const opened = step(state, closed).state // attempt 4
    state = step(opened, { type: 'open' }).state
    const applied = step(state, { type: 'snapshot', epoch: state.epoch, raw: wire(board(10)) }).state
    expect(applied.attempt).toBe(4)
    const stable = step(applied, { type: 'stable', epoch: applied.epoch }).state
    expect(stable.attempt).toBe(0)
    expect(commandsOf(step(stable, closed), 'reconnect')[0].delayMs).toBe(500)
  })

  it('keeps growing the delays when the connection dies right after each snapshot', () => {
    let state = createInitialState()
    const delays: number[] = []
    for (let i = 0; i < 4; i += 1) {
      state = step(state, { type: 'open' }).state
      state = step(state, { type: 'snapshot', epoch: state.epoch, raw: wire(board(10 + i)) }).state
      const result = step(state, closed)
      delays.push(commandsOf(result, 'reconnect')[0].delayMs)
      state = result.state
    }
    expect(delays).toEqual([500, 1000, 2000, 4000])
  })

  it('ignores the stable timer of an earlier connection', () => {
    let state = step(createInitialState(), { type: 'open' }).state
    state = step(state, { type: 'snapshot', epoch: state.epoch, raw: wire(board(10)) }).state
    const oldEpoch = state.epoch
    state = step(step(state, closed).state, { type: 'open' }).state
    const result = step(state, { type: 'stable', epoch: oldEpoch })
    expect(result.state).toBe(state)
    expect(state.attempt).toBe(1)
  })

  it('does not reset the attempt counter for a failed or invalid snapshot', () => {
    const reopened = step(step(live(12), closed).state, { type: 'open' }).state
    const failed = step(reopened, { type: 'snapshot', epoch: reopened.epoch, raw: 'bad' }).state
    expect(failed.attempt).toBe(2)
  })

  it('has no inactivity watchdog: a silent live connection stays live', () => {
    const state = live(12)
    expect(step(state, { type: 'stable', epoch: state.epoch }).state.status).toBe('live')
  })
})

describe('leaderboardReducer: snapshot retry (D25)', () => {
  it('retries a failed fetch with the same backoff and a new epoch while the socket is open', () => {
    const opened = syncing()
    const first = step(opened, { type: 'snapshotFailed', epoch: opened.epoch })
    expect(first.state.status).toBe('syncing')
    expect(first.state.epoch).toBe(opened.epoch + 1)
    expect(commandsOf(first, 'fetchSnapshot')).toEqual([{ type: 'fetchSnapshot', epoch: opened.epoch + 1, delayMs: 500 }])
    const second = step(first.state, { type: 'snapshotFailed', epoch: first.state.epoch })
    expect(commandsOf(second, 'fetchSnapshot')[0].delayMs).toBe(1000)
    expect(commandsOf(second, 'log')).toHaveLength(1)
  })

  it('retries an invalid snapshot with the backoff and logs it', () => {
    const opened = syncing()
    const result = step(opened, { type: 'snapshot', epoch: opened.epoch, raw: JSON.stringify({ seq: 1, entries: [], standing: 3 }) })
    expect(commandsOf(result, 'log')).toHaveLength(1)
    expect(commandsOf(result, 'fetchSnapshot')).toEqual([{ type: 'fetchSnapshot', epoch: opened.epoch + 1, delayMs: 500 }])
  })

  it('ignores the response and the failure of an older attempt', () => {
    const opened = syncing()
    const retried = step(opened, { type: 'snapshotFailed', epoch: opened.epoch }).state
    expect(step(retried, { type: 'snapshot', epoch: opened.epoch, raw: wire(board(10)) }).state).toBe(retried)
    expect(step(retried, { type: 'snapshotFailed', epoch: opened.epoch }).state).toBe(retried)
  })

  it('keeps the buffered messages while retrying', () => {
    let state = syncing()
    state = step(state, { type: 'message', raw: update(11) }).state
    state = step(state, { type: 'snapshotFailed', epoch: state.epoch }).state
    expect(state.buffer).toHaveLength(1)
    const result = step(state, { type: 'snapshot', epoch: state.epoch, raw: wire(board(10)) })
    expect(result.state.applied?.seq).toBe(11)
  })

  it('ignores a failure when the socket is not open', () => {
    const reconnecting = step(live(12), closed).state
    expect(step(reconnecting, { type: 'snapshotFailed', epoch: reconnecting.epoch }).state).toBe(reconnecting)
  })
})

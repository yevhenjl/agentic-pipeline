import { describe, expect, it } from 'vitest'
import type { Entry, Leaderboard } from './messages'
import { createInitialState, leaderboardReducer, rankMoves, type SyncResult, type SyncState } from './sync'

const entry = (rank: number, user_id: string, pnl_pct = '0.00'): Entry => ({ rank, user_id, pnl_pct })
const board = (seq: number, entries: Entry[], standing: Entry | null = null): Leaderboard => ({ seq, entries, standing })
const wire = (b: Leaderboard, type?: string): string => JSON.stringify(type === undefined ? b : { type, ...b })
const update = (seq: number, entries: Entry[] = [entry(1, 'a')], standing: Entry | null = null): string =>
  wire(board(seq, entries, standing), 'update')

function step(state: SyncState, event: Parameters<typeof leaderboardReducer>[1]): SyncResult {
  return leaderboardReducer(state, event)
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
    expect(result.commands).toEqual([{ type: 'fetchSnapshot', epoch: result.state.epoch }])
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

  it('drops and logs an invalid snapshot and stays syncing', () => {
    const opened = syncing()
    const result = step(opened, { type: 'snapshot', epoch: opened.epoch, raw: '{"seq":1}' })
    expect(result.state).toBe(opened)
    expect(result.commands).toHaveLength(1)
    expect(result.commands[0].type).toBe('log')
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

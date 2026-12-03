import { describe, expect, it } from 'vitest'
import { bestAsk, bestBid } from './book'
import {
  BUFFER_LIMIT,
  createInitialState,
  syncReducer,
  SNAPSHOT_TIMEOUT_MS,
  WATCHDOG_MS,
  type SyncCommand,
  type SyncEvent,
  type SyncState,
} from './sync'

const MID = () => 0.5 // jitter factor exactly 1.0

interface Run {
  state: SyncState
  commands: SyncCommand[]
}

function feed(state: SyncState, events: SyncEvent[], random: () => number = MID): Run {
  const run: Run = { state, commands: [] }
  for (const event of events) {
    const result = syncReducer(run.state, event, random)
    run.state = result.state
    run.commands.push(...result.commands)
  }
  return run
}

const snapshotRaw = (seq: number, bids: string[][] = [['100', '1']], asks: string[][] = [['101', '1']]): string =>
  JSON.stringify({ type: 'snapshot', seq, bids, asks })
const deltaRaw = (seq: number, bids: string[][] = [], asks: string[][] = []): string =>
  JSON.stringify({ type: 'delta', seq, bids, asks })

const open = (now = 0): SyncEvent => ({ type: 'open', now })
const msg = (raw: string, now = 0): SyncEvent => ({ type: 'message', raw, now })
const snap = (epoch: number, raw: string, now = 0): SyncEvent => ({ type: 'snapshot', epoch, raw, now })
const closed = (now = 0): SyncEvent => ({ type: 'closed', now })
const tick = (now: number): SyncEvent => ({ type: 'tick', now })

function fetches(commands: SyncCommand[]) {
  return commands.filter((c) => c.type === 'fetchSnapshot')
}
function reconnects(commands: SyncCommand[]) {
  return commands.filter((c) => c.type === 'reconnect')
}
function logs(commands: SyncCommand[]) {
  return commands.filter((c) => c.type === 'log')
}

/** A state that is live with seq 100 and book bid 100 / ask 101, epoch known from the open event. */
function liveState(): SyncState {
  const run = feed(createInitialState(), [open(), snap(1, snapshotRaw(100))])
  expect(run.state.status).toBe('live')
  return run.state
}

describe('connection and first snapshot', () => {
  it('starts in connecting with no book', () => {
    const state = createInitialState()
    expect(state.status).toBe('connecting')
    expect(state.book).toBeNull()
  })

  it('moves to syncing on open and requests a snapshot immediately', () => {
    const run = feed(createInitialState(), [open()])
    expect(run.state.status).toBe('syncing')
    expect(run.commands).toEqual([{ type: 'fetchSnapshot', epoch: 1, delayMs: 0 }])
  })

  it('becomes live once the snapshot for the current epoch is applied', () => {
    const run = feed(createInitialState(), [open(), snap(1, snapshotRaw(100))])
    expect(run.state.status).toBe('live')
    expect(bestBid(run.state.book ?? { bids: new Map(), asks: new Map() })).toBe(10_000_000_000n)
    expect(run.state.lastSeq).toBe(100)
  })
})

describe('buffering before the snapshot (D6)', () => {
  it('buffers deltas that arrive before the snapshot', () => {
    const run = feed(createInitialState(), [open(), msg(deltaRaw(101)), msg(deltaRaw(102))])
    expect(run.state.buffer.map((d) => d.seq)).toEqual([101, 102])
    expect(run.state.book).toBeNull()
    expect(run.state.status).toBe('syncing')
  })

  it('drops buffered deltas with seq <= S and applies the rest in order', () => {
    const run = feed(createInitialState(), [
      open(),
      msg(deltaRaw(99, [['100', '9']])),
      msg(deltaRaw(100, [['100', '8']])),
      msg(deltaRaw(101, [['99', '2']])),
      msg(deltaRaw(102, [], [['102', '3']])),
      snap(1, snapshotRaw(100)),
    ])
    expect(run.state.status).toBe('live')
    expect(run.state.lastSeq).toBe(102)
    expect(run.state.buffer).toEqual([])
    expect(run.state.book?.bids.get(10_000_000_000n)).toBe(100_000_000n) // 99/100 buffered deltas were dropped
    expect(run.state.book?.bids.get(9_900_000_000n)).toBe(200_000_000n)
    expect(run.state.book?.asks.get(10_200_000_000n)).toBe(300_000_000n)
  })

  it('treats a first applicable delta of exactly S+1 as contiguous', () => {
    const run = feed(createInitialState(), [open(), msg(deltaRaw(101)), snap(1, snapshotRaw(100))])
    expect(run.state.status).toBe('live')
    expect(run.state.lastSeq).toBe(101)
  })

  it('treats a first applicable delta of S+2 as a gap and resyncs', () => {
    const run = feed(createInitialState(), [open(), msg(deltaRaw(102)), snap(1, snapshotRaw(100))])
    expect(run.state.book).toBeNull()
    expect(run.state.buffer).toEqual([])
    expect(fetches(run.commands).at(-1)).toEqual({ type: 'fetchSnapshot', epoch: 2, delayMs: 0 })
    expect(logs(run.commands)).toHaveLength(1)
  })

  it('treats a gap inside the buffer as a gap', () => {
    const run = feed(createInitialState(), [open(), msg(deltaRaw(101)), msg(deltaRaw(103)), snap(1, snapshotRaw(100))])
    expect(run.state.book).toBeNull()
    expect(fetches(run.commands).at(-1)?.type).toBe('fetchSnapshot')
    expect(run.state.epoch).toBe(2)
  })

  it('accepts exactly 1000 buffered deltas', () => {
    const events = Array.from({ length: BUFFER_LIMIT }, (_, i) => msg(deltaRaw(101 + i)))
    const run = feed(createInitialState(), [open(), ...events])
    expect(run.state.buffer).toHaveLength(1000)
    expect(fetches(run.commands)).toHaveLength(1) // only the initial request
  })

  it('clears the buffer and re-requests the snapshot on the 1001st delta', () => {
    const events = Array.from({ length: BUFFER_LIMIT + 1 }, (_, i) => msg(deltaRaw(101 + i)))
    const run = feed(createInitialState(), [open(), ...events])
    expect(run.state.buffer).toEqual([])
    expect(run.state.epoch).toBe(2)
    expect(fetches(run.commands).at(-1)).toEqual({ type: 'fetchSnapshot', epoch: 2, delayMs: 0 })
    expect(logs(run.commands)).toHaveLength(1)
  })
})

describe('live sequencing (D7, D8)', () => {
  it('applies a delta with seq == L+1', () => {
    const run = feed(liveState(), [msg(deltaRaw(101, [['100', '5']]))])
    expect(run.state.lastSeq).toBe(101)
    expect(run.state.book?.bids.get(10_000_000_000n)).toBe(500_000_000n)
    expect(run.commands).toEqual([])
  })

  it('ignores and logs a duplicate (seq == L) and a stale (seq < L) delta', () => {
    const duplicate = feed(liveState(), [msg(deltaRaw(100, [['100', '5']]))])
    expect(duplicate.state.lastSeq).toBe(100)
    expect(duplicate.state.book?.bids.get(10_000_000_000n)).toBe(100_000_000n)
    expect(logs(duplicate.commands)).toHaveLength(1)
    expect(fetches(duplicate.commands)).toEqual([])
    const stale = feed(liveState(), [msg(deltaRaw(50))])
    expect(stale.state.lastSeq).toBe(100)
    expect(logs(stale.commands)).toHaveLength(1)
    expect(stale.state.status).toBe('live')
  })

  it('resyncs on a gap (seq == L+2): discards the book and requests a new snapshot', () => {
    const run = feed(liveState(), [msg(deltaRaw(102))])
    expect(run.state.status).toBe('resyncing')
    expect(run.state.book).toBeNull()
    expect(run.state.buffer).toEqual([])
    expect(run.commands.filter((c) => c.type !== 'log')).toEqual([{ type: 'fetchSnapshot', epoch: 2, delayMs: 0 }])
    expect(logs(run.commands)).toHaveLength(1)
  })

  it('buffers deltas that arrive while resyncing and applies them after the new snapshot', () => {
    const run = feed(liveState(), [
      msg(deltaRaw(105)),
      msg(deltaRaw(106)),
      msg(deltaRaw(107, [['100', '7']])),
      snap(2, snapshotRaw(106)),
    ])
    expect(run.state.status).toBe('live')
    expect(run.state.lastSeq).toBe(107)
    expect(run.state.book?.bids.get(10_000_000_000n)).toBe(700_000_000n)
  })

  it('ignores a snapshot response from an older epoch', () => {
    const run = feed(liveState(), [msg(deltaRaw(102)), snap(1, snapshotRaw(500))])
    expect(run.state.status).toBe('resyncing')
    expect(run.state.book).toBeNull()
    expect(run.state.epoch).toBe(2)
  })
})

describe('invalid, unknown and crossed input (D3, D5, D10)', () => {
  it('ignores and logs an unknown type without touching the book', () => {
    const before = liveState()
    const run = feed(before, [msg(JSON.stringify({ type: 'ping' }))])
    expect(run.state.book).toBe(before.book)
    expect(run.state.status).toBe('live')
    expect(logs(run.commands)).toHaveLength(1)
    expect(fetches(run.commands)).toEqual([])
  })

  it('resyncs on an invalid delta', () => {
    for (const raw of ['not json', deltaRaw(101, [['x', '1']]), JSON.stringify({ type: 'delta', seq: 101 })]) {
      const run = feed(liveState(), [msg(raw)])
      expect(run.state.status).toBe('resyncing')
      expect(run.state.book).toBeNull()
      expect(fetches(run.commands)).toEqual([{ type: 'fetchSnapshot', epoch: 2, delayMs: 0 }])
      expect(logs(run.commands)).toHaveLength(1)
    }
  })

  it('stays syncing (not resyncing) when an invalid delta arrives before the first snapshot', () => {
    const run = feed(createInitialState(), [open(), msg('not json')])
    expect(run.state.status).toBe('syncing')
    expect(run.state.epoch).toBe(2)
  })

  it('resyncs when a delta crosses the book', () => {
    const run = feed(liveState(), [msg(deltaRaw(101, [['101', '1']]))])
    expect(run.state.status).toBe('resyncing')
    expect(run.state.book).toBeNull()
    expect(fetches(run.commands)).toHaveLength(1)
  })

  it('resyncs when best bid equals best ask after a delta', () => {
    const run = feed(liveState(), [msg(deltaRaw(101, [], [['100', '1']]))])
    expect(run.state.status).toBe('resyncing')
  })

  it('resyncs when a snapshot is crossed', () => {
    const run = feed(createInitialState(), [open(), snap(1, snapshotRaw(100, [['101', '1']], [['100', '1']]))])
    expect(run.state.book).toBeNull()
    expect(run.state.status).not.toBe('live')
    expect(fetches(run.commands).at(-1)).toEqual({ type: 'fetchSnapshot', epoch: 2, delayMs: 0 })
  })

  it('ignores and logs a snapshot message on the delta stream', () => {
    const before = liveState()
    const run = feed(before, [msg(snapshotRaw(500))])
    expect(run.state.book).toBe(before.book)
    expect(logs(run.commands)).toHaveLength(1)
  })

  it('re-requests an invalid snapshot with backoff and keeps buffered deltas', () => {
    const run = feed(createInitialState(), [open(), msg(deltaRaw(101)), snap(1, 'garbage')])
    expect(run.state.buffer).toHaveLength(1)
    expect(run.state.status).toBe('syncing')
    expect(fetches(run.commands).at(-1)).toEqual({ type: 'fetchSnapshot', epoch: 2, delayMs: 500 })
    expect(logs(run.commands)).toHaveLength(1)
  })

  it('treats a snapshot response that is not a snapshot as invalid', () => {
    const run = feed(createInitialState(), [open(), snap(1, deltaRaw(5))])
    expect(fetches(run.commands).at(-1)).toEqual({ type: 'fetchSnapshot', epoch: 2, delayMs: 500 })
  })

  it('treats a snapshot with a zero size as invalid', () => {
    const run = feed(createInitialState(), [open(), snap(1, snapshotRaw(100, [['100', '0']]))])
    expect(run.state.book).toBeNull()
    expect(fetches(run.commands).at(-1)?.type).toBe('fetchSnapshot')
  })
})

describe('reconnect backoff (D16)', () => {
  it('doubles from 500 ms and caps at 10000 ms with a fixed jitter source', () => {
    let state = createInitialState()
    const delays: number[] = []
    for (let i = 0; i < 7; i += 1) {
      const run = feed(state, [closed()])
      const [command] = reconnects(run.commands)
      delays.push(command?.type === 'reconnect' ? command.delayMs : -1)
      state = run.state
      state = feed(state, [open()]).state // reconnect succeeded, then dropped again before any snapshot
    }
    expect(delays).toEqual([500, 1000, 2000, 4000, 8000, 10000, 10000])
  })

  it('applies jitter 0.8 to 1.2 after the cap', () => {
    const low = feed(createInitialState(), [closed()], () => 0)
    expect(reconnects(low.commands)[0]).toEqual({ type: 'reconnect', delayMs: 400 })
    let state = createInitialState()
    for (let i = 0; i < 5; i += 1) {
      state = feed(state, [closed(), open()]).state
    }
    const capped = reconnects(feed(state, [closed()], () => 1).commands)[0]
    expect(capped?.type === 'reconnect' && capped.delayMs).toBeCloseTo(12000, 6)
    const cappedLow = reconnects(feed(state, [closed()], () => 0).commands)[0]
    expect(cappedLow?.type === 'reconnect' && cappedLow.delayMs).toBeCloseTo(8000, 6)
  })

  it('goes to reconnecting, discards the book and ignores late snapshots and messages', () => {
    const run = feed(liveState(), [closed()])
    expect(run.state.status).toBe('reconnecting')
    expect(run.state.book).toBeNull()
    const late = feed(run.state, [snap(1, snapshotRaw(500)), msg(deltaRaw(101))])
    expect(late.state.book).toBeNull()
    expect(late.state.buffer).toEqual([])
    expect(late.state.status).toBe('reconnecting')
  })

  it('does not schedule a second reconnect when closed arrives while already reconnecting', () => {
    const run = feed(liveState(), [closed(), closed()])
    expect(reconnects(run.commands)).toHaveLength(1)
  })

  it('always fetches a new snapshot after reconnecting', () => {
    const run = feed(liveState(), [closed(), open()])
    expect(run.state.status).toBe('syncing')
    expect(fetches(run.commands).at(-1)).toEqual({ type: 'fetchSnapshot', epoch: 3, delayMs: 0 })
  })

  it('resets the backoff only after a snapshot is applied', () => {
    const afterFailures = feed(createInitialState(), [closed(), open(), closed(), open()])
    expect(afterFailures.state.attempt).toBe(2)
    const stillBackedOff = feed(afterFailures.state, [closed()])
    expect(reconnects(stillBackedOff.commands)[0]).toEqual({ type: 'reconnect', delayMs: 2000 })
    const applied = feed(afterFailures.state, [snap(afterFailures.state.epoch, snapshotRaw(100))])
    expect(applied.state.attempt).toBe(0)
    const afterReset = feed(applied.state, [closed()])
    expect(reconnects(afterReset.commands)[0]).toEqual({ type: 'reconnect', delayMs: 500 })
  })

  it('does not reset the backoff when a delta is applied or a snapshot is invalid', () => {
    const failed = feed(createInitialState(), [closed(), open(), snap(2, 'bad')])
    expect(failed.state.attempt).toBe(2)
  })
})

describe('snapshot failure and timeout (D16a)', () => {
  it('retries a rejected fetch with backoff and a new epoch', () => {
    const run = feed(createInitialState(), [open(), { type: 'snapshotFailed', epoch: 1, now: 10 }])
    expect(fetches(run.commands).at(-1)).toEqual({ type: 'fetchSnapshot', epoch: 2, delayMs: 500 })
    const again = feed(run.state, [{ type: 'snapshotFailed', epoch: 2, now: 20 }])
    expect(fetches(again.commands).at(-1)).toEqual({ type: 'fetchSnapshot', epoch: 3, delayMs: 1000 })
    expect(logs(again.commands)).toHaveLength(1)
  })

  it('ignores a failure of a stale epoch', () => {
    const run = feed(createInitialState(), [open(), { type: 'snapshotFailed', epoch: 0, now: 10 }])
    expect(run.commands).toEqual([{ type: 'fetchSnapshot', epoch: 1, delayMs: 0 }])
  })

  it('times out a snapshot that does not resolve within 5 s of the request', () => {
    const start = feed(createInitialState(), [open(1000)])
    expect(SNAPSHOT_TIMEOUT_MS).toBe(5000)
    const justBefore = feed(start.state, [{ type: 'tick', now: 5999 }, msg(deltaRaw(101), 5999)])
    expect(fetches(justBefore.commands)).toEqual([])
    const atLimit = feed(start.state, [msg(deltaRaw(101), 5500), tick(6000)])
    expect(fetches(atLimit.commands)).toEqual([{ type: 'fetchSnapshot', epoch: 2, delayMs: 500 }])
    expect(atLimit.state.epoch).toBe(2)
    expect(atLimit.state.buffer).toHaveLength(1)
  })

  it('drops the late response of a timed-out request', () => {
    const run = feed(createInitialState(), [open(0), msg(deltaRaw(101), 4000), tick(5000), snap(1, snapshotRaw(100), 5100)])
    expect(run.state.book).toBeNull()
    expect(run.state.epoch).toBe(2)
  })

  it('counts the retry delay in the next timeout deadline', () => {
    const run = feed(createInitialState(), [open(0), msg(deltaRaw(101), 4000), tick(5000)])
    // retry at attempt 0 -> delay 500, so the next deadline is 5000 + 500 + 5000
    const early = feed(run.state, [msg(deltaRaw(102), 10000), tick(10499)])
    expect(fetches(early.commands)).toHaveLength(0)
    const late = feed(run.state, [msg(deltaRaw(102), 10000), tick(10500)])
    expect(fetches(late.commands)).toHaveLength(1)
  })

  it('clears the deadline once the snapshot is applied', () => {
    const run = feed(createInitialState(), [open(0), snap(1, snapshotRaw(100), 100), msg(deltaRaw(101), 4000), tick(7000)])
    expect(fetches(run.commands)).toHaveLength(1)
  })
})

describe('watchdog (D17)', () => {
  it('fires at exactly 5 s without a message and not before', () => {
    const state = feed(createInitialState(), [open(1000), snap(1, snapshotRaw(100), 1000)]).state
    expect(WATCHDOG_MS).toBe(5000)
    const before = feed(state, [tick(5999)])
    expect(before.commands).toEqual([])
    expect(before.state.status).toBe('live')
    const at = feed(state, [tick(6000)])
    expect(at.state.status).toBe('reconnecting')
    expect(reconnects(at.commands)).toEqual([{ type: 'reconnect', delayMs: 500 }])
    expect(logs(at.commands)).toHaveLength(1)
    expect(at.state.book).toBeNull()
  })

  it('is reset by any message, including an invalid one', () => {
    const state = feed(createInitialState(), [open(0), snap(1, snapshotRaw(100), 0)]).state
    const afterValid = feed(state, [msg(deltaRaw(101), 3000), tick(7999)])
    expect(reconnects(afterValid.commands)).toEqual([])
    const afterValidFires = feed(state, [msg(deltaRaw(101), 3000), tick(8000)])
    expect(reconnects(afterValidFires.commands)).toHaveLength(1)
    const afterInvalid = feed(state, [msg('garbage', 3000), tick(7999)])
    expect(reconnects(afterInvalid.commands)).toEqual([])
    const afterInvalidFires = feed(state, [msg('garbage', 3000), tick(8000)])
    expect(reconnects(afterInvalidFires.commands)).toHaveLength(1)
  })

  it('is also reset by an unknown-type message', () => {
    const state = feed(createInitialState(), [open(0), snap(1, snapshotRaw(100), 0)]).state
    const run = feed(state, [msg(JSON.stringify({ type: 'ping' }), 3000), tick(7999)])
    expect(reconnects(run.commands)).toEqual([])
  })

  it('applies while syncing and resyncing', () => {
    const syncing = feed(createInitialState(), [open(0), tick(5000)])
    expect(reconnects(syncing.commands)).toHaveLength(1)
    const resyncing = feed(liveState(), [msg(deltaRaw(105), 1000), tick(6000)])
    expect(resyncing.state.status).toBe('reconnecting')
  })

  it('does not apply while connecting or reconnecting', () => {
    expect(feed(createInitialState(), [tick(60_000)]).commands).toEqual([])
    const reconnecting = feed(createInitialState(), [closed(0), tick(60_000)])
    expect(reconnects(reconnecting.commands)).toHaveLength(1) // only the one from closed
  })
})

describe('status badge states (D19)', () => {
  it('walks connecting -> syncing -> live -> resyncing -> live -> reconnecting', () => {
    const seen: string[] = []
    let state = createInitialState()
    const events: SyncEvent[] = [
      open(),
      snap(1, snapshotRaw(100)),
      msg(deltaRaw(102)),
      snap(2, snapshotRaw(110)),
      closed(),
    ]
    seen.push(state.status)
    for (const event of events) {
      state = feed(state, [event]).state
      seen.push(state.status)
    }
    expect(seen).toEqual(['connecting', 'syncing', 'live', 'resyncing', 'live', 'reconnecting'])
  })

  it('exposes the bests of the applied book', () => {
    const { book } = liveState()
    expect(book === null ? null : bestBid(book)).toBe(10_000_000_000n)
    expect(book === null ? null : bestAsk(book)).toBe(10_100_000_000n)
  })
})

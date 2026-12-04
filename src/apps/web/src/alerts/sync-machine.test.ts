import { describe, expect, test } from 'vitest'
import { backoffDelay, idleSyncState, stepSync } from './sync-machine'
import type { SyncCommand, SyncInput, SyncState } from './sync-machine'

const ID7 = 'k3j9x0aa-7'

/** Feeds inputs one by one with a fixed or scripted random; keeps the state and the commands of the last step. */
function driver(random: number | number[] = 0.5) {
  let state = idleSyncState()
  const queue = Array.isArray(random) ? [...random] : null
  const rng = () => (queue !== null ? (queue.shift() ?? 0.5) : typeof random === 'number' ? random : 0.5)
  let last: SyncCommand[] = []
  const all: SyncCommand[] = []
  return {
    send(input: SyncInput): SyncCommand[] {
      const result = stepSync(state, input, rng)
      state = result.state
      last = result.commands
      all.push(...last)
      return last
    },
    get state(): SyncState {
      return state
    },
    get last() {
      return last
    },
    get all() {
      return all
    },
  }
}

const delayOf = (commands: SyncCommand[]) => commands.find((c) => c.type === 'schedule')?.delayMs

describe('backoffDelay (FR-039, D32)', () => {
  test.each([
    [0, 0, 400],
    [0, 1, 600],
    [1, 0, 800],
    [1, 1, 1200],
    [2, 0, 1600],
    [3, 1, 4800],
    [4, 0, 6400],
    [5, 0, 8000],
    [5, 1, 12000],
    [30, 0, 8000],
    [30, 1, 12000],
    [0, 0.5, 500],
  ])('attempt %i, random %f gives %i ms', (attempt, random, expected) => {
    expect(backoffDelay(attempt, random)).toBeCloseTo(expected, 6)
  })
})

describe('first connect (FR-038, D31)', () => {
  test('with the server snapshot: connecting, and the stream opens with the snapshot lastEventId', () => {
    const m = driver()
    expect(m.send({ type: 'start', lastEventId: ID7 })).toEqual([{ type: 'openStream', lastEventId: ID7 }])
    expect(m.state.phase).toBe('connecting')
  })

  test('the stream opening makes it live and arms the 30 s watchdog', () => {
    const m = driver()
    m.send({ type: 'start', lastEventId: ID7 })
    expect(m.send({ type: 'stream-opened', now: 1000 })).toEqual([{ type: 'armWatchdog', ms: 30_000 }])
    expect(m.state.phase).toBe('live')
  })

  test('every chunk of bytes re-arms the watchdog', () => {
    const m = driver()
    m.send({ type: 'start', lastEventId: ID7 })
    m.send({ type: 'stream-opened', now: 1000 })
    expect(m.send({ type: 'bytes' })).toEqual([{ type: 'armWatchdog', ms: 30_000 }])
  })

  test('the next reconnect uses the last applied event id', () => {
    const m = driver()
    m.send({ type: 'start', lastEventId: ID7 })
    m.send({ type: 'stream-opened', now: 0 })
    m.send({ type: 'applied', lastEventId: 'k3j9x0aa-9' })
    m.send({ type: 'stream-ended', now: 100 })
    expect(m.send({ type: 'retry-due' })).toEqual([{ type: 'openStream', lastEventId: 'k3j9x0aa-9' }])
  })
})

describe('server list could not be loaded (FR-037, FR-039)', () => {
  test('reconnecting at once and the snapshot is fetched before any stream', () => {
    const m = driver()
    expect(m.send({ type: 'start', lastEventId: null })).toEqual([{ type: 'fetchSnapshot' }])
    expect(m.state.phase).toBe('reconnecting')
    expect(m.all.some((c) => c.type === 'openStream')).toBe(false)
  })

  test('once the snapshot is in, the stream opens with its lastEventId; live only when the stream is open', () => {
    const m = driver()
    m.send({ type: 'start', lastEventId: null })
    expect(m.send({ type: 'snapshot-ok', lastEventId: ID7 })).toEqual([{ type: 'openStream', lastEventId: ID7 }])
    expect(m.state.phase).toBe('reconnecting')
    m.send({ type: 'stream-opened', now: 0 })
    expect(m.state.phase).toBe('live')
  })

  test('a failed snapshot is retried with the same backoff, growing', () => {
    const m = driver(0)
    m.send({ type: 'start', lastEventId: null })
    const delays: (number | undefined)[] = []
    for (let i = 0; i < 4; i += 1) {
      delays.push(delayOf(m.send({ type: 'snapshot-failed', now: 0 })))
      expect(m.send({ type: 'retry-due' })).toEqual([{ type: 'fetchSnapshot' }])
    }
    expect(delays).toEqual([400, 800, 1600, 3200])
  })
})

describe('reconnect backoff with the API down (FR-039, T23)', () => {
  function failures(random: number, count: number) {
    const m = driver(random)
    m.send({ type: 'start', lastEventId: ID7 })
    const delays: (number | undefined)[] = []
    for (let i = 0; i < count; i += 1) {
      delays.push(delayOf(m.send({ type: 'stream-ended', now: 0 })))
      expect(m.send({ type: 'retry-due' })).toEqual([{ type: 'openStream', lastEventId: ID7 }])
    }
    return { m, delays }
  }

  test('random 0: 0.4, 0.8, 1.6, 3.2, 6.4 s, then the cap 10 s × 0.8', () => {
    expect(failures(0, 8).delays).toEqual([400, 800, 1600, 3200, 6400, 8000, 8000, 8000])
  })

  test('random 1: 0.6, 1.2, 2.4, 4.8, 9.6 s, then the cap 10 s × 1.2', () => {
    expect(failures(1, 8).delays).toEqual([600, 1200, 2400, 4800, 9600, 12000, 12000, 12000])
  })

  test('the random comes from the injected source, one value per delay', () => {
    const m = driver([0, 1, 0.5])
    m.send({ type: 'start', lastEventId: ID7 })
    const delays: (number | undefined)[] = []
    for (let i = 0; i < 3; i += 1) {
      delays.push(delayOf(m.send({ type: 'stream-ended', now: 0 })))
      m.send({ type: 'retry-due' })
    }
    expect(delays).toEqual([400, 1200, 2000])
  })

  test('a stream that ended makes the page reconnecting, closes the stream and clears the watchdog', () => {
    const m = driver()
    m.send({ type: 'start', lastEventId: ID7 })
    m.send({ type: 'stream-opened', now: 0 })
    const commands = m.send({ type: 'stream-ended', now: 100 })
    expect(commands).toEqual([
      { type: 'closeStream' },
      { type: 'clearWatchdog' },
      { type: 'schedule', delayMs: 500 },
    ])
    expect(m.state.phase).toBe('reconnecting')
  })

  test('a second end before the retry fires does not schedule a second retry', () => {
    const m = driver()
    m.send({ type: 'start', lastEventId: ID7 })
    m.send({ type: 'stream-ended', now: 0 })
    expect(m.send({ type: 'stream-ended', now: 0 }).some((c) => c.type === 'schedule')).toBe(false)
  })
})

describe('backoff reset only after a stream stayed open 5 s (D32)', () => {
  /** Three failures (delays 400, 800, 1600), then one connection open for `openMs`, then it ends. */
  function afterOpenFor(openMs: number) {
    const m = driver(0)
    m.send({ type: 'start', lastEventId: ID7 })
    for (let i = 0; i < 3; i += 1) {
      m.send({ type: 'stream-ended', now: 0 })
      m.send({ type: 'retry-due' })
    }
    m.send({ type: 'stream-opened', now: 10_000 })
    return delayOf(m.send({ type: 'stream-ended', now: 10_000 + openMs }))
  }

  test('open for 5 s: the next delay starts again from the first one', () => {
    expect(afterOpenFor(5000)).toBe(400)
  })

  test('open for 4.9 s: the backoff keeps growing', () => {
    expect(afterOpenFor(4900)).toBe(3200)
  })

  test('after a reset the growth starts over: 0.4 then 0.8', () => {
    const m = driver(0)
    m.send({ type: 'start', lastEventId: ID7 })
    m.send({ type: 'stream-opened', now: 0 })
    expect(delayOf(m.send({ type: 'stream-ended', now: 6000 }))).toBe(400)
    m.send({ type: 'retry-due' })
    expect(delayOf(m.send({ type: 'stream-ended', now: 6000 }))).toBe(800)
  })
})

describe('resync and gaps (FR-038, D31, D34)', () => {
  function live() {
    const m = driver()
    m.send({ type: 'start', lastEventId: ID7 })
    m.send({ type: 'stream-opened', now: 0 })
    return m
  }

  test('a resync on an open stream: reconnecting, one snapshot fetch, the stream stays open', () => {
    const m = live()
    expect(m.send({ type: 'resync' })).toEqual([{ type: 'fetchSnapshot' }])
    expect(m.state.phase).toBe('reconnecting')
    expect(m.state.streamOpen).toBe(true)
  })

  test('a second resync while the fetch is pending does not fetch again', () => {
    const m = live()
    m.send({ type: 'resync' })
    expect(m.send({ type: 'resync' })).toEqual([])
  })

  test('the snapshot applied: live again, no new stream, the next reconnect continues from its id', () => {
    const m = live()
    m.send({ type: 'resync' })
    expect(m.send({ type: 'snapshot-ok', lastEventId: 'zzzzzzzz-2' })).toEqual([])
    expect(m.state.phase).toBe('live')
    m.send({ type: 'stream-ended', now: 100 })
    expect(m.send({ type: 'retry-due' })).toEqual([{ type: 'openStream', lastEventId: 'zzzzzzzz-2' }])
  })

  test('a failed resync snapshot is retried with the backoff while the stream stays open and the page stays reconnecting', () => {
    const m = driver(0)
    m.send({ type: 'start', lastEventId: ID7 })
    m.send({ type: 'stream-opened', now: 0 })
    m.send({ type: 'resync' })
    expect(delayOf(m.send({ type: 'snapshot-failed', now: 1000 }))).toBe(400)
    expect(m.state.phase).toBe('reconnecting')
    expect(m.send({ type: 'retry-due' })).toEqual([{ type: 'fetchSnapshot' }])
    m.send({ type: 'snapshot-ok', lastEventId: 'zzzzzzzz-2' })
    expect(m.state.phase).toBe('live')
  })

  test('the stream drops while a resync is pending: the snapshot comes before the new stream', () => {
    const m = live()
    m.send({ type: 'resync' })
    m.send({ type: 'snapshot-failed', now: 100 })
    m.send({ type: 'stream-ended', now: 200 })
    expect(m.send({ type: 'retry-due' })).toEqual([{ type: 'fetchSnapshot' }])
    expect(m.send({ type: 'snapshot-ok', lastEventId: 'zzzzzzzz-2' })).toEqual([
      { type: 'openStream', lastEventId: 'zzzzzzzz-2' },
    ])
  })

  test('the stream drops while the snapshot is in flight: no second fetch; the stream opens once the snapshot is in', () => {
    const m = live()
    m.send({ type: 'resync' })
    m.send({ type: 'stream-ended', now: 200 })
    expect(m.send({ type: 'retry-due' })).toEqual([])
    expect(m.send({ type: 'snapshot-ok', lastEventId: 'zzzzzzzz-2' })).toEqual([
      { type: 'openStream', lastEventId: 'zzzzzzzz-2' },
    ])
    expect(m.state.phase).toBe('reconnecting')
  })

  test('a resync arriving as soon as the stream opens with a pending list keeps the page reconnecting, not live', () => {
    const m = driver()
    m.send({ type: 'start', lastEventId: ID7 })
    m.send({ type: 'stream-opened', now: 0 })
    m.send({ type: 'resync' })
    expect(m.state.phase).toBe('reconnecting')
    m.send({ type: 'snapshot-ok', lastEventId: 'zzzzzzzz-2' })
    expect(m.state.phase).toBe('live')
  })
})

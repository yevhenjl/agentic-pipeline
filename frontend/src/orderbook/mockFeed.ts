import { formatExact, SCALE, UNIT } from './decimal'
import type { FeedHandlers, FeedTransport, Scheduler, TimerHandle } from './transport'

const START_MID = 97_000n * UNIT
const TICK = UNIT / 10n
const LEVELS_PER_SIDE = 150
const MIN_LEVELS_BEFORE_REFILL = 10
const START_SEQ = 1000
const MID_MOVE_INTERVAL_MS = 2000
const SIZE_UNIT = 10_000n // 0.0001
const MAX_SIZE_STEPS = 50_000 // 5.0000

export interface MockFeedOptions {
  scheduler: Scheduler
  /** Seed of the deterministic random generator. */
  seed?: number
  /** Replaces the seeded generator, in [0, 1); lets tests force a code path. */
  random?: () => number
  /** Time between deltas (default 50 ms = 20 msg/s). */
  deltaIntervalMs?: number
  /** Artificial latency of `fetchSnapshot` (default 300 ms). */
  snapshotDelayMs?: number
}

export interface MockFeed extends FeedTransport {
  /** Stops delivering deltas but keeps the socket open and keeps advancing seq (D18). */
  pause(): void
  resume(): void
  /** Closes the socket once; new connections are accepted (D18). */
  kill(): void
  readonly paused: boolean
}

type Side = Map<bigint, bigint>
type Random = () => number

/** mulberry32: small seeded generator, deterministic across runs. */
function createRandom(seed: number): Random {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function wire(price: bigint): string {
  return formatExact(price, SCALE, 0, false)
}

function minOf(side: Side): bigint | null {
  let best: bigint | null = null
  for (const price of side.keys()) {
    if (best === null || price < best) {
      best = price
    }
  }
  return best
}

function maxOf(side: Side): bigint | null {
  let best: bigint | null = null
  for (const price of side.keys()) {
    if (best === null || price > best) {
      best = price
    }
  }
  return best
}

export function createMockFeed(options: MockFeedOptions): MockFeed {
  const { scheduler } = options
  const deltaIntervalMs = options.deltaIntervalMs ?? 50
  const snapshotDelayMs = options.snapshotDelayMs ?? 300
  const random = options.random ?? createRandom(options.seed ?? 1)

  const bids: Side = new Map()
  const asks: Side = new Map()
  let anchor = START_MID
  let seq = START_SEQ
  let paused = false
  const handlers = new Set<FeedHandlers>()

  // The connection is identified by a number so that stale timers do nothing.
  let connectionId = 0
  let connection: 'none' | 'opening' | 'open' = 'none'
  let timers: TimerHandle[] = []

  function randomSize(): bigint {
    return BigInt(1 + Math.floor(random() * MAX_SIZE_STEPS)) * SIZE_UNIT
  }

  function randomInt(maxExclusive: number): number {
    return Math.floor(random() * maxExclusive)
  }

  for (let k = 1n; k <= BigInt(LEVELS_PER_SIDE); k += 1n) {
    bids.set(START_MID - k * TICK, randomSize())
    asks.set(START_MID + k * TICK, randomSize())
  }

  /** A candidate price is valid only if it cannot cross the book (D21). */
  function canAdd(isBid: boolean, price: bigint): boolean {
    if (price <= 0n) {
      return false
    }
    if (isBid) {
      const bestAsk = minOf(asks)
      return bestAsk === null || price < bestAsk
    }
    const bestBid = maxOf(bids)
    return bestBid === null || price > bestBid
  }

  function nextDelta(): string {
    const changed = { bid: new Set<bigint>(), ask: new Set<bigint>() }
    const touch = (isBid: boolean, price: bigint): void => {
      changed[isBid ? 'bid' : 'ask'].add(price)
    }

    const changes = 1 + randomInt(3)
    for (let i = 0; i < changes; i += 1) {
      const isBid = random() < 0.5
      const side = isBid ? bids : asks
      const roll = random()
      const prices = [...side.keys()]
      if (roll < 0.5 && prices.length > 0) {
        const price = prices[randomInt(prices.length)]
        if (price !== undefined) {
          side.set(price, randomSize())
          touch(isBid, price)
        }
      } else if (roll < 0.75 && prices.length > 0) {
        const price = prices[randomInt(prices.length)]
        if (price !== undefined) {
          side.delete(price)
          touch(isBid, price)
        }
      } else {
        const distance = BigInt(1 + randomInt(LEVELS_PER_SIDE))
        const price = isBid ? anchor - distance * TICK : anchor + distance * TICK
        if (canAdd(isBid, price)) {
          side.set(price, randomSize())
          touch(isBid, price)
        }
      }
    }

    refill(true, touch)
    refill(false, touch)

    // A change that fell through (for example a rejected add) still has to carry at least one level.
    if (changed.bid.size + changed.ask.size === 0) {
      const prices = [...bids.keys()]
      const price = prices[randomInt(prices.length)]
      if (price !== undefined) {
        bids.set(price, randomSize())
        touch(true, price)
      }
    }

    seq += 1
    const encode = (isBid: boolean): string[][] =>
      [...changed[isBid ? 'bid' : 'ask']].map((price) => {
        const size = (isBid ? bids : asks).get(price)
        return [wire(price), size === undefined ? '0' : formatExact(size, SCALE, 0, false)]
      })
    return JSON.stringify({ type: 'delta', seq, bids: encode(true), asks: encode(false) })
  }

  /** Tops a side that fell below 10 levels back up to 150 (D21). */
  function refill(isBid: boolean, touch: (isBid: boolean, price: bigint) => void): void {
    const side = isBid ? bids : asks
    if (side.size >= MIN_LEVELS_BEFORE_REFILL) {
      return
    }
    const bestOther = isBid ? minOf(asks) : maxOf(bids)
    let price = isBid ? anchor - TICK : anchor + TICK
    if (bestOther !== null) {
      price = isBid ? (price < bestOther ? price : bestOther - TICK) : price > bestOther ? price : bestOther + TICK
    }
    while (side.size < LEVELS_PER_SIDE && price > 0n) {
      if (!side.has(price)) {
        side.set(price, randomSize())
        touch(isBid, price)
      }
      price += isBid ? -TICK : TICK
    }
  }

  function snapshotMessage(): string {
    const encode = (side: Side): string[][] =>
      [...side.entries()].map(([price, size]) => [wire(price), formatExact(size, SCALE, 0, false)])
    return JSON.stringify({ type: 'snapshot', seq, bids: encode(bids), asks: encode(asks) })
  }

  function clearTimers(): void {
    for (const timer of timers) {
      scheduler.clearTimeout(timer)
    }
    timers = []
  }

  function endConnection(): void {
    connectionId += 1
    connection = 'none'
    clearTimers()
  }

  function schedule(id: number, ms: number, action: () => void): void {
    const handle = scheduler.setTimeout(() => {
      if (id === connectionId) {
        action()
      }
    }, ms)
    timers.push(handle)
  }

  function startStreaming(id: number): void {
    const emit = (): void => {
      const raw = nextDelta() // seq advances even while paused: those messages are lost
      if (!paused) {
        for (const handler of [...handlers]) {
          handler.onMessage(raw)
        }
      }
      schedule(id, deltaIntervalMs, emit)
    }
    const moveMid = (): void => {
      anchor += random() < 0.5 ? TICK : -TICK
      schedule(id, MID_MOVE_INTERVAL_MS, moveMid)
    }
    schedule(id, deltaIntervalMs, emit)
    schedule(id, MID_MOVE_INTERVAL_MS, moveMid)
  }

  return {
    get paused() {
      return paused
    },
    connect() {
      if (connection !== 'none') {
        return
      }
      connectionId += 1
      connection = 'opening'
      const id = connectionId
      schedule(id, 0, () => {
        connection = 'open'
        for (const handler of [...handlers]) {
          handler.onOpen()
        }
        startStreaming(id)
      })
    },
    close() {
      endConnection()
    },
    kill() {
      if (connection !== 'open') {
        return
      }
      endConnection()
      for (const handler of [...handlers]) {
        handler.onClose()
      }
    },
    pause() {
      paused = true
    },
    resume() {
      paused = false
    },
    subscribe(next) {
      handlers.add(next)
      return () => {
        handlers.delete(next)
      }
    },
    fetchSnapshot() {
      if (paused) {
        // D18: the whole server hangs during a pause, so the request never resolves.
        return new Promise<string>(() => undefined)
      }
      const raw = snapshotMessage()
      return new Promise<string>((resolve) => {
        // Tracked like the other timers so that close() and kill() clear it.
        const handle = scheduler.setTimeout(() => {
          timers = timers.filter((timer) => timer !== handle)
          resolve(raw)
        }, snapshotDelayMs)
        timers.push(handle)
      })
    },
  }
}

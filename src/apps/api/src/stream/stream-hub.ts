import { SYMBOLS } from '@alerts/contracts'
import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common'
import { exceedsUnsentLimit } from '../common/backpressure'
import { APP_DEPS, type AppDeps } from '../common/deps'
import { PriceBook } from '../prices/price-book'
import type { AlertEvent, JournalStart } from './journal'
import { alertFrame, HEARTBEAT_FRAME, priceFrame, RESYNC_FRAME } from './sse-frame'

export const MAX_STREAMS_PER_USER = 5
export const PRICE_INTERVAL_MS = 500
export const HEARTBEAT_INTERVAL_MS = 10_000

/** The part of `http.ServerResponse` the hub uses; tests may pass any object with this shape. */
export interface StreamResponse {
  writeHead(status: number, headers: Record<string, string>): unknown
  flushHeaders(): void
  write(chunk: string): boolean
  end(): unknown
  destroy(): unknown
  on(event: 'close', listener: () => void): unknown
  readonly writableLength: number
}

interface Connection {
  readonly userId: string
  readonly res: StreamResponse
  /** The price string last sent for each symbol on this connection. */
  readonly lastSentPrice: Map<string, string>
}

/**
 * Live delivery channels (data-model.md#Stream connection, R7, D26, D27). Frames are written by hand;
 * one price timer and one heartbeat timer serve all connections and run only while a connection is open.
 */
@Injectable()
export class StreamHub implements OnModuleDestroy {
  private readonly byUser = new Map<string, Set<Connection>>()
  private stopTimers: (() => void) | null = null

  constructor(
    @Inject(PriceBook) private readonly prices: PriceBook,
    @Inject(APP_DEPS) private readonly deps: AppDeps,
  ) {}

  connectionCount(userId: string): number {
    return this.byUser.get(userId)?.size ?? 0
  }

  /**
   * Sends the headers and the start of the stream (replay or `resync`), then registers the connection.
   * Registration happens in the same synchronous block as the journal read, so no live event is missed or doubled.
   */
  open(userId: string, res: StreamResponse, start: JournalStart): void {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    })
    res.flushHeaders()

    const connection: Connection = { userId, res, lastSentPrice: new Map() }
    let users = this.byUser.get(userId)
    if (users === undefined) {
      users = new Set()
      this.byUser.set(userId, users)
    }
    users.add(connection)
    res.on('close', () => {
      this.remove(connection)
    })
    this.ensureTimers()

    if ('resync' in start) {
      this.send(connection, RESYNC_FRAME)
      return
    }
    for (const event of start.replay) {
      if (!this.send(connection, alertFrame(event))) return
    }
  }

  /** Delivers an alert event to the owner's open streams only (D23). */
  publish(userId: string, event: AlertEvent): void {
    const frame = alertFrame(event)
    for (const connection of [...(this.byUser.get(userId) ?? [])]) this.send(connection, frame)
  }

  /** Runs before the HTTP server closes (Nest destroy hook): ends every stream and stops the timers (FR-034). */
  onModuleDestroy(): void {
    this.stopTimers?.()
    this.stopTimers = null
    const all = [...this.byUser.values()].flatMap((set) => [...set])
    this.byUser.clear()
    for (const connection of all) connection.res.end()
  }

  /** Writes a frame; a connection whose unsent data then exceeds 1 MiB is closed. Returns `false` when it was closed. */
  private send(connection: Connection, frame: string): boolean {
    connection.res.write(frame)
    if (!exceedsUnsentLimit(connection.res)) return true
    this.remove(connection)
    connection.res.destroy()
    return false
  }

  private remove(connection: Connection): void {
    const users = this.byUser.get(connection.userId)
    if (users === undefined) return
    users.delete(connection)
    if (users.size === 0) this.byUser.delete(connection.userId)
    if (this.byUser.size === 0) {
      this.stopTimers?.()
      this.stopTimers = null
    }
  }

  private ensureTimers(): void {
    if (this.stopTimers !== null) return
    const stopPrices = this.deps.scheduler.every(PRICE_INTERVAL_MS, () => {
      this.sendPrices()
    })
    const stopHeartbeat = this.deps.scheduler.every(HEARTBEAT_INTERVAL_MS, () => {
      this.sendHeartbeats()
    })
    this.stopTimers = () => {
      stopPrices()
      stopHeartbeat()
    }
  }

  private connections(): Connection[] {
    return [...this.byUser.values()].flatMap((set) => [...set])
  }

  /** For each connection and symbol: the latest price when it differs from the last one sent there (FR-033). */
  private sendPrices(): void {
    for (const connection of this.connections()) {
      for (const symbol of SYMBOLS) {
        const last = this.prices.last(symbol)
        if (last === null || connection.lastSentPrice.get(symbol) === last.lastPrice) continue
        // Start prices have no tick time yet: they are stamped with the current time.
        const ts = last.lastTs ?? new Date(this.deps.clock.now()).toISOString()
        connection.lastSentPrice.set(symbol, last.lastPrice)
        if (!this.send(connection, priceFrame({ symbol, price: last.lastPrice, ts }))) break
      }
    }
  }

  private sendHeartbeats(): void {
    for (const connection of this.connections()) this.send(connection, HEARTBEAT_FRAME)
  }
}

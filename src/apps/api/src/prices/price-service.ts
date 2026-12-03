// The single entry for price ticks, generated or injected (FR-028): validate, drop and log or apply to the
// `PriceBook`, then tell subscribers. Triggering alerts from the subscribers is wired by the alerts tickets.

import { SymbolSchema, type PriceTick } from '@alerts/contracts'
import type { PriceBook } from './price-book'
import { validateTick, type TickIssue } from './validate-tick'

export interface DropLogger {
  warn(message: string): void
}

export type IngestResult =
  | { readonly status: 'applied'; readonly tick: PriceTick }
  | { readonly status: 'invalid'; readonly issues: readonly TickIssue[] }
  | { readonly status: 'stale' }

export class PriceService {
  private readonly listeners = new Set<(tick: PriceTick) => void>()

  constructor(
    private readonly book: PriceBook,
    private readonly logger: DropLogger,
  ) {}

  /** Never throws on bad input: an invalid or stale tick is dropped and logged with its reason. */
  ingest(raw: unknown): IngestResult {
    const symbol = SymbolSchema.safeParse(typeof raw === 'object' && raw !== null && 'symbol' in raw ? raw.symbol : undefined)
    const previousTs = symbol.success ? (this.book.last(symbol.data)?.lastTs ?? null) : null
    const result = validateTick(raw, previousTs)
    if (!result.ok) {
      if (result.reason === 'invalid') {
        const issues = result.issues.map((issue) => `${issue.path === '' ? 'body' : issue.path}: ${issue.message}`).join('; ')
        this.logger.warn(`Dropped price tick (invalid): ${issues}`)
        return { status: 'invalid', issues: result.issues }
      }
      this.logger.warn(`Dropped price tick (stale): ${result.detail}`)
      return { status: 'stale' }
    }
    this.book.apply(result.tick)
    for (const listener of this.listeners) listener(result.tick)
    return { status: 'applied', tick: result.tick }
  }

  /** Listeners run synchronously for every applied tick, in subscription order. Returns the unsubscribe function. */
  subscribe(listener: (tick: PriceTick) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
}

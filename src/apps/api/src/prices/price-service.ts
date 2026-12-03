// Stub (filled in by the next commit).

import type { PriceTick } from '@alerts/contracts'
import type { PriceBook } from './price-book'

export interface DropLogger {
  warn(message: string): void
}

export type IngestResult =
  | { readonly status: 'applied'; readonly tick: PriceTick }
  | { readonly status: 'invalid'; readonly issues: readonly { path: string; message: string }[] }
  | { readonly status: 'stale' }

export class PriceService {
  constructor(
    private readonly book: PriceBook,
    private readonly logger: DropLogger,
  ) {}

  ingest(_raw: unknown): IngestResult {
    void this.book
    void this.logger
    return { status: 'stale' }
  }

  subscribe(_listener: (tick: PriceTick) => void): () => void {
    return () => undefined
  }
}

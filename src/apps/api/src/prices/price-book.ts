// Last price per symbol (data-model.md#Price tick). Initialised with the start prices in both modes.

import { parseScaled, SYMBOLS, type AlertSymbol, type PriceTick } from '@alerts/contracts'

export interface PriceSnapshot {
  /** The price string exactly as received (it becomes `triggeredPrice`). */
  readonly lastPrice: string
  readonly lastPriceScaled: bigint
  /** Time of the last tick; `null` until the first tick arrives. */
  readonly lastTs: string | null
}

export const START_PRICES: Readonly<Record<AlertSymbol, string>> = {
  BTCUSDT: '97000',
  ETHUSDT: '3500',
  SOLUSDT: '180',
}

export class PriceBook {
  private readonly snapshots = new Map<AlertSymbol, PriceSnapshot>()

  /** A symbol missing from `starts` has no price until its first tick (domain rule behind `503 price_unavailable`). */
  constructor(starts: Partial<Record<AlertSymbol, string>> = START_PRICES) {
    for (const symbol of SYMBOLS) {
      const price = starts[symbol]
      if (price !== undefined) {
        this.snapshots.set(symbol, { lastPrice: price, lastPriceScaled: parseScaled(price), lastTs: null })
      }
    }
  }

  last(symbol: AlertSymbol): PriceSnapshot | null {
    return this.snapshots.get(symbol) ?? null
  }

  /** Applies an already validated tick. */
  apply(tick: PriceTick): void {
    this.snapshots.set(tick.symbol, { lastPrice: tick.price, lastPriceScaled: parseScaled(tick.price), lastTs: tick.ts })
  }
}

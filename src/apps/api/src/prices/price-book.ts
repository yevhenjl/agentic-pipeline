import { SYMBOLS, parseScaled, type AlertSymbol, type PriceTick } from '@alerts/contracts'

export interface LastPrice {
  readonly lastPrice: string
  readonly lastPriceScaled: bigint
  readonly lastTs: string | null
}

export const START_PRICES: Readonly<Record<AlertSymbol, string>> = {
  BTCUSDT: '97000',
  ETHUSDT: '3500',
  SOLUSDT: '180',
}

/** Latest price per symbol (data-model.md#Price tick). */
export class PriceBook {
  private readonly prices = new Map<AlertSymbol, LastPrice>()

  constructor(start: Readonly<Partial<Record<AlertSymbol, string>>> = START_PRICES) {
    for (const symbol of SYMBOLS) {
      const price = start[symbol]
      if (price !== undefined) {
        this.prices.set(symbol, { lastPrice: price, lastPriceScaled: parseScaled(price), lastTs: null })
      }
    }
  }

  last(symbol: AlertSymbol): LastPrice | undefined {
    return this.prices.get(symbol)
  }

  /** Records an already validated tick: the price string is kept unchanged. */
  apply(tick: PriceTick): void {
    this.prices.set(tick.symbol, { lastPrice: tick.price, lastPriceScaled: parseScaled(tick.price), lastTs: tick.ts })
  }
}

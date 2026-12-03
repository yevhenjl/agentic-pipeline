import type { AlertSymbol, PriceTick } from '@alerts/contracts'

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
  constructor(_start: Readonly<Partial<Record<AlertSymbol, string>>> = START_PRICES) {}

  last(_symbol: AlertSymbol): LastPrice | undefined {
    return undefined
  }

  apply(_tick: PriceTick): void {}
}

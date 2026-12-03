// Stub (filled in by the next commit).

import type { AlertSymbol, PriceTick } from '@alerts/contracts'

export interface PriceSnapshot {
  readonly lastPrice: string
  readonly lastPriceScaled: bigint
  readonly lastTs: string | null
}

export const START_PRICES: Readonly<Record<AlertSymbol, string>> = {
  BTCUSDT: '0',
  ETHUSDT: '0',
  SOLUSDT: '0',
}

export class PriceBook {
  constructor(_starts: Partial<Record<AlertSymbol, string>> = START_PRICES) {}

  last(_symbol: AlertSymbol): PriceSnapshot | null {
    return null
  }

  apply(_tick: PriceTick): void {}
}

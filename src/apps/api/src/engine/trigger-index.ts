// Trigger index stub (filled in by the next commit).

import type { Alert } from '@alerts/contracts'

/** What the index needs of an alert; a full `Alert` fits. */
export type IndexedAlert = Pick<Alert, 'id' | 'symbol' | 'condition' | 'level' | 'createdAt'>

export interface TriggerIndexOptions {
  readonly onCompare?: () => void
}

export class TriggerIndex<A extends IndexedAlert = IndexedAlert> {
  constructor(_options: TriggerIndexOptions = {}) {}

  add(_alert: A): void {}

  cancel(_id: string): void {}

  processTick(_symbol: IndexedAlert['symbol'], _priceScaled: bigint): A[] {
    return []
  }
}

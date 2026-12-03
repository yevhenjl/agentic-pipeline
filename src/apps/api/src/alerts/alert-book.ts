import type { Alert, CreateAlertRequest } from '@alerts/contracts'
import type { Clock } from '../common/clock'
import type { LastPrice } from '../prices/price-book'

export const MAX_ACTIVE_ALERTS = 20

export type CreateResult =
  | { readonly kind: 'created'; readonly alert: Alert }
  | { readonly kind: 'rejected'; readonly code: 'alert_limit_reached' | 'price_unavailable' | 'level_already_crossed' }

export type CancelResult =
  | { readonly kind: 'cancelled'; readonly alert: Alert }
  | { readonly kind: 'already_cancelled'; readonly alert: Alert }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'not_active' }

/** One user's alerts: creation rules, cancellation, trigger, retention (FR-009, FR-014, FR-015, FR-020, FR-023). */
export class AlertBook {
  constructor(
    private readonly clock: Clock,
    private readonly newId: () => string,
  ) {}

  create(_body: CreateAlertRequest, _last: LastPrice | undefined): CreateResult {
    void this.clock
    void this.newId
    return { kind: 'rejected', code: 'price_unavailable' }
  }

  cancel(_id: string): CancelResult {
    return { kind: 'not_found' }
  }

  /** Marks an active alert as triggered by a tick; returns `null` when the alert is not active. */
  trigger(_id: string, _price: string, _ts: string): Alert | null {
    return null
  }

  /** All stored alerts in list order (FR-022). */
  snapshot(): Alert[] {
    return []
  }
}

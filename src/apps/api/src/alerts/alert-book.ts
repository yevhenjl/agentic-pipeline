import { compareScaled, formatScaled, parseScaled, retain, type Alert, type CreateAlertRequest } from '@alerts/contracts'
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
  /** Alerts are replaced, never mutated, so a response stored elsewhere keeps the state it was made from. */
  private readonly alerts = new Map<string, Alert>()

  constructor(
    private readonly clock: Clock,
    private readonly newId: () => string,
  ) {}

  /** Checks in FR-019 order: alert limit, price availability, level side. */
  create(body: CreateAlertRequest, last: LastPrice | undefined): CreateResult {
    if (this.activeCount() >= MAX_ACTIVE_ALERTS) return { kind: 'rejected', code: 'alert_limit_reached' }
    if (last === undefined) return { kind: 'rejected', code: 'price_unavailable' }
    const side = compareScaled(parseScaled(body.level), last.lastPriceScaled)
    const farSide = body.condition === 'crossing_up' ? side === 1 : side === -1
    if (!farSide) return { kind: 'rejected', code: 'level_already_crossed' }

    const alert: Alert = {
      id: this.newId(),
      symbol: body.symbol,
      condition: body.condition,
      level: formatScaled(parseScaled(body.level)),
      note: body.note,
      status: 'active',
      createdAt: new Date(this.clock.now()).toISOString(),
      triggeredAt: null,
      triggeredPrice: null,
      cancelledAt: null,
    }
    this.alerts.set(alert.id, alert)
    return { kind: 'created', alert }
  }

  cancel(id: string): CancelResult {
    const alert = this.alerts.get(id)
    if (alert === undefined) return { kind: 'not_found' }
    if (alert.status === 'cancelled') return { kind: 'already_cancelled', alert }
    if (alert.status === 'triggered') return { kind: 'not_active' }
    const cancelled: Alert = { ...alert, status: 'cancelled', cancelledAt: new Date(this.clock.now()).toISOString() }
    this.replace(cancelled)
    return { kind: 'cancelled', alert: cancelled }
  }

  /** Marks an active alert as triggered by a tick; returns `null` when the alert is not active. */
  trigger(id: string, price: string, ts: string): Alert | null {
    const alert = this.alerts.get(id)
    if (alert?.status !== 'active') return null
    const triggered: Alert = { ...alert, status: 'triggered', triggeredPrice: price, triggeredAt: ts }
    this.replace(triggered)
    return triggered
  }

  /** All stored alerts in list order (FR-022). */
  snapshot(): Alert[] {
    return retain([...this.alerts.values()])
  }

  private activeCount(): number {
    let count = 0
    for (const alert of this.alerts.values()) if (alert.status === 'active') count += 1
    return count
  }

  /** Stores the changed alert, then applies the shared retention rule; evicted alerts leave without an event (FR-023). */
  private replace(alert: Alert): void {
    this.alerts.set(alert.id, alert)
    const kept = new Set(retain([...this.alerts.values()]).map((a) => a.id))
    for (const id of this.alerts.keys()) if (!kept.has(id)) this.alerts.delete(id)
  }
}

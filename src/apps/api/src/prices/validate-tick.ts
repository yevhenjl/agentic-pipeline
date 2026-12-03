// Tick validation (FR-028, D21): the `PriceTick` schema, then strictly increasing time per symbol.

import { PriceTick } from '@alerts/contracts'

export interface TickIssue {
  readonly path: string
  readonly message: string
}

export type TickValidation =
  | { readonly ok: true; readonly tick: PriceTick }
  | { readonly ok: false; readonly reason: 'invalid'; readonly issues: readonly TickIssue[] }
  | { readonly ok: false; readonly reason: 'stale'; readonly detail: string }

/**
 * `previousTs` is the time of the last accepted tick of the tick's symbol, or `null` for the first one
 * (any valid time is accepted then). Times are fixed-width UTC strings, so string order is time order.
 */
export function validateTick(raw: unknown, previousTs: string | null): TickValidation {
  const parsed = PriceTick.safeParse(raw)
  if (!parsed.success) {
    return {
      ok: false,
      reason: 'invalid',
      issues: parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    }
  }
  const tick = parsed.data
  if (previousTs !== null && tick.ts <= previousTs) {
    return { ok: false, reason: 'stale', detail: `${tick.symbol} time ${tick.ts} is not later than ${previousTs}` }
  }
  return { ok: true, tick }
}

// Stub (filled in by the next commit).

import type { PriceTick } from '@alerts/contracts'

export type TickValidation =
  | { readonly ok: true; readonly tick: PriceTick }
  | { readonly ok: false; readonly reason: 'invalid'; readonly issues: readonly { path: string; message: string }[] }
  | { readonly ok: false; readonly reason: 'stale'; readonly detail: string }

export function validateTick(raw: unknown, _previousTs: string | null): TickValidation {
  return { ok: false, reason: 'stale', detail: String(raw) }
}

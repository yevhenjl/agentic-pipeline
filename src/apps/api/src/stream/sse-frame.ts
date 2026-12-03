// Frames of contracts/sse-stream.md (UTF-8, `\n` line ends).

import type { PriceTick } from '@alerts/contracts'
import type { AlertEvent } from './journal'

/** `id`, `event` and one `data` line with the full alert. */
export function alertFrame(event: AlertEvent): string {
  return `id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`
}

/** `event` and `data` only: prices have no id and are never replayed. */
export function priceFrame(tick: PriceTick): string {
  return `event: price\ndata: ${JSON.stringify({ symbol: tick.symbol, price: tick.price, ts: tick.ts })}\n\n`
}

/** The `event` line only: no id, no data. */
export const RESYNC_FRAME = 'event: resync\n\n'

export const HEARTBEAT_FRAME = ': hb\n\n'

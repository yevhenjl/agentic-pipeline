import type { Alert, AlertEventType, AlertListResponse, AlertSymbol } from '@alerts/contracts'
import type { SseFrame } from './sse-decoder'

export type Logger = { warn(message: string, detail?: unknown): void }

/** What the page does with one frame. */
export type ParsedEvent =
  | { kind: 'alert'; type: AlertEventType; id: string; epoch: string; seq: number; alert: Alert }
  | { kind: 'price'; symbol: AlertSymbol; price: string }
  | { kind: 'resync' }
  | { kind: 'gap' }
  | { kind: 'ignored' }

export function parseStreamEvent(_frame: SseFrame, _logger: Logger): ParsedEvent {
  return { kind: 'ignored' }
}

export function parseSnapshot(_json: unknown): AlertListResponse | null {
  return null
}

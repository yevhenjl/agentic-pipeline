import {
  AlertCancelledEvent,
  AlertCreatedEvent,
  AlertListResponse,
  AlertTriggeredEvent,
  parseEventId,
  PriceEvent,
} from '@alerts/contracts'
import type { Alert, AlertEventType, AlertSymbol } from '@alerts/contracts'
import type { SseFrame } from './sse-decoder'

export type Logger = { warn(message: string, detail?: unknown): void }

/** What the page does with one frame (D33). */
export type ParsedEvent =
  | { kind: 'alert'; type: AlertEventType; id: string; epoch: string; seq: number; alert: Alert }
  | { kind: 'price'; symbol: AlertSymbol; price: string }
  | { kind: 'resync' }
  /** An invalid alert event: the list may have missed something, so refetch it. */
  | { kind: 'gap' }
  | { kind: 'ignored' }

const ALERT_SCHEMAS = {
  'alert.created': AlertCreatedEvent,
  'alert.cancelled': AlertCancelledEvent,
  'alert.triggered': AlertTriggeredEvent,
} as const

function isAlertEventType(name: string): name is AlertEventType {
  return name in ALERT_SCHEMAS
}

function parseJson(text: string | null): unknown {
  if (text === null) return undefined
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

/** Never throws: anything unusable becomes `gap` or `ignored` and is logged (FR-040, D33, T12). */
export function parseStreamEvent(frame: SseFrame, logger: Logger): ParsedEvent {
  const type = frame.event
  if (type === 'resync') return { kind: 'resync' }

  if (type === 'price') {
    const parsed = PriceEvent.safeParse({ type, data: parseJson(frame.data) })
    if (!parsed.success) {
      logger.warn('dropped an invalid price event')
      return { kind: 'ignored' }
    }
    return { kind: 'price', symbol: parsed.data.data.symbol, price: parsed.data.data.price }
  }

  if (type !== null && isAlertEventType(type)) {
    const parsed = ALERT_SCHEMAS[type].safeParse({ type, id: frame.id ?? undefined, data: parseJson(frame.data) })
    const id = parsed.success ? parseEventId(parsed.data.id) : null
    if (!parsed.success || id === null) {
      logger.warn(`invalid ${type} event, treated as a gap`)
      return { kind: 'gap' }
    }
    return { kind: 'alert', type, id: parsed.data.id, epoch: id.epoch, seq: id.seq, alert: parsed.data.data }
  }

  logger.warn(`ignored an unknown event type: ${String(type)}`)
  return { kind: 'ignored' }
}

/** A list response, or `null` when it is not a valid one (a failed fetch, FR-040). */
export function parseSnapshot(json: unknown): AlertListResponse | null {
  const parsed = AlertListResponse.safeParse(json)
  return parsed.success ? parsed.data : null
}

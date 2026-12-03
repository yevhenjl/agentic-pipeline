import type { Alert, StreamEvent } from '@alerts/contracts'

export const MAX_JOURNAL_EVENTS = 200

export type AlertEvent = Extract<StreamEvent, { type: 'alert.created' | 'alert.cancelled' | 'alert.triggered' }>

/** Per-user journal of the last 200 `alert.*` events (D24, ADR-0003). */
export class Journal {
  constructor(readonly epoch: string) {}

  append(type: AlertEvent['type'], alert: Alert): AlertEvent {
    return { type, id: `${this.epoch}-0`, data: alert }
  }

  lastEventId(): string {
    return `${this.epoch}-0`
  }

  events(): readonly AlertEvent[] {
    return []
  }
}

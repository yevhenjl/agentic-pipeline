import { formatEventId, type Alert, type StreamEvent } from '@alerts/contracts'

export const MAX_JOURNAL_EVENTS = 200

export type AlertEvent = Extract<StreamEvent, { type: 'alert.created' | 'alert.cancelled' | 'alert.triggered' }>

/** What a new stream starts with: the missed events, or a `resync` when replay is impossible (FR-032). */
export type JournalStart = { readonly replay: readonly AlertEvent[] } | { readonly resync: true }

/** Per-user journal of the last 200 `alert.*` events (D24, ADR-0003). `seq` counts from 1. */
export class Journal {
  private readonly kept: AlertEvent[] = []
  private lastSeq = 0

  constructor(readonly epoch: string) {}

  append(type: AlertEvent['type'], alert: Alert): AlertEvent {
    this.lastSeq += 1
    const event: AlertEvent = { type, id: formatEventId(this.epoch, this.lastSeq), data: alert }
    this.kept.push(event)
    if (this.kept.length > MAX_JOURNAL_EVENTS) this.kept.shift()
    return event
  }

  /** `<epoch>-0` while no event has been appended. */
  lastEventId(): string {
    return formatEventId(this.epoch, this.lastSeq)
  }

  /** Stub: replaced by the real start rule. */
  since(_lastEventId: string | undefined): JournalStart {
    return { replay: [] }
  }

  events(): readonly AlertEvent[] {
    return this.kept
  }
}

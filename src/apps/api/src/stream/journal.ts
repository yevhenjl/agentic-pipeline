import { formatEventId, parseEventId, type Alert, type StreamEvent } from '@alerts/contracts'

export const MAX_JOURNAL_EVENTS = 200

export type AlertEvent = Extract<StreamEvent, { type: 'alert.created' | 'alert.cancelled' | 'alert.triggered' }>

/** What a new stream starts with: the missed events, or a `resync` when replay is impossible (FR-032). */
export type JournalStart = { readonly replay: readonly AlertEvent[] } | { readonly resync: true }

/** The `seq` of an id the journal itself produced. */
function seqOf(id: string): number {
  return parseEventId(id)?.seq ?? 0
}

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

  /**
   * The start of a stream (FR-032, D25). `first..last` are the kept seqs (empty journal: `first = last + 1`).
   * No header → live only. Replay needs the same epoch and `first ≤ seq ≤ last`, or `seq = 0` while nothing was
   * evicted; anything else (malformed, other epoch, ahead, older) → resync.
   */
  since(lastEventId: string | undefined): JournalStart {
    if (lastEventId === undefined) return { replay: [] }
    const given = parseEventId(lastEventId)
    if (given === null || given.epoch !== this.epoch || given.seq > this.lastSeq) return { resync: true }
    const first = this.lastSeq - this.kept.length + 1
    const startsAtOne = first === 1
    if (given.seq < first && !(given.seq === 0 && startsAtOne)) return { resync: true }
    return { replay: this.kept.filter((event) => seqOf(event.id) > given.seq) }
  }

  events(): readonly AlertEvent[] {
    return this.kept
  }
}

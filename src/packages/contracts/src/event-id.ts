// Alert event ids: `<epoch>-<seq>` (FR-031, ADR-0003).

import { EVENT_ID_PATTERN } from './formats'

export interface ParsedEventId {
  readonly epoch: string
  readonly seq: number
}

export function formatEventId(epoch: string, seq: number): string {
  return `${epoch}-${seq}`
}

/** Returns `null` for anything that does not match `EVENT_ID_PATTERN`. */
export function parseEventId(text: string): ParsedEventId | null {
  if (!EVENT_ID_PATTERN.test(text)) return null
  const dash = text.indexOf('-')
  return { epoch: text.slice(0, dash), seq: Number(text.slice(dash + 1)) }
}

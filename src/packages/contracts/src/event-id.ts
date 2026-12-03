// Alert event ids: `<epoch>-<seq>` (FR-031, ADR-0003).

export interface ParsedEventId {
  readonly epoch: string
  readonly seq: number
}

export function formatEventId(_epoch: string, _seq: number): string {
  return ''
}

export function parseEventId(_text: string): ParsedEventId | null {
  return { epoch: '', seq: -1 }
}

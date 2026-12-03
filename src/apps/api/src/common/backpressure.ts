// Stub: replaced by the real helper in the next commit.

export const MAX_UNSENT_BYTES = 1024 * 1024

export interface UnsentBytesSource {
  readonly writableLength: number
}

export function unsentBytes(_res: UnsentBytesSource): number {
  return 0
}

export function exceedsUnsentLimit(_res: UnsentBytesSource): boolean {
  return false
}

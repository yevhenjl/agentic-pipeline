// Slow-reader detection for streamed responses (FR-034, R4).
//
// Decision: `res.writableLength` is used. It was checked under Bun 1.4 (test/streaming.test.ts):
// with a client that never reads, `writableLength` grows with every `res.write` once the kernel
// socket buffers are full and passes 1 MiB, so no byte counter of our own is needed.
// Fallback if a future Bun stops reporting it: count bytes written since the last 'drain' event.

/** A connection whose unsent data exceeds this is closed by the server. */
export const MAX_UNSENT_BYTES = 1024 * 1024

export interface UnsentBytesSource {
  readonly writableLength: number
}

/** Bytes accepted by `res.write` that the socket has not sent yet. */
export function unsentBytes(res: UnsentBytesSource): number {
  return res.writableLength
}

export function exceedsUnsentLimit(res: UnsentBytesSource): boolean {
  return unsentBytes(res) > MAX_UNSENT_BYTES
}

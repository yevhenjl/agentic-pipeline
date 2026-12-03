/** The connection controller as a pure transition function (R11, D31, D32, D34). */

export type SyncPhase = 'connecting' | 'live' | 'reconnecting'

export const BACKOFF_BASE_MS = 500
export const BACKOFF_CAP_MS = 10_000
/** A stream must stay open this long for the backoff to reset. */
export const HEALTHY_OPEN_MS = 5000
/** No bytes (heartbeats included) for this long closes the stream. */
export const WATCHDOG_MS = 30_000
/** A snapshot request unanswered for this long counts as failed. */
export const SNAPSHOT_TIMEOUT_MS = 5000

export type SyncState = {
  phase: SyncPhase
  attempt: number
  /** The id the next stream connects with. */
  lastEventId: string | null
  /** A stream is open or being opened. */
  streamActive: boolean
  streamOpen: boolean
  openedAt: number | null
  /** From `resync` / a gap / a failed first load until the new snapshot is applied. */
  pendingResync: boolean
  fetching: boolean
  retryScheduled: boolean
}

export type SyncInput =
  | { type: 'start'; lastEventId: string | null }
  | { type: 'snapshot-ok'; lastEventId: string }
  | { type: 'snapshot-failed'; now: number }
  | { type: 'applied'; lastEventId: string }
  | { type: 'resync' }
  | { type: 'stream-opened'; now: number }
  | { type: 'stream-ended'; now: number }
  | { type: 'bytes' }
  | { type: 'retry-due' }

export type SyncCommand =
  | { type: 'fetchSnapshot' }
  | { type: 'openStream'; lastEventId: string }
  | { type: 'closeStream' }
  | { type: 'schedule'; delayMs: number }
  | { type: 'armWatchdog'; ms: number }
  | { type: 'clearWatchdog' }

export function idleSyncState(): SyncState {
  return {
    phase: 'connecting',
    attempt: 0,
    lastEventId: null,
    streamActive: false,
    streamOpen: false,
    openedAt: null,
    pendingResync: false,
    fetching: false,
    retryScheduled: false,
  }
}

/** `min(10000, 500 × 2^attempt) × (0.8 + 0.4 × random)` ms (FR-039). */
export function backoffDelay(_attempt: number, _random: number): number {
  return 0
}

export function stepSync(
  state: SyncState,
  _input: SyncInput,
  _random: () => number,
): { state: SyncState; commands: SyncCommand[] } {
  return { state, commands: [] }
}

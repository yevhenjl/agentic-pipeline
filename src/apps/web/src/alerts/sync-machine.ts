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
export function backoffDelay(attempt: number, random: number): number {
  return Math.round(Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** attempt) * (0.8 + 0.4 * random))
}

function assertNever(value: never): never {
  throw new Error(`unhandled sync input: ${JSON.stringify(value)}`)
}

type Step = { state: SyncState; commands: SyncCommand[] }

/** The backoff starts over only if the stream stayed open long enough before this failure (D32). */
function settle(state: SyncState, now: number): SyncState {
  const healthy = state.openedAt !== null && now - state.openedAt >= HEALTHY_OPEN_MS
  return healthy ? { ...state, attempt: 0, openedAt: null } : state
}

/** Schedules the next try unless one is already waiting; the delay uses the current attempt, then it grows. */
function scheduleRetry(state: SyncState, random: () => number): Step {
  if (state.retryScheduled) return { state, commands: [] }
  const delayMs = backoffDelay(state.attempt, random())
  return {
    state: { ...state, attempt: state.attempt + 1, retryScheduled: true },
    commands: [{ type: 'schedule', delayMs }],
  }
}

/**
 * Brings up what is missing: the snapshot when one is pending (it comes before a new stream, FR-037),
 * then the stream with the last applied id. Nothing starts while a retry is waiting, so the backoff holds.
 */
function kick(state: SyncState): Step {
  if (state.retryScheduled) return { state, commands: [] }
  const commands: SyncCommand[] = []
  let next = state
  if (next.pendingResync && !next.fetching) {
    next = { ...next, fetching: true }
    commands.push({ type: 'fetchSnapshot' })
  }
  const { lastEventId } = next
  if (!next.streamActive && !next.pendingResync && lastEventId !== null) {
    next = { ...next, streamActive: true }
    commands.push({ type: 'openStream', lastEventId })
  }
  return { state: next, commands }
}

export function stepSync(state: SyncState, input: SyncInput, random: () => number): Step {
  switch (input.type) {
    case 'start': {
      const hasSnapshot = input.lastEventId !== null
      return kick({
        ...idleSyncState(),
        phase: hasSnapshot ? 'connecting' : 'reconnecting',
        lastEventId: input.lastEventId,
        pendingResync: !hasSnapshot,
      })
    }
    case 'applied':
      return { state: { ...state, lastEventId: input.lastEventId }, commands: [] }
    case 'bytes':
      return {
        state,
        commands: state.streamOpen ? [{ type: 'armWatchdog', ms: WATCHDOG_MS }] : [],
      }
    case 'resync':
      return kick({ ...state, pendingResync: true, phase: 'reconnecting' })
    case 'snapshot-ok':
      return kick({
        ...state,
        lastEventId: input.lastEventId,
        pendingResync: false,
        fetching: false,
        phase: state.streamOpen ? 'live' : state.phase,
      })
    case 'snapshot-failed':
      return scheduleRetry({ ...settle(state, input.now), fetching: false }, random)
    case 'stream-opened':
      return {
        state: {
          ...state,
          streamActive: true,
          streamOpen: true,
          openedAt: input.now,
          phase: state.pendingResync ? 'reconnecting' : 'live',
        },
        commands: [{ type: 'armWatchdog', ms: WATCHDOG_MS }],
      }
    case 'stream-ended': {
      const ended: SyncState = {
        ...settle(state, input.now),
        streamActive: false,
        streamOpen: false,
        openedAt: null,
        phase: 'reconnecting',
      }
      const retry = scheduleRetry(ended, random)
      return { state: retry.state, commands: [{ type: 'closeStream' }, { type: 'clearWatchdog' }, ...retry.commands] }
    }
    case 'retry-due':
      return kick({ ...state, retryScheduled: false })
    default:
      return assertNever(input)
  }
}

import { backoffDelay } from '../shared/backoff'
import { parseFeedMessage, parseLeaderboard, type FeedMessage, type Leaderboard } from './messages'

/** Messages received before the snapshot are kept up to this many; older ones are dropped (R12). */
export const BUFFER_LIMIT = 100

/** The connection must stay open this long after a snapshot was applied before the backoff resets (D25). */
export const STABLE_MS = 5000

export type SyncStatus = 'connecting' | 'syncing' | 'live' | 'reconnecting'

export type RankMove = 'up' | 'down'

export interface SyncState {
  status: SyncStatus
  /** The last applied full state; null until the first snapshot. */
  applied: Leaderboard | null
  /** Rank movement of the last applied state against the one before it, by user id (D28). */
  moves: ReadonlyMap<string, RankMove>
  /** Feed messages received while waiting for the snapshot (D24). */
  buffer: readonly FeedMessage[]
  /** Number of the current snapshot request or connection; events for other epochs are dropped. */
  epoch: number
  /** Backoff attempt counter; reset only by `stable`, never by an applied snapshot (D25). */
  attempt: number
}

export type SyncEvent =
  | { type: 'open' }
  | { type: 'message'; raw: string }
  | { type: 'snapshot'; epoch: number; raw: string }
  | { type: 'snapshotFailed'; epoch: number }
  | { type: 'closed' }
  | { type: 'stable'; epoch: number }

export type SyncCommand =
  | { type: 'fetchSnapshot'; epoch: number; delayMs: number }
  | { type: 'reconnect'; delayMs: number }
  | { type: 'startStableTimer'; epoch: number; delayMs: number }
  | { type: 'log'; message: string; context: Record<string, unknown> }

export interface SyncResult {
  state: SyncState
  commands: SyncCommand[]
}

export function createInitialState(): SyncState {
  return { status: 'connecting', applied: null, moves: new Map(), buffer: [], epoch: 0, attempt: 0 }
}

function log(message: string, context: Record<string, unknown>): SyncResult['commands'] {
  return [{ type: 'log', message, context }]
}

function ranksOf(board: Leaderboard): Map<string, number> {
  const ranks = new Map<string, number>()
  if (board.standing !== null) {
    ranks.set(board.standing.user_id, board.standing.rank)
  }
  for (const entry of board.entries) {
    ranks.set(entry.user_id, entry.rank)
  }
  return ranks
}

/**
 * Rank movement of every row of `next` (top rows and the standing row) against `previous` (D28):
 * better rank → up, worse → down, same → absent, not present before → up. Without a previous
 * state there is nothing to compare with, so nothing is marked.
 */
export function rankMoves(previous: Leaderboard | null, next: Leaderboard): Map<string, RankMove> {
  const moves = new Map<string, RankMove>()
  if (previous === null) {
    return moves
  }
  const before = ranksOf(previous)
  const rows = next.standing === null ? next.entries : [...next.entries, next.standing]
  for (const row of rows) {
    const old = before.get(row.user_id)
    if (old === undefined || row.rank < old) {
      moves.set(row.user_id, 'up')
    } else if (row.rank > old) {
      moves.set(row.user_id, 'down')
    }
  }
  return moves
}

function toLeaderboard(message: FeedMessage): Leaderboard {
  return { seq: message.seq, entries: message.entries, standing: message.standing }
}

function apply(state: SyncState, next: Leaderboard): SyncState {
  return { ...state, status: 'live', applied: next, moves: rankMoves(state.applied, next), buffer: [] }
}

function handleMessage(state: SyncState, raw: string): SyncResult {
  if (state.status === 'connecting' || state.status === 'reconnecting') {
    return { state, commands: [] }
  }
  const parsed = parseFeedMessage(raw)
  if (parsed.kind === 'unknown-type') {
    return { state, commands: log('unknown message type ignored', { type: parsed.type }) }
  }
  if (parsed.kind === 'invalid') {
    return { state, commands: log('invalid message dropped', { reason: parsed.reason }) }
  }
  const message = parsed.message
  if (state.status === 'syncing') {
    const buffer = [...state.buffer, message].slice(-BUFFER_LIMIT)
    return { state: { ...state, buffer }, commands: [] }
  }
  if (state.applied !== null && message.seq <= state.applied.seq) {
    return { state, commands: [] }
  }
  return { state: apply(state, toLeaderboard(message)), commands: [] }
}

/** Asks for the snapshot again after a failure, with the reconnect backoff; buffered messages are kept. */
function retrySnapshot(state: SyncState, random: () => number, commands: SyncCommand[]): SyncResult {
  const epoch = state.epoch + 1
  return {
    state: { ...state, epoch, attempt: state.attempt + 1 },
    commands: [...commands, { type: 'fetchSnapshot', epoch, delayMs: backoffDelay(state.attempt, random) }],
  }
}

function handleSnapshot(state: SyncState, epoch: number, raw: string, random: () => number): SyncResult {
  if (epoch !== state.epoch || state.status !== 'syncing') {
    return { state, commands: [] }
  }
  const parsed = parseLeaderboard(raw)
  if (parsed.kind === 'invalid') {
    return retrySnapshot(state, random, log('invalid snapshot, retrying', { reason: parsed.reason }))
  }
  // Every message is full state, so only the newest buffered one matters (D24).
  let newest = parsed.leaderboard
  for (const message of state.buffer) {
    if (message.seq > newest.seq) {
      newest = toLeaderboard(message)
    }
  }
  return {
    state: apply(state, newest),
    commands: [{ type: 'startStableTimer', epoch: state.epoch, delayMs: STABLE_MS }],
  }
}

function handleClosed(state: SyncState, random: () => number): SyncResult {
  // Also while already reconnecting: then the attempt failed before opening, and the next one is due.
  // The transport reports one `closed` per socket, so this is never a duplicate. The epoch moves on
  // so that snapshot responses and stable timers of the previous connection are dropped.
  return {
    state: { ...state, status: 'reconnecting', buffer: [], epoch: state.epoch + 1, attempt: state.attempt + 1 },
    commands: [{ type: 'reconnect', delayMs: backoffDelay(state.attempt, random) }],
  }
}

/**
 * Sequencing state machine (D24, D25, D27, D28). Pure: time arrives as events and the jitter source
 * is injected; stale and invalid input returns the same
 * state object, so the caller can tell that nothing changed.
 */
export function leaderboardReducer(state: SyncState, event: SyncEvent, random: () => number): SyncResult {
  switch (event.type) {
    case 'open': {
      if (state.status !== 'connecting' && state.status !== 'reconnecting') {
        return { state, commands: [] }
      }
      const epoch = state.epoch + 1
      return {
        state: { ...state, status: 'syncing', buffer: [], epoch },
        commands: [{ type: 'fetchSnapshot', epoch, delayMs: 0 }],
      }
    }
    case 'message':
      return handleMessage(state, event.raw)
    case 'snapshot':
      return handleSnapshot(state, event.epoch, event.raw, random)
    case 'snapshotFailed':
      if (event.epoch !== state.epoch || state.status !== 'syncing') {
        return { state, commands: [] }
      }
      return retrySnapshot(state, random, log('snapshot request failed, retrying', { epoch: event.epoch }))
    case 'closed':
      return handleClosed(state, random)
    case 'stable':
      if (event.epoch !== state.epoch || state.status !== 'live') {
        return { state, commands: [] }
      }
      return { state: { ...state, attempt: 0 }, commands: [] }
    default:
      return assertNever(event)
  }
}

function assertNever(event: never): never {
  throw new Error(`unhandled sync event ${JSON.stringify(event)}`)
}

import { applyDelta, applySnapshot, isCrossed, type Book } from './book'
import { parseMessage, type DeltaMessage } from './messages'

export const BUFFER_LIMIT = 1000
export const WATCHDOG_MS = 5000
export const SNAPSHOT_TIMEOUT_MS = 5000
const BACKOFF_BASE_MS = 500
const BACKOFF_CAP_MS = 10_000

export type SyncStatus = 'connecting' | 'syncing' | 'live' | 'resyncing' | 'reconnecting'

export interface SyncState {
  status: SyncStatus
  /** The applied ungrouped book; null until a snapshot is applied and after a resync or disconnect. */
  book: Book | null
  /** Seq of the last applied snapshot or delta. */
  lastSeq: number | null
  /** Deltas received while no book is applied (D6). */
  buffer: readonly DeltaMessage[]
  /** Number of the current snapshot request; responses for other epochs are dropped (D16a). */
  epoch: number
  /** Backoff attempt counter; reset only when a snapshot is applied (D16). */
  attempt: number
  lastMessageAt: number
  snapshotDeadline: number | null
}

export type SyncEvent =
  | { type: 'open'; now: number }
  | { type: 'message'; raw: string; now: number }
  | { type: 'snapshot'; epoch: number; raw: string; now: number }
  | { type: 'snapshotFailed'; epoch: number; now: number }
  | { type: 'closed'; now: number }
  | { type: 'tick'; now: number }

export type SyncCommand =
  | { type: 'fetchSnapshot'; epoch: number; delayMs: number }
  | { type: 'reconnect'; delayMs: number }
  | { type: 'log'; message: string; context: Record<string, unknown> }

export interface SyncResult {
  state: SyncState
  commands: SyncCommand[]
}

export function createInitialState(): SyncState {
  return {
    status: 'connecting',
    book: null,
    lastSeq: null,
    buffer: [],
    epoch: 0,
    attempt: 0,
    lastMessageAt: 0,
    snapshotDeadline: null,
  }
}

function log(message: string, context: Record<string, unknown> = {}): SyncCommand {
  return { type: 'log', message, context }
}

function backoffDelay(attempt: number, random: () => number): number {
  return Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** attempt) * (0.8 + 0.4 * random())
}

function isConnectionOpen(status: SyncStatus): boolean {
  return status === 'syncing' || status === 'live' || status === 'resyncing'
}

function requestSnapshot(state: SyncState, now: number, delayMs: number, commands: SyncCommand[]): SyncResult {
  const epoch = state.epoch + 1
  return {
    state: { ...state, epoch, snapshotDeadline: now + delayMs + SNAPSHOT_TIMEOUT_MS },
    commands: [...commands, { type: 'fetchSnapshot', epoch, delayMs }],
  }
}

/** Retries the snapshot request after a failure, with exponential backoff (D16a). */
function retrySnapshot(state: SyncState, now: number, random: () => number, commands: SyncCommand[]): SyncResult {
  const delayMs = backoffDelay(state.attempt, random)
  return requestSnapshot({ ...state, attempt: state.attempt + 1 }, now, delayMs, commands)
}

/** Forgets the applied book, its seq and the buffered deltas. */
function discardBook(state: SyncState): SyncState {
  return { ...state, book: null, lastSeq: null, buffer: [] }
}

/** Discards the book and the buffer and asks for a new snapshot right away (D8). */
function resync(state: SyncState, now: number, reason: string, context: Record<string, unknown>): SyncResult {
  const discarded: SyncState = {
    ...discardBook(state),
    status: state.status === 'syncing' ? 'syncing' : 'resyncing',
  }
  return requestSnapshot(discarded, now, 0, [log(reason, context)])
}

/** Drops the connection (closed by the peer or the watchdog) and schedules a reconnect (D16). */
function dropConnection(state: SyncState, random: () => number, commands: SyncCommand[]): SyncResult {
  return {
    state: {
      ...discardBook(state),
      status: 'reconnecting',
      epoch: state.epoch + 1,
      attempt: state.attempt + 1,
      snapshotDeadline: null,
    },
    commands: [...commands, { type: 'reconnect', delayMs: backoffDelay(state.attempt, random) }],
  }
}

/** Applies one delta to an applied book (D7, D10). */
function applyLiveDelta(state: SyncState, book: Book, lastSeq: number, delta: DeltaMessage, now: number): SyncResult {
  if (delta.seq <= lastSeq) {
    return { state, commands: [log('duplicate or stale delta ignored', { seq: delta.seq, lastSeq })] }
  }
  if (delta.seq > lastSeq + 1) {
    return resync(state, now, 'gap detected, resyncing', { seq: delta.seq, expected: lastSeq + 1 })
  }
  const next = applyDelta(book, delta)
  if (isCrossed(next)) {
    return resync(state, now, 'crossed book after delta, resyncing', { seq: delta.seq })
  }
  return { state: { ...state, book: next, lastSeq: delta.seq }, commands: [] }
}

function handleMessage(state: SyncState, raw: string, now: number): SyncResult {
  if (!isConnectionOpen(state.status)) {
    return { state, commands: [] }
  }
  const seen: SyncState = { ...state, lastMessageAt: now }
  const parsed = parseMessage(raw)
  if (parsed.kind === 'unknown-type') {
    return { state: seen, commands: [log('unknown message type ignored', { type: parsed.type })] }
  }
  if (parsed.kind === 'invalid') {
    return resync(seen, now, 'invalid message, resyncing', { reason: parsed.reason })
  }
  const message = parsed.message
  if (message.type === 'snapshot') {
    return { state: seen, commands: [log('snapshot on the delta feed ignored', { seq: message.seq })] }
  }
  if (seen.book !== null && seen.lastSeq !== null) {
    return applyLiveDelta(seen, seen.book, seen.lastSeq, message, now)
  }
  if (seen.buffer.length >= BUFFER_LIMIT) {
    return resync(seen, now, 'delta buffer overflow, resyncing', { limit: BUFFER_LIMIT })
  }
  return { state: { ...seen, buffer: [...seen.buffer, message] }, commands: [] }
}

function handleSnapshot(state: SyncState, event: { epoch: number; raw: string; now: number }, random: () => number): SyncResult {
  if (event.epoch !== state.epoch || !isConnectionOpen(state.status)) {
    return { state, commands: [] }
  }
  const parsed = parseMessage(event.raw)
  if (parsed.kind !== 'ok' || parsed.message.type !== 'snapshot') {
    const reason = parsed.kind === 'invalid' ? parsed.reason : 'response is not a snapshot'
    return retrySnapshot(state, event.now, random, [log('invalid snapshot, retrying', { reason })])
  }
  const snapshot = parsed.message
  const book = applySnapshot(snapshot)
  if (isCrossed(book)) {
    return resync(state, event.now, 'crossed snapshot, resyncing', { seq: snapshot.seq })
  }
  let result: SyncResult = {
    state: { ...state, book, lastSeq: snapshot.seq, buffer: [], attempt: 0, snapshotDeadline: null, status: 'live' },
    commands: [],
  }
  for (const delta of state.buffer) {
    if (delta.seq <= snapshot.seq) {
      continue
    }
    const { book: current, lastSeq } = result.state
    if (current === null || lastSeq === null) {
      break
    }
    const step = applyLiveDelta(result.state, current, lastSeq, delta, event.now)
    result = { state: step.state, commands: [...result.commands, ...step.commands] }
  }
  return result
}

function handleTick(state: SyncState, now: number, random: () => number): SyncResult {
  if (!isConnectionOpen(state.status)) {
    return { state, commands: [] }
  }
  if (now - state.lastMessageAt >= WATCHDOG_MS) {
    return dropConnection(state, random, [log('watchdog: no message, reconnecting', { silentMs: now - state.lastMessageAt })])
  }
  if (state.snapshotDeadline !== null && now >= state.snapshotDeadline) {
    return retrySnapshot(state, now, random, [log('snapshot timed out, retrying', { epoch: state.epoch })])
  }
  return { state, commands: [] }
}

/**
 * Sequencing state machine (D6-D10, D16, D17, D19). Pure: time arrives in the events and
 * the jitter source is injected.
 */
export function syncReducer(state: SyncState, event: SyncEvent, random: () => number): SyncResult {
  switch (event.type) {
    case 'open': {
      if (state.status !== 'connecting' && state.status !== 'reconnecting') {
        return { state, commands: [] }
      }
      const opened: SyncState = { ...discardBook(state), status: 'syncing', lastMessageAt: event.now }
      return requestSnapshot(opened, event.now, 0, [])
    }
    case 'message':
      return handleMessage(state, event.raw, event.now)
    case 'snapshot':
      return handleSnapshot(state, event, random)
    case 'snapshotFailed':
      if (event.epoch !== state.epoch || !isConnectionOpen(state.status)) {
        return { state, commands: [] }
      }
      return retrySnapshot(state, event.now, random, [log('snapshot request failed, retrying', { epoch: event.epoch })])
    case 'closed':
      if (state.status === 'reconnecting') {
        return { state, commands: [] }
      }
      return dropConnection(state, random, [])
    case 'tick':
      return handleTick(state, event.now, random)
    default:
      return assertNever(event)
  }
}

function assertNever(event: never): never {
  throw new Error(`unhandled sync event ${JSON.stringify(event)}`)
}

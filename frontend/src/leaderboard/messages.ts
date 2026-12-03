/** One leaderboard row. `pnl_pct` stays a string: it is never converted to a number (D29). */
export interface Entry {
  rank: number
  user_id: string
  pnl_pct: string
}

/** The full state of the leaderboard at version `seq` (REST body and feed payload). */
export interface Leaderboard {
  seq: number
  entries: Entry[]
  standing: Entry | null
}

export type FeedMessageType = 'snapshot' | 'update'

export interface FeedMessage extends Leaderboard {
  type: FeedMessageType
}

export type LeaderboardParseResult = { kind: 'ok'; leaderboard: Leaderboard } | { kind: 'invalid'; reason: string }

export type FeedParseResult =
  | { kind: 'ok'; message: FeedMessage }
  | { kind: 'unknown-type'; type: unknown }
  | { kind: 'invalid'; reason: string }

const MAX_ENTRIES = 100
const USER_ID = /^[A-Za-z0-9_-]{1,64}$/
const PNL_PCT = /^-?(0|[1-9][0-9]*)\.[0-9]{2}$/

type Checked<T> = { ok: true; value: T } | { ok: false; reason: string }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return undefined
  }
}

function parseEntry(value: unknown, where: string): Checked<Entry> {
  if (!isRecord(value)) {
    return { ok: false, reason: `${where} is not an object` }
  }
  const { rank, user_id: userId, pnl_pct: pnlPct } = value
  if (typeof rank !== 'number' || !Number.isSafeInteger(rank) || rank < 1) {
    return { ok: false, reason: `${where} rank is not a safe integer >= 1` }
  }
  if (typeof userId !== 'string' || !USER_ID.test(userId)) {
    return { ok: false, reason: `${where} user_id is invalid` }
  }
  if (typeof pnlPct !== 'string' || !PNL_PCT.test(pnlPct)) {
    return { ok: false, reason: `${where} pnl_pct is invalid` }
  }
  return { ok: true, value: { rank, user_id: userId, pnl_pct: pnlPct } }
}

function parseBody(value: unknown): LeaderboardParseResult {
  if (!isRecord(value)) {
    return { kind: 'invalid', reason: 'message is not an object' }
  }
  const { seq, entries: rawEntries, standing: rawStanding } = value
  if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0) {
    return { kind: 'invalid', reason: 'seq is not a safe integer >= 0' }
  }
  if (!Array.isArray(rawEntries) || rawEntries.length > MAX_ENTRIES) {
    return { kind: 'invalid', reason: `entries is not an array of at most ${String(MAX_ENTRIES)}` }
  }
  const entries: Entry[] = []
  for (const raw of rawEntries) {
    const checked = parseEntry(raw, 'entry')
    if (!checked.ok) {
      return { kind: 'invalid', reason: checked.reason }
    }
    entries.push(checked.value)
  }
  if (rawStanding === null) {
    return { kind: 'ok', leaderboard: { seq, entries, standing: null } }
  }
  const standing = parseEntry(rawStanding, 'standing')
  if (!standing.ok) {
    return { kind: 'invalid', reason: standing.reason }
  }
  return { kind: 'ok', leaderboard: { seq, entries, standing: standing.value } }
}

/** Parses the REST snapshot body. Never throws (D26). */
export function parseLeaderboard(raw: string): LeaderboardParseResult {
  return parseBody(parseJson(raw))
}

/** Parses one feed message. Never throws; an unknown `type` is reported, not rejected (D26). */
export function parseFeedMessage(raw: string): FeedParseResult {
  const value = parseJson(raw)
  if (!isRecord(value)) {
    return { kind: 'invalid', reason: 'message is not an object' }
  }
  const type = value.type
  if (type !== 'snapshot' && type !== 'update') {
    return { kind: 'unknown-type', type }
  }
  const body = parseBody(value)
  if (body.kind === 'invalid') {
    return body
  }
  return { kind: 'ok', message: { type, ...body.leaderboard } }
}

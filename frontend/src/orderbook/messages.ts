import { parseDecimal } from './decimal'

export interface PriceLevel {
  price: bigint
  size: bigint
}

export interface SnapshotMessage {
  type: 'snapshot'
  seq: number
  bids: PriceLevel[]
  asks: PriceLevel[]
}

export interface DeltaMessage {
  type: 'delta'
  seq: number
  bids: PriceLevel[]
  asks: PriceLevel[]
}

export type FeedMessage = SnapshotMessage | DeltaMessage

export type ParseResult =
  | { kind: 'ok'; message: FeedMessage }
  | { kind: 'unknown-type'; type: unknown }
  | { kind: 'invalid'; reason: string }

function invalid(reason: string): ParseResult {
  return { kind: 'invalid', reason }
}

type LevelsResult = { ok: true; levels: PriceLevel[] } | { ok: false; reason: string }

function parseLevels(value: unknown, side: string, allowZeroSize: boolean): LevelsResult {
  if (!Array.isArray(value)) {
    return { ok: false, reason: `${side} is not an array` }
  }
  const levels: PriceLevel[] = []
  for (const pair of value) {
    if (!Array.isArray(pair) || pair.length !== 2) {
      return { ok: false, reason: `${side} entry is not a [price, size] pair` }
    }
    const rawPrice: unknown = pair[0]
    const rawSize: unknown = pair[1]
    if (typeof rawPrice !== 'string' || typeof rawSize !== 'string') {
      return { ok: false, reason: `${side} price and size must be strings` }
    }
    const price = parseDecimal(rawPrice)
    if (price === null || price <= 0n) {
      return { ok: false, reason: `${side} price ${JSON.stringify(rawPrice)} is invalid` }
    }
    const size = parseDecimal(rawSize)
    if (size === null || (size === 0n && !allowZeroSize)) {
      return { ok: false, reason: `${side} size ${JSON.stringify(rawSize)} is invalid` }
    }
    levels.push({ price, size })
  }
  return { ok: true, levels }
}

/** Parses and validates one raw feed message (D3-D4). Never throws. */
export function parseMessage(raw: string): ParseResult {
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    return invalid('not valid JSON')
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    return invalid('message is not a JSON object')
  }
  const record: Record<string, unknown> = Object.fromEntries(Object.entries(json))
  const type = record['type']
  if (type !== 'snapshot' && type !== 'delta') {
    return { kind: 'unknown-type', type }
  }
  const seq = record['seq']
  if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0) {
    return invalid('seq is not a non-negative safe integer')
  }
  const allowZeroSize = type === 'delta'
  const bids = parseLevels(record['bids'], 'bids', allowZeroSize)
  if (!bids.ok) {
    return invalid(bids.reason)
  }
  const asks = parseLevels(record['asks'], 'asks', allowZeroSize)
  if (!asks.ok) {
    return invalid(asks.reason)
  }
  return { kind: 'ok', message: { type, seq, bids: bids.levels, asks: asks.levels } }
}

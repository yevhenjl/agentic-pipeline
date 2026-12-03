import { bestAsk, bestBid, sortedAsks, sortedBids, type Book } from './book'
import { ceilToStep, floorToStep, formatExact, formatFixed, SCALE, UNIT } from './decimal'
import type { PriceLevel } from './messages'

export const TOP_LEVELS = 15

export interface GroupingStep {
  label: string
  value: bigint
}

export const GROUPING_STEPS: readonly GroupingStep[] = [
  { label: '0.5', value: UNIT / 2n },
  { label: '1', value: UNIT },
  { label: '10', value: UNIT * 10n },
]

export const DEFAULT_STEP: bigint = UNIT / 2n

export interface ProjectedLevel {
  /** Grouped price as a plain scaled-integer string; stable React key. */
  key: string
  price: string
  size: string
  total: string
  /** Depth bar width, 0-100, on the scale shared by both sides (D14). */
  barPercent: number
}

export interface Projection {
  /** Display order: furthest ask first, best ask last (D15b). */
  asks: ProjectedLevel[]
  /** Display order: best bid first. */
  bids: ProjectedLevel[]
  spread: string | null
  spreadPercent: string | null
  mid: string | null
}

interface GroupedLevel {
  price: bigint
  size: bigint
  total: bigint
}

function stepDecimals(step: bigint): number {
  for (let decimals = 0; decimals < SCALE; decimals += 1) {
    if ((step * 10n ** BigInt(decimals)) % UNIT === 0n) {
      return decimals
    }
  }
  return SCALE
}

/** Groups levels (given best first) into step buckets, takes the top levels and accumulates Total. */
function groupSide(levels: readonly PriceLevel[], step: bigint, round: (price: bigint, step: bigint) => bigint): GroupedLevel[] {
  const grouped: GroupedLevel[] = []
  for (const level of levels) {
    const price = round(level.price, step)
    const last = grouped.at(-1)
    if (last !== undefined && last.price === price) {
      last.size += level.size
      continue
    }
    if (grouped.length === TOP_LEVELS) {
      break
    }
    grouped.push({ price, size: level.size, total: 0n })
  }
  let total = 0n
  for (const level of grouped) {
    total += level.size
    level.total = total
  }
  return grouped
}

function toLevels(grouped: readonly GroupedLevel[], barMaxTotal: bigint, decimals: number): ProjectedLevel[] {
  return grouped.map((level) => ({
    key: level.price.toString(),
    price: formatFixed(level.price, SCALE, decimals, true),
    size: formatFixed(level.size, SCALE, 4, false),
    total: formatFixed(level.total, SCALE, 4, false),
    barPercent: barMaxTotal === 0n ? 0 : Number((level.total * 10_000n) / barMaxTotal) / 100,
  }))
}

function projectSpread(
  book: Book,
  decimals: number,
): Pick<Projection, 'spread' | 'spreadPercent' | 'mid'> {
  const bid = bestBid(book)
  const ask = bestAsk(book)
  if (bid === null || ask === null) {
    return { spread: null, spreadPercent: null, mid: null }
  }
  const spread = ask - bid
  const midTwice = ask + bid // mid = midTwice / 2, exact on the 10^-9 scale
  // percent = spread * 100 / mid = spread * 200 / midTwice, in 10^-4 units, half up
  const numerator = spread * 200n * 10_000n
  const percentUnits = (2n * numerator + midTwice) / (2n * midTwice)
  return {
    spread: formatExact(spread, SCALE, decimals, false),
    spreadPercent: formatFixed(percentUnits, 4, 4, false),
    mid: formatExact(midTwice * 5n, SCALE + 1, decimals, true),
  }
}

/** Pure projection of the ungrouped book for display (D12-D15a). */
export function project(book: Book, step: bigint): Projection {
  const decimals = stepDecimals(step)
  const bids = groupSide(sortedBids(book), step, floorToStep)
  const asks = groupSide(sortedAsks(book), step, ceilToStep)
  const barMaxTotal = [bids.at(-1)?.total ?? 0n, asks.at(-1)?.total ?? 0n].reduce((a, b) => (a > b ? a : b))
  return {
    asks: toLevels(asks, barMaxTotal, decimals).reverse(),
    bids: toLevels(bids, barMaxTotal, decimals),
    ...projectSpread(book, decimals),
  }
}

export const EMPTY_PROJECTION: Projection = {
  asks: [],
  bids: [],
  spread: null,
  spreadPercent: null,
  mid: null,
}

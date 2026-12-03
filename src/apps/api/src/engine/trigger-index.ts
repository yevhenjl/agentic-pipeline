// Trigger index (D18, ADR-0004, R8): per symbol a min-heap of active crossing-up alerts and a max-heap of
// active crossing-down alerts. Because every active up level lies above the last price and every down
// level below it, a tick pops from each top while the condition holds: no scan of the active alerts.
// Cancellation only marks the entry; a marked entry is dropped when it reaches the top.

import { parseScaled, SYMBOLS, type Alert } from '@alerts/contracts'
import { Heap } from './heap'

/** What the index needs of an alert; a full `Alert` fits. */
export type IndexedAlert = Pick<Alert, 'id' | 'symbol' | 'condition' | 'level' | 'createdAt'>

/** An indexed alert together with its owner, so a triggered alert finds its user's book. */
export type TrackedAlert = Alert & { readonly userId: string }

export interface TriggerIndexOptions {
  /** Called for every comparison (heap order and level against price); the complexity test counts them. */
  readonly onCompare?: () => void
}

interface Entry<A> {
  readonly alert: A
  readonly levelScaled: bigint
  cancelled: boolean
}

function byCreation<A extends IndexedAlert>(a: A, b: A): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1
  if (a.id === b.id) return 0
  return a.id < b.id ? -1 : 1
}

function byLevelAscending<A extends IndexedAlert>(a: Entry<A>, b: Entry<A>): number {
  if (a.levelScaled !== b.levelScaled) return a.levelScaled < b.levelScaled ? -1 : 1
  return byCreation(a.alert, b.alert)
}

function byLevelDescending<A extends IndexedAlert>(a: Entry<A>, b: Entry<A>): number {
  if (a.levelScaled !== b.levelScaled) return a.levelScaled > b.levelScaled ? -1 : 1
  return byCreation(a.alert, b.alert)
}

export class TriggerIndex<A extends IndexedAlert = IndexedAlert> {
  private readonly up = new Map<string, Heap<Entry<A>>>()
  private readonly down = new Map<string, Heap<Entry<A>>>()
  /** Entries still in a heap, by alert id; an entry leaves when it is popped. */
  private readonly entries = new Map<string, Entry<A>>()
  private readonly onCompare: () => void

  constructor(options: TriggerIndexOptions = {}) {
    this.onCompare = options.onCompare ?? (() => undefined)
    for (const symbol of SYMBOLS) {
      this.up.set(symbol, new Heap<Entry<A>>(byLevelAscending, this.onCompare))
      this.down.set(symbol, new Heap<Entry<A>>(byLevelDescending, this.onCompare))
    }
  }

  /** O(log n). */
  add(alert: A): void {
    const entry: Entry<A> = { alert, levelScaled: parseScaled(alert.level), cancelled: false }
    this.entries.set(alert.id, entry)
    this.heap(alert.condition === 'crossing_up' ? this.up : this.down, alert.symbol).push(entry)
  }

  /** O(1): marks the entry; it is discarded when it reaches the top of its heap. Unknown ids are ignored. */
  cancel(id: string): void {
    const entry = this.entries.get(id)
    if (entry !== undefined) entry.cancelled = true
  }

  /** The alerts this tick triggers, ordered by `createdAt` then `id` (FR-026). Each alert is returned once. */
  processTick(symbol: IndexedAlert['symbol'], priceScaled: bigint): A[] {
    const triggered: A[] = []
    this.drain(this.heap(this.up, symbol), (level) => level <= priceScaled, triggered)
    this.drain(this.heap(this.down, symbol), (level) => level >= priceScaled, triggered)
    return triggered.sort(byCreation)
  }

  private drain(heap: Heap<Entry<A>>, crossed: (level: bigint) => boolean, out: A[]): void {
    for (let top = heap.peek(); top !== undefined; top = heap.peek()) {
      if (!top.cancelled) {
        this.onCompare()
        if (!crossed(top.levelScaled)) return
      }
      heap.pop()
      this.entries.delete(top.alert.id)
      if (!top.cancelled) out.push(top.alert)
    }
  }

  private heap(heaps: Map<string, Heap<Entry<A>>>, symbol: string): Heap<Entry<A>> {
    const heap = heaps.get(symbol)
    if (heap === undefined) throw new Error(`Unknown symbol ${symbol}`)
    return heap
  }
}

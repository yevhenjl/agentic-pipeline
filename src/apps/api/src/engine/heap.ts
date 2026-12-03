// Array-backed binary heap (R8). `compare(a, b) < 0` means `a` comes out before `b`.
// Every call of `compare` is reported to `onCompare`, so the complexity of the trigger engine
// is proven by counting comparisons, not by timing (SC-002).

export class Heap<T> {
  private readonly items: T[] = []

  constructor(
    private readonly compare: (a: T, b: T) => number,
    private readonly onCompare: () => void = () => undefined,
  ) {}

  get size(): number {
    return this.items.length
  }

  peek(): T | undefined {
    return this.items[0]
  }

  /** O(log n). */
  push(item: T): void {
    this.items.push(item)
    this.siftUp(this.items.length - 1)
  }

  /**
   * O(log n). Bottom-up variant: the hole left at the root moves down along the smaller child
   * (one comparison per level), then the former last item sifts up from where the hole ended.
   */
  pop(): T | undefined {
    const top = this.items[0]
    const last = this.items.pop()
    if (last === undefined || this.items.length === 0) return top
    const n = this.items.length
    let hole = 0
    for (let child = 1; child < n; child = 2 * hole + 1) {
      if (child + 1 < n && this.less(child + 1, child)) child += 1
      this.items[hole] = this.at(child)
      hole = child
    }
    this.items[hole] = last
    this.siftUp(hole)
    return top
  }

  private at(i: number): T {
    const item = this.items[i]
    if (item === undefined) throw new Error(`Heap index ${i} out of range`)
    return item
  }

  private less(i: number, j: number): boolean {
    this.onCompare()
    return this.compare(this.at(i), this.at(j)) < 0
  }

  private siftUp(from: number): void {
    let i = from
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (!this.less(i, parent)) return
      const item = this.at(i)
      this.items[i] = this.at(parent)
      this.items[parent] = item
      i = parent
    }
  }
}

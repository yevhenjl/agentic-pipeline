// Binary heap stub (filled in by the next commit).

export class Heap<T> {
  constructor(
    private readonly compare: (a: T, b: T) => number,
    private readonly onCompare: () => void = () => undefined,
  ) {
    void this.compare
    void this.onCompare
  }

  get size(): number {
    return 0
  }

  peek(): T | undefined {
    return undefined
  }

  push(_item: T): void {}

  pop(): T | undefined {
    return undefined
  }
}

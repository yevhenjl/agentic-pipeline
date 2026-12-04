import { describe, expect, test } from 'bun:test'
import { Heap } from './heap'

const ascending = (a: number, b: number): number => a - b

function drain(heap: Heap<number>): number[] {
  const out: number[] = []
  for (let item = heap.pop(); item !== undefined; item = heap.pop()) out.push(item)
  return out
}

describe('Heap', () => {
  test('pops items in comparator order and reports its size', () => {
    const heap = new Heap<number>(ascending)
    for (const n of [5, 3, 9, 1, 7, 3, 8]) heap.push(n)
    expect(heap.size).toBe(7)
    expect(heap.peek()).toBe(1)
    expect(drain(heap)).toEqual([1, 3, 3, 5, 7, 8, 9])
    expect(heap.size).toBe(0)
  })

  test('an empty heap peeks and pops undefined', () => {
    const heap = new Heap<number>(ascending)
    expect(heap.peek()).toBeUndefined()
    expect(heap.pop()).toBeUndefined()
  })

  test('a reversed comparator gives a max-heap', () => {
    const heap = new Heap<number>((a, b) => b - a)
    for (const n of [2, 8, 4]) heap.push(n)
    expect(drain(heap)).toEqual([8, 4, 2])
  })

  test('every comparison is reported to onCompare', () => {
    let count = 0
    const heap = new Heap<number>(ascending, () => {
      count += 1
    })
    heap.push(3)
    expect(count).toBe(0)
    heap.push(2)
    expect(count).toBe(1)
    heap.push(1)
    expect(count).toBeGreaterThan(1)
  })
})

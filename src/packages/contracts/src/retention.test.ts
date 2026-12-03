import { describe, expect, test } from 'bun:test'
import { MAX_INACTIVE_ALERTS } from './formats'
import { retain, type RetainableAlert } from './retention'

function ms(n: number): string {
  return new Date(Date.UTC(2026, 11, 3, 10, 0, 0, 0) + n).toISOString()
}

function alert(id: string, status: RetainableAlert['status'], createdMs: number): RetainableAlert {
  return { id, status, createdAt: ms(createdMs) }
}

function inactive(count: number): RetainableAlert[] {
  return Array.from({ length: count }, (_, i) => alert(`id-${String(i).padStart(4, '0')}`, 'triggered', i))
}

describe('retain', () => {
  test('keeps everything up to the limit', () => {
    const input = inactive(MAX_INACTIVE_ALERTS)
    expect(retain(input)).toHaveLength(MAX_INACTIVE_ALERTS)
  })

  test('the 101st inactive alert evicts the oldest by createdAt', () => {
    const kept = retain(inactive(MAX_INACTIVE_ALERTS + 1))
    expect(kept).toHaveLength(MAX_INACTIVE_ALERTS)
    expect(kept.map((a) => a.id)).not.toContain('id-0000')
    expect(kept.map((a) => a.id)).toContain('id-0001')
    expect(kept.map((a) => a.id)).toContain('id-0100')
  })

  test('with equal createdAt the lower id is evicted first', () => {
    const input = Array.from({ length: MAX_INACTIVE_ALERTS + 1 }, (_, i) =>
      alert(`id-${String(i).padStart(4, '0')}`, 'cancelled', 5),
    )
    const kept = retain(input).map((a) => a.id)
    expect(kept).not.toContain('id-0000')
    expect(kept).toContain('id-0100')
  })

  test('active alerts are never evicted, however old', () => {
    const input = [alert('old-active', 'active', -1_000_000), ...inactive(MAX_INACTIVE_ALERTS + 5)]
    const kept = retain(input)
    expect(kept.map((a) => a.id)).toContain('old-active')
    expect(kept.filter((a) => a.status !== 'active')).toHaveLength(MAX_INACTIVE_ALERTS)
  })

  test('active alerts do not count against the inactive limit', () => {
    const actives = Array.from({ length: 20 }, (_, i) => alert(`act-${i}`, 'active', 1000 + i))
    const kept = retain([...actives, ...inactive(MAX_INACTIVE_ALERTS)])
    expect(kept).toHaveLength(120)
  })

  test('input order does not change the result', () => {
    const input = [alert('old-active', 'active', -5), ...inactive(MAX_INACTIVE_ALERTS + 3)]
    const forward = retain(input)
    const backward = retain([...input].reverse())
    const shuffled = retain([...input].sort((a, b) => (a.id < b.id ? 1 : -1)))
    expect(backward).toEqual(forward)
    expect(shuffled).toEqual(forward)
  })

  test('the result is ordered by createdAt desc, then id desc', () => {
    const kept = retain([
      alert('a', 'active', 1),
      alert('c', 'triggered', 2),
      alert('b', 'triggered', 2),
      alert('d', 'cancelled', 3),
    ])
    expect(kept.map((a) => a.id)).toEqual(['d', 'c', 'b', 'a'])
  })

  test('an empty list stays empty', () => {
    expect(retain([])).toEqual([])
  })

  test('does not modify its input', () => {
    const input = inactive(MAX_INACTIVE_ALERTS + 1)
    const copy = [...input]
    retain(input)
    expect(input).toEqual(copy)
  })
})

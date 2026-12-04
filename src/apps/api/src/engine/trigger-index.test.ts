import { describe, expect, test } from 'bun:test'
import { parseScaled } from '@alerts/contracts'
import { TriggerIndex, type IndexedAlert } from './trigger-index'

const scaled = parseScaled

let alertSeq = 0
function alert(
  condition: IndexedAlert['condition'],
  level: string,
  overrides: Partial<IndexedAlert> = {},
): IndexedAlert {
  alertSeq += 1
  return {
    id: `id-${String(alertSeq).padStart(6, '0')}`,
    symbol: 'BTCUSDT',
    condition,
    level,
    createdAt: `2026-12-03T10:00:00.${String(alertSeq % 1000).padStart(3, '0')}Z`,
    ...overrides,
  }
}

function ids(alerts: readonly IndexedAlert[]): string[] {
  return alerts.map((a) => a.id)
}

describe('TriggerIndex.processTick: crossing', () => {
  test('crossing_up triggers at a price above the level and not below it', () => {
    const index = new TriggerIndex()
    const up = alert('crossing_up', '100')
    index.add(up)
    expect(index.processTick('BTCUSDT', scaled('99.99999999'))).toEqual([])
    expect(ids(index.processTick('BTCUSDT', scaled('100.00000001')))).toEqual([up.id])
  })

  test('crossing_up triggers when the price touches the level exactly', () => {
    const index = new TriggerIndex()
    const up = alert('crossing_up', '100')
    index.add(up)
    expect(ids(index.processTick('BTCUSDT', scaled('100')))).toEqual([up.id])
  })

  test('crossing_down triggers at a price below the level and when it touches it, not above', () => {
    const index = new TriggerIndex()
    const touch = alert('crossing_down', '90')
    const below = alert('crossing_down', '95')
    index.add(touch)
    index.add(below)
    expect(index.processTick('BTCUSDT', scaled('95.00000001'))).toEqual([])
    expect(ids(index.processTick('BTCUSDT', scaled('95')))).toEqual([below.id])
    expect(ids(index.processTick('BTCUSDT', scaled('90')))).toEqual([touch.id])
  })

  test('a jump over several levels triggers every crossed alert on both sides', () => {
    const index = new TriggerIndex()
    const ups = [alert('crossing_up', '101'), alert('crossing_up', '102'), alert('crossing_up', '103'), alert('crossing_up', '110')]
    const downs = [alert('crossing_down', '99'), alert('crossing_down', '98'), alert('crossing_down', '50')]
    for (const a of [...ups, ...downs]) index.add(a)
    expect(new Set(ids(index.processTick('BTCUSDT', scaled('103'))))).toEqual(new Set(ids(ups.slice(0, 3))))
    expect(new Set(ids(index.processTick('BTCUSDT', scaled('98'))))).toEqual(new Set(ids(downs.slice(0, 2))))
  })

  test('heaps are per symbol: a tick of one symbol does not trigger another', () => {
    const index = new TriggerIndex()
    const eth = alert('crossing_up', '3600', { symbol: 'ETHUSDT' })
    index.add(eth)
    expect(index.processTick('BTCUSDT', scaled('999999'))).toEqual([])
    expect(ids(index.processTick('ETHUSDT', scaled('3600')))).toEqual([eth.id])
  })

  test('an alert is returned at most once', () => {
    const index = new TriggerIndex()
    const up = alert('crossing_up', '100')
    index.add(up)
    expect(ids(index.processTick('BTCUSDT', scaled('105')))).toEqual([up.id])
    expect(index.processTick('BTCUSDT', scaled('105'))).toEqual([])
    expect(index.processTick('BTCUSDT', scaled('200'))).toEqual([])
    index.cancel(up.id)
    expect(index.processTick('BTCUSDT', scaled('300'))).toEqual([])
  })
})

describe('TriggerIndex.processTick: order (FR-026)', () => {
  test('alerts triggered by one tick are ordered by createdAt, then id, on both sides', () => {
    const index = new TriggerIndex()
    const late = alert('crossing_up', '101', { id: 'aaaa', createdAt: '2026-12-03T10:00:02.000Z' })
    const early = alert('crossing_up', '103', { id: 'zzzz', createdAt: '2026-12-03T10:00:01.000Z' })
    const sameMsB = alert('crossing_up', '102', { id: 'bbbb', createdAt: '2026-12-03T10:00:01.000Z' })
    const sameMsA = alert('crossing_down', '99', { id: 'abab', createdAt: '2026-12-03T10:00:01.000Z' })
    for (const a of [late, early, sameMsB, sameMsA]) index.add(a)
    expect(ids(index.processTick('BTCUSDT', scaled('103')))).toEqual(['bbbb', 'zzzz', 'aaaa'])
    expect(ids(index.processTick('BTCUSDT', scaled('90')))).toEqual(['abab'])
  })

  test('alerts with equal levels are ordered by createdAt then id', () => {
    const index = new TriggerIndex()
    const second = alert('crossing_up', '100', { id: 'b', createdAt: '2026-12-03T10:00:00.002Z' })
    const first = alert('crossing_up', '100', { id: 'c', createdAt: '2026-12-03T10:00:00.001Z' })
    const third = alert('crossing_up', '100', { id: 'a', createdAt: '2026-12-03T10:00:00.002Z' })
    for (const a of [second, first, third]) index.add(a)
    expect(ids(index.processTick('BTCUSDT', scaled('100')))).toEqual(['c', 'a', 'b'])
  })
})

describe('TriggerIndex.cancel (lazy)', () => {
  test('a cancelled alert is never returned, even when the tick crosses its level', () => {
    const index = new TriggerIndex()
    const a = alert('crossing_up', '100')
    const b = alert('crossing_up', '101')
    index.add(a)
    index.add(b)
    index.cancel(a.id)
    expect(ids(index.processTick('BTCUSDT', scaled('105')))).toEqual([b.id])
  })

  test('a cancelled alert on top does not block the live ones behind it', () => {
    const index = new TriggerIndex()
    const near = alert('crossing_down', '99')
    const far = alert('crossing_down', '90')
    index.add(near)
    index.add(far)
    index.cancel(near.id)
    expect(index.processTick('BTCUSDT', scaled('95'))).toEqual([])
    expect(ids(index.processTick('BTCUSDT', scaled('90')))).toEqual([far.id])
  })

  test('cancelling an unknown id changes nothing', () => {
    const index = new TriggerIndex()
    const a = alert('crossing_up', '100')
    index.add(a)
    index.cancel('nope')
    expect(ids(index.processTick('BTCUSDT', scaled('100')))).toEqual([a.id])
  })
})

describe('TriggerIndex complexity (SC-002, T22)', () => {
  const N = 10_000
  const LOG_N = Math.ceil(Math.log2(N))

  function build(counter: { value: number }): TriggerIndex {
    const index = new TriggerIndex({
      onCompare: () => {
        counter.value += 1
      },
    })
    // Levels are inserted in a scrambled order: up above 100 000, down below 90 000.
    for (let i = 0; i < N; i += 1) {
      const j = (i * 7919) % N
      index.add(alert('crossing_up', String(100_000 + j)))
      index.add(alert('crossing_down', String(80_000 + j)))
    }
    return index
  }

  test('a tick that triggers nothing does O(1) comparisons with 10 000 active alerts per side', () => {
    const counter = { value: 0 }
    const index = build(counter)
    counter.value = 0
    expect(index.processTick('BTCUSDT', scaled('95000'))).toEqual([])
    expect(counter.value).toBeGreaterThan(0)
    expect(counter.value).toBeLessThanOrEqual(4)
  })

  test('a tick that triggers k does at most c * (log n + k) comparisons', () => {
    const C = 16
    for (const k of [1, 10, 100, 1000]) {
      const counter = { value: 0 }
      const index = build(counter)
      counter.value = 0
      const triggered = index.processTick('BTCUSDT', scaled(String(100_000 + k - 1)))
      expect(triggered).toHaveLength(k)
      expect(counter.value).toBeLessThanOrEqual(C * (LOG_N + k))
    }
  })

  test('the same bound holds on the crossing_down side', () => {
    const C = 16
    const counter = { value: 0 }
    const index = build(counter)
    counter.value = 0
    const k = 100
    expect(index.processTick('BTCUSDT', scaled(String(80_000 + N - k)))).toHaveLength(k)
    expect(counter.value).toBeLessThanOrEqual(C * (LOG_N + k))
  })

  test('insert costs O(log n) comparisons', () => {
    const counter = { value: 0 }
    const index = build(counter)
    counter.value = 0
    index.add(alert('crossing_up', '100000.5'))
    expect(counter.value).toBeLessThanOrEqual(LOG_N + 2)
  })
})

import { describe, expect, it } from 'vitest'
import { applySnapshot } from './book'
import { parseDecimal } from './decimal'
import type { PriceLevel } from './messages'
import { DEFAULT_STEP, GROUPING_STEPS, project, TOP_LEVELS } from './projection'

const D = (text: string): bigint => {
  const value = parseDecimal(text)
  if (value === null) {
    throw new Error(`bad test decimal ${text}`)
  }
  return value
}
const lvl = (price: string, size: string): PriceLevel => ({ price: D(price), size: D(size) })
const book = (bids: PriceLevel[], asks: PriceLevel[]) => applySnapshot({ type: 'snapshot', seq: 1, bids, asks })

const STEP_HALF = D('0.5')
const STEP_ONE = D('1')
const STEP_TEN = D('10')

describe('grouping steps', () => {
  it('offers 0.5, 1 and 10 with 0.5 as the default', () => {
    expect(GROUPING_STEPS.map((step) => step.label)).toEqual(['0.5', '1', '10'])
    expect(GROUPING_STEPS.map((step) => step.value)).toEqual([STEP_HALF, STEP_ONE, STEP_TEN])
    expect(DEFAULT_STEP).toBe(STEP_HALF)
    expect(TOP_LEVELS).toBe(15)
  })
})

describe('project: grouping', () => {
  const b = book(
    [lvl('100.7', '1'), lvl('100.5', '2'), lvl('100.2', '4'), lvl('99.9', '8')],
    [lvl('101.1', '1'), lvl('101.5', '2'), lvl('101.6', '4'), lvl('102', '8')],
  )

  it('floors bids and ceils asks to the step, summing sizes in one bucket', () => {
    const p = project(b, STEP_HALF)
    // bids: 100.7 -> 100.5 (1), 100.5 -> 100.5 (2), 100.2 -> 100 (4), 99.9 -> 99.5 (8)
    expect(p.bids.map((r) => [r.price, r.size])).toEqual([
      ['100.5', '3.0000'],
      ['100.0', '4.0000'],
      ['99.5', '8.0000'],
    ])
    // asks ascending: 101.1 -> 101.5 (1), 101.5 -> 101.5 (2), 101.6 -> 102 (4), 102 -> 102 (8)
    expect(p.asks.map((r) => [r.price, r.size]).reverse()).toEqual([
      ['101.5', '3.0000'],
      ['102.0', '12.0000'],
    ])
  })

  it('re-projects on step 1 and 10 without decimals in prices', () => {
    const one = project(b, STEP_ONE)
    expect(one.bids.map((r) => r.price)).toEqual(['100', '99'])
    expect(one.asks.map((r) => r.price).reverse()).toEqual(['102'])
    const ten = project(b, STEP_TEN)
    expect(ten.bids.map((r) => r.price)).toEqual(['100', '90'])
    expect(ten.asks.map((r) => r.price).reverse()).toEqual(['110'])
  })

  it('keeps exact multiples of the step in their own bucket', () => {
    const exact = book([lvl('100', '1')], [lvl('101', '1')])
    expect(project(exact, STEP_ONE).bids[0]?.price).toBe('100')
    expect(project(exact, STEP_ONE).asks[0]?.price).toBe('101')
  })

  it('uses the grouped price as the row key', () => {
    const p = project(b, STEP_HALF)
    expect(p.bids.map((r) => r.key)).toEqual([D('100.5').toString(), D('100').toString(), D('99.5').toString()])
  })
})

describe('project: top 15 and totals', () => {
  const many = (start: number, direction: 1 | -1, count: number): PriceLevel[] =>
    Array.from({ length: count }, (_, i) => lvl(String(start + direction * i), '1'))

  it('cuts each side to 15 grouped rows after grouping', () => {
    const b = book(many(1000, -1, 40), many(1001, 1, 40))
    const p = project(b, STEP_ONE)
    expect(p.bids).toHaveLength(15)
    expect(p.asks).toHaveLength(15)
    expect(p.bids[0]?.price).toBe('1,000')
    expect(p.bids[14]?.price).toBe('986')
    expect(p.asks[14]?.price).toBe('1,001') // best ask is last (bottom)
    expect(p.asks[0]?.price).toBe('1,015')
  })

  it('counts 15 grouped rows, not 15 raw levels', () => {
    const raw = Array.from({ length: 100 }, (_, i) => lvl((1000.5 - i * 0.5).toString(), '1'))
    const p = project(book(raw, [lvl('2000', '1')]), STEP_ONE)
    expect(p.bids).toHaveLength(15)
    expect(p.bids[0]?.size).toBe('2.0000')
  })

  it('accumulates Total from the best price outward on both sides', () => {
    const b = book(
      [lvl('100', '1'), lvl('99', '2'), lvl('98', '3')],
      [lvl('101', '0.5'), lvl('102', '1.5'), lvl('103', '2')],
    )
    const p = project(b, STEP_ONE)
    expect(p.bids.map((r) => r.total)).toEqual(['1.0000', '3.0000', '6.0000'])
    // asks are displayed with the best ask at the bottom; Total accumulates upward from the best ask
    expect(p.asks.map((r) => r.price)).toEqual(['103', '102', '101'])
    expect(p.asks.map((r) => r.total)).toEqual(['4.0000', '2.0000', '0.5000'])
  })

  it('scales bars by one shared maximum: the larger of the two last-row Totals', () => {
    const b = book([lvl('100', '1'), lvl('99', '1')], [lvl('101', '2'), lvl('102', '6')])
    const p = project(b, STEP_ONE)
    // bid last total 2, ask last total 8 -> scale 8
    expect(p.bids.map((r) => r.barPercent)).toEqual([12.5, 25])
    expect(p.asks.map((r) => r.barPercent)).toEqual([100, 25])
  })

  it('uses the last row Total as the scale when a side has fewer than 15 rows', () => {
    const b = book([lvl('100', '4')], [lvl('101', '2')])
    const p = project(b, STEP_ONE)
    expect(p.bids[0]?.barPercent).toBe(100)
    expect(p.asks[0]?.barPercent).toBe(50)
  })

  it('shows bars on the other side when one side is empty, and none when both are empty', () => {
    const onlyBids = project(book([lvl('100', '4')], []), STEP_ONE)
    expect(onlyBids.asks).toEqual([])
    expect(onlyBids.bids[0]?.barPercent).toBe(100)
    const empty = project(book([], []), STEP_ONE)
    expect(empty.bids).toEqual([])
    expect(empty.asks).toEqual([])
  })
})

describe('project: spread and mid', () => {
  it('computes them from the ungrouped best bid and best ask, not the grouped ones', () => {
    const b = book([lvl('97000', '1')], [lvl('97000.5', '1')])
    const p = project(b, STEP_TEN)
    expect(p.spread).toBe('0.5')
    expect(p.mid).toBe('97,000.25')
    expect(p.bids[0]?.price).toBe('97,000')
    expect(p.asks[0]?.price).toBe('97,010')
  })

  it('is exact when the sum of best prices is odd at the smallest unit', () => {
    const b = book([lvl('100.00000001', '1')], [lvl('100.00000002', '1')])
    const p = project(b, STEP_ONE)
    expect(p.mid).toBe('100.000000015')
    expect(p.spread).toBe('0.00000001')
  })

  it('pads to at least the grouping step decimals', () => {
    const b = book([lvl('100', '1')], [lvl('102', '1')])
    expect(project(b, STEP_HALF).mid).toBe('101.0')
    expect(project(b, STEP_HALF).spread).toBe('2.0')
    expect(project(b, STEP_ONE).mid).toBe('101')
    expect(project(b, STEP_ONE).spread).toBe('2')
  })

  it('shows spread percent of mid with 4 decimals', () => {
    const b = book([lvl('97000.5', '1')], [lvl('97001', '1')])
    const p = project(b, STEP_HALF)
    expect(p.mid).toBe('97,000.75')
    expect(p.spread).toBe('0.5')
    expect(p.spreadPercent).toBe('0.0005')
  })

  it('rounds the spread percent half up', () => {
    // spread 1, mid 1000.5 -> 0.09995002...% -> 0.1000
    expect(project(book([lvl('1000', '1')], [lvl('1001', '1')]), STEP_ONE).spreadPercent).toBe('0.1000')
    // exactly 0.00005%: spread 1, mid 2,000,000 -> rounds up to 0.0001
    expect(project(book([lvl('1999999.5', '1')], [lvl('2000000.5', '1')]), STEP_ONE).spreadPercent).toBe('0.0001')
    // just below the boundary: spread 1, mid 2,000,001 -> 0.00004999...% -> 0.0000
    expect(project(book([lvl('2000000.5', '1')], [lvl('2000001.5', '1')]), STEP_ONE).spreadPercent).toBe('0.0000')
  })

  it('shows null values when either side is empty', () => {
    for (const b of [book([], [lvl('1', '1')]), book([lvl('1', '1')], []), book([], [])]) {
      const p = project(b, STEP_ONE)
      expect(p.spread).toBeNull()
      expect(p.spreadPercent).toBeNull()
      expect(p.mid).toBeNull()
    }
  })
})

describe('project: size and Total formatting', () => {
  it('rounds half up to 4 decimals for display only', () => {
    const b = book([lvl('100', '0.00004'), lvl('99', '0.00005')], [lvl('101', '1.23456')])
    const p = project(b, STEP_ONE)
    expect(p.bids.map((r) => r.size)).toEqual(['0.0000', '0.0001'])
    expect(p.bids.map((r) => r.total)).toEqual(['0.0000', '0.0001']) // 0.00004 / 0.00009
    expect(p.asks[0]?.size).toBe('1.2346')
  })

  it('uses comma thousands separators in prices only', () => {
    const b = book([lvl('1234567', '1234.5')], [lvl('1234568', '1')])
    const p = project(b, STEP_ONE)
    expect(p.bids[0]?.price).toBe('1,234,567')
    expect(p.bids[0]?.size).toBe('1234.5000')
  })
})

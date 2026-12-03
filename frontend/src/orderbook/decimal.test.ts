import { describe, expect, it } from 'vitest'
import {
  ceilToStep,
  floorToStep,
  formatExact,
  formatFixed,
  parseDecimal,
  SCALE,
  UNIT,
} from './decimal'

const STEP_HALF = 50_000_000n
const STEP_ONE = 100_000_000n
const STEP_TEN = 1_000_000_000n

describe('parseDecimal', () => {
  it('parses an integer string to a value scaled by 10^8', () => {
    expect(SCALE).toBe(8)
    expect(UNIT).toBe(100_000_000n)
    expect(parseDecimal('97000')).toBe(9_700_000_000_000n)
    expect(parseDecimal('0')).toBe(0n)
  })

  it('parses up to 8 decimals exactly', () => {
    expect(parseDecimal('97000.5')).toBe(9_700_050_000_000n)
    expect(parseDecimal('0.00000001')).toBe(1n)
    expect(parseDecimal('0.1')).toBe(10_000_000n)
  })

  it('stays exact for values far beyond the safe number range', () => {
    expect(parseDecimal('123456789012345.12345678')).toBe(12_345_678_901_234_512_345_678n)
  })

  it.each(['0.000000001', '01', '-1', '1e3', ' 1', '1 ', '', '.5', '1.', '1.2.3', '0x10', '+1', '1,5', 'abc'])(
    'rejects %j',
    (text) => {
      expect(parseDecimal(text)).toBeNull()
    },
  )

  it('accepts zero with trailing decimals', () => {
    expect(parseDecimal('0.000')).toBe(0n)
  })
})

describe('formatFixed', () => {
  it('formats with the given number of decimals', () => {
    expect(formatFixed(9_700_050_000_000n, 8, 1, false)).toBe('97000.5')
    expect(formatFixed(9_700_000_000_000n, 8, 0, false)).toBe('97000')
    expect(formatFixed(9_700_000_000_000n, 8, 2, false)).toBe('97000.00')
  })

  it('rounds half up for display', () => {
    expect(formatFixed(4_000n, 8, 4, false)).toBe('0.0000') // 0.00004
    expect(formatFixed(5_000n, 8, 4, false)).toBe('0.0001') // 0.00005
    expect(formatFixed(14_999_999n, 8, 1, false)).toBe('0.1')
    expect(formatFixed(15_000_000n, 8, 1, false)).toBe('0.2')
  })

  it('carries rounding into the integer part', () => {
    expect(formatFixed(99_995_000n, 8, 3, false)).toBe('1.000')
  })

  it('adds a fixed comma thousands separator when asked', () => {
    expect(formatFixed(9_700_050_000_000n, 8, 1, true)).toBe('97,000.5')
    expect(formatFixed(100_000_000_000_000n, 8, 0, true)).toBe('1,000,000')
    expect(formatFixed(99_900_000_000n, 8, 0, true)).toBe('999')
  })

  it('works on other scales', () => {
    expect(formatFixed(5n, 4, 4, false)).toBe('0.0005')
  })
})

describe('formatExact', () => {
  it('drops trailing zeros down to the minimum decimals', () => {
    expect(formatExact(50_000_000n, 8, 1, false)).toBe('0.5')
    expect(formatExact(100_000_000n, 8, 1, false)).toBe('1.0')
    expect(formatExact(100_000_000n, 8, 0, false)).toBe('1')
    expect(formatExact(1n, 8, 1, false)).toBe('0.00000001')
  })

  it('formats a mid price on the 10^-9 scale exactly', () => {
    // (97000.0 + 97001.5) / 2 = 97000.75 -> 97000750000000 at 10^-9 scale
    expect(formatExact(97_000_750_000_000n, 9, 1, true)).toBe('97,000.75')
  })
})

describe('floorToStep / ceilToStep', () => {
  it('leaves exact multiples unchanged', () => {
    for (const step of [STEP_HALF, STEP_ONE, STEP_TEN]) {
      const price = step * 9700n
      expect(floorToStep(price, step)).toBe(price)
      expect(ceilToStep(price, step)).toBe(price)
    }
  })

  it('floors just above a multiple and ceils just below the next one', () => {
    const price = parseDecimal('97000.5')
    expect(price).not.toBeNull()
    const p = price ?? 0n
    expect(floorToStep(p + 1n, STEP_HALF)).toBe(p)
    expect(ceilToStep(p + 1n, STEP_HALF)).toBe(p + STEP_HALF)
    expect(floorToStep(p - 1n, STEP_HALF)).toBe(p - STEP_HALF)
    expect(ceilToStep(p - 1n, STEP_HALF)).toBe(p)
  })

  it('groups on steps 1 and 10', () => {
    const p = parseDecimal('97004.99999999') ?? 0n
    expect(floorToStep(p, STEP_ONE)).toBe(parseDecimal('97004') ?? 0n)
    expect(ceilToStep(p, STEP_ONE)).toBe(parseDecimal('97005') ?? 0n)
    expect(floorToStep(p, STEP_TEN)).toBe(parseDecimal('97000') ?? 0n)
    expect(ceilToStep(p, STEP_TEN)).toBe(parseDecimal('97010') ?? 0n)
  })
})

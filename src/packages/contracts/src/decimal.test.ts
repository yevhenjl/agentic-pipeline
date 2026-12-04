import { describe, expect, test } from 'bun:test'
import { compareScaled, formatScaled, parseScaled } from './decimal'

describe('parseScaled', () => {
  test.each([
    ['0', 0n],
    ['1', 100_000_000n],
    ['97000', 9_700_000_000_000n],
    ['0.00000001', 1n],
    ['0.5', 50_000_000n],
    ['100000.50', 10_000_050_000_000n],
    ['999999999999.99999999', 99_999_999_999_999_999_999n],
  ])('parses %s exactly', (text, expected) => {
    expect(parseScaled(text)).toBe(expected)
  })
})

describe('formatScaled', () => {
  test.each([
    [0n, '0'],
    [1n, '0.00000001'],
    [100_000_000n, '1'],
    [10_000_050_000_000n, '100000.5'],
    [10_000_000_000_000n, '100000'],
    [99_999_999_999_999_999_999n, '999999999999.99999999'],
    [123_456_789n, '1.23456789'],
    [120_000_000n, '1.2'],
  ])('formats %p canonically as %s', (scaled, expected) => {
    expect(formatScaled(scaled)).toBe(expected)
  })

  test('canonicalises "100000.50" to "100000.5" and "100000.00" to "100000"', () => {
    expect(formatScaled(parseScaled('100000.50'))).toBe('100000.5')
    expect(formatScaled(parseScaled('100000.00'))).toBe('100000')
  })

  test('round trips every boundary string that is already canonical', () => {
    for (const text of ['0.00000001', '999999999999.99999999', '97000.12', '3500']) {
      expect(formatScaled(parseScaled(text))).toBe(text)
    }
  })
})

describe('compareScaled', () => {
  test('orders smaller, equal and larger values', () => {
    expect(compareScaled(parseScaled('97000'), parseScaled('97000.00000001'))).toBe(-1)
    expect(compareScaled(parseScaled('97000.0'), parseScaled('97000'))).toBe(0)
    expect(compareScaled(parseScaled('97000.00000001'), parseScaled('97000'))).toBe(1)
  })

  test('differences below binary float precision still compare exactly', () => {
    expect(compareScaled(parseScaled('999999999999.99999999'), parseScaled('999999999999.99999998'))).toBe(1)
  })
})

describe('no binary floats', () => {
  test('the module source does not use number arithmetic on values', async () => {
    const source = await Bun.file(new URL('./decimal.ts', import.meta.url)).text()
    expect(source).not.toMatch(/parseFloat|Number\(|Math\./)
  })
})

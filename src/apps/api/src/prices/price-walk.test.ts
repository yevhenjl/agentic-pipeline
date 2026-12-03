import { describe, expect, test } from 'bun:test'
import { formatScaled, parseScaled } from '@alerts/contracts'
import { mulberry32 } from './mulberry32'
import { PriceWalk } from './price-walk'

/** A random source whose next factor is the integer `u` in [-5000, 5000] (units of 0.00001 %). */
function factor(...us: number[]): () => number {
  let i = 0
  return () => {
    const u = us[i % us.length] ?? 0
    i += 1
    return (u + 5000 + 0.5) / 10001
  }
}

function walk(start: string, random: () => number): PriceWalk {
  return new PriceWalk(parseScaled(start), random)
}

const CENT = 1_000_000n

describe('mulberry32', () => {
  test('the same seed gives the same sequence in [0, 1)', () => {
    const a = mulberry32(42)
    const b = mulberry32(42)
    const first = Array.from({ length: 50 }, () => a())
    expect(first).toEqual(Array.from({ length: 50 }, () => b()))
    expect(first.every((x) => x >= 0 && x < 1)).toBe(true)
    expect(new Set(first).size).toBeGreaterThan(45)
  })

  test('different seeds give different sequences', () => {
    expect(mulberry32(1)()).not.toBe(mulberry32(2)())
  })
})

describe('PriceWalk', () => {
  test('BTC first step moves at most 48.50 either way', () => {
    expect(formatScaled(walk('97000', factor(-5000)).step())).toBe('96951.5')
    expect(formatScaled(walk('97000', factor(5000)).step())).toBe('97048.5')
  })

  test('a zero factor keeps the price', () => {
    expect(formatScaled(walk('3500', factor(0)).step())).toBe('3500')
  })

  test('the result is rounded to 0.01: x.xx5 goes to the even cent, both ways (up)', () => {
    // 97000 * (1 + 50 / 10^7) = 97000.485 -> 97000.48 (8 is even)
    expect(formatScaled(walk('97000', factor(50)).step())).toBe('97000.48')
    // 97000 * (1 + 150 / 10^7) = 97001.455 -> 97001.46 (6 is even)
    expect(formatScaled(walk('97000', factor(150)).step())).toBe('97001.46')
  })

  test('the result is rounded to 0.01: x.xx5 goes to the even cent, both ways (down)', () => {
    // 97000 * (1 - 50 / 10^7) = 96999.515 -> 96999.52
    expect(formatScaled(walk('97000', factor(-50)).step())).toBe('96999.52')
    // 97000 * (1 - 150 / 10^7) = 96998.545 -> 96998.54
    expect(formatScaled(walk('97000', factor(-150)).step())).toBe('96998.54')
  })

  test('a value just off the tie rounds to the nearer cent', () => {
    // 180 * (1 + 4999 / 10^7) = 180.0899820 -> 180.09
    expect(formatScaled(walk('180', factor(4999)).step())).toBe('180.09')
  })

  test('each step stays within 0.05 % of the previous price, on a 0.01 grid, over many steps', () => {
    const w = walk('97000', mulberry32(7))
    let previous = parseScaled('97000')
    for (let i = 0; i < 2000; i += 1) {
      const next = w.step()
      expect(next % CENT).toBe(0n)
      expect(next > 0n).toBe(true)
      const diff = next > previous ? next - previous : previous - next
      // |diff| <= previous * 0.0005, plus half a cent of rounding
      expect(diff * 10_000n <= previous * 5n + CENT * 5_000n).toBe(true)
      previous = next
    }
  })

  test('the same seed gives the same sequence', () => {
    const a = walk('3500', mulberry32(99))
    const b = walk('3500', mulberry32(99))
    const c = walk('3500', mulberry32(100))
    const seqA = Array.from({ length: 100 }, () => a.step())
    expect(Array.from({ length: 100 }, () => b.step())).toEqual(seqA)
    expect(Array.from({ length: 100 }, () => c.step())).not.toEqual(seqA)
  })

  test('steps compound: each step starts from the previous result', () => {
    const w = walk('97000', factor(5000))
    expect(formatScaled(w.step())).toBe('97048.5')
    // 97048.5 * (1 + 0.0005) = 97097.02425 -> 97097.02
    expect(formatScaled(w.step())).toBe('97097.02')
  })
})

import { describe, expect, it } from 'vitest'
import { backoffDelay } from './backoff'

describe('backoffDelay', () => {
  it('doubles from 500 ms and caps at 10000 ms with a fixed jitter source', () => {
    const delays = [0, 1, 2, 3, 4, 5, 6].map((attempt) => backoffDelay(attempt, () => 0.5))
    expect(delays).toEqual([500, 1000, 2000, 4000, 8000, 10000, 10000])
  })

  it('applies jitter 0.8 to 1.2, also after the cap', () => {
    expect(backoffDelay(0, () => 0)).toBeCloseTo(400, 6)
    expect(backoffDelay(0, () => 1)).toBeCloseTo(600, 6)
    expect(backoffDelay(9, () => 0)).toBeCloseTo(8000, 6)
    expect(backoffDelay(9, () => 1)).toBeCloseTo(12000, 6)
  })
})

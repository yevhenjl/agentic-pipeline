// Deterministic stand-ins for the injected dependencies (clock, ids).

import type { Clock } from '../../src/common/clock'

export interface FakeClock extends Clock {
  set(ms: number): void
  advance(ms: number): void
}

export function fakeClock(startMs = Date.parse('2026-12-03T10:00:00.000Z')): FakeClock {
  let current = startMs
  return {
    now: () => current,
    set(ms) {
      current = ms
    },
    advance(ms) {
      current += ms
    },
  }
}

/** The error a promise rejects with; fails when it resolves. (`expect(...).rejects` returns no promise to await.) */
export async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return error
  }
  throw new Error('expected the promise to be rejected')
}

/** A UUID v4 string that grows with `n`, so "id descending" is predictable in tests. */
export function uuid(n: number): string {
  return `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
}

/** UUID v4 strings that grow with every call. */
export function sequentialIds(): () => string {
  let n = 0
  return () => {
    n += 1
    return uuid(n)
  }
}

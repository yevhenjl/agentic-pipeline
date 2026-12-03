export const BACKOFF_BASE_MS = 500
export const BACKOFF_CAP_MS = 10_000

/**
 * Reconnect delay: `min(10000, 500 × 2^attempt) × (0.8 + 0.4 × random())` ms, so it stays within
 * ±20 % of the exponential step; `random` is an injected source in [0, 1).
 */
export function backoffDelay(attempt: number, random: () => number): number {
  return Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** attempt) * (0.8 + 0.4 * random())
}

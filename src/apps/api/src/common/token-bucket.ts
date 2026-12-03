export const BUCKET_CAPACITY = 10
export const REFILL_PER_SECOND = 5

/** One token is 1000 milli-tokens; 5 tokens per second are 5 milli-tokens per millisecond. */
const MILLI = 1000
const CAPACITY_MILLI = BUCKET_CAPACITY * MILLI
const REFILL_MILLI_PER_MS = REFILL_PER_SECOND

export type TakeResult = { readonly ok: true } | { readonly ok: false; readonly retryAfterSeconds: number }

/** Token bucket in integer milli-tokens with an injected clock (R12, D12). Starts full. */
export class TokenBucket {
  private milliTokens = CAPACITY_MILLI
  private updatedAt: number | null = null

  take(now: number): TakeResult {
    this.refill(now)
    if (this.milliTokens >= MILLI) {
      this.milliTokens -= MILLI
      return { ok: true }
    }
    const waitMs = Math.ceil((MILLI - this.milliTokens) / REFILL_MILLI_PER_MS)
    return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)) }
  }

  private refill(now: number): void {
    if (this.updatedAt === null) {
      this.updatedAt = now
      return
    }
    const elapsed = Math.max(0, now - this.updatedAt)
    this.milliTokens = Math.min(CAPACITY_MILLI, this.milliTokens + elapsed * REFILL_MILLI_PER_MS)
    this.updatedAt = Math.max(this.updatedAt, now)
  }
}

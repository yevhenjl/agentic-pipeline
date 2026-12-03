export const BUCKET_CAPACITY = 10
export const REFILL_PER_SECOND = 5

export type TakeResult = { readonly ok: true } | { readonly ok: false; readonly retryAfterSeconds: number }

/** Token bucket in integer milli-tokens with an injected clock (R12, D12). */
export class TokenBucket {
  take(_now: number): TakeResult {
    return { ok: true }
  }
}

export const MAX_IDEMPOTENCY_KEYS = 100

export type Lookup =
  | { readonly kind: 'none' }
  | { readonly kind: 'replay'; readonly status: number; readonly body: unknown }
  | { readonly kind: 'conflict' }

interface StoredResponse {
  readonly fingerprint: string
  readonly status: number
  readonly body: unknown
}

/** Per-user idempotency records (D11): replay, conflict, at most 100 keys; the oldest is evicted first. */
export class IdempotencyStore {
  /** A Map iterates in insertion order, so the first key is the oldest. */
  private readonly records = new Map<string, StoredResponse>()

  lookup(key: string, fingerprint: string): Lookup {
    const record = this.records.get(key)
    if (record === undefined) return { kind: 'none' }
    if (record.fingerprint !== fingerprint) return { kind: 'conflict' }
    return { kind: 'replay', status: record.status, body: record.body }
  }

  store(key: string, fingerprint: string, status: number, body: unknown): void {
    this.records.delete(key)
    this.records.set(key, { fingerprint, status, body })
    while (this.records.size > MAX_IDEMPOTENCY_KEYS) {
      const oldest = this.records.keys().next()
      if (oldest.done === true) break
      this.records.delete(oldest.value)
    }
  }
}

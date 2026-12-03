/** Same contract as `crypto.getRandomValues` on a `Uint8Array`. */
export type FillRandom = (bytes: Uint8Array) => Uint8Array

/** 16 random bytes as 32 lowercase hex characters (FR-044, R13). */
export function newIdempotencyKey(fill: FillRandom = (bytes) => crypto.getRandomValues(bytes)): string {
  const bytes = fill(new Uint8Array(16))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export type IdempotencyKeyPolicy = {
  current(): string
  /** Any form field changed: the next request is a different request. */
  fieldChanged(): void
  /** `status` is the HTTP status of the answer, or `null` when there was none (timeout, network error). */
  afterRequest(status: number | null): void
}

/** FR-044: new key after any field change and after a final answer (2xx/4xx); same key after 5xx or no answer. */
export function createIdempotencyKeyPolicy(generate: () => string): IdempotencyKeyPolicy {
  let key = generate()
  return {
    current: () => key,
    fieldChanged: () => {
      key = generate()
    },
    afterRequest: (status) => {
      if (status !== null && status < 500) key = generate()
    },
  }
}

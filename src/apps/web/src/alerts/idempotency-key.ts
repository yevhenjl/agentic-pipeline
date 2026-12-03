export type FillRandom = (bytes: Uint8Array) => Uint8Array

export function newIdempotencyKey(_fill?: FillRandom): string {
  return ''
}

export type IdempotencyKeyPolicy = {
  current(): string
  fieldChanged(): void
  /** `status` is the HTTP status of the answer, or `null` when there was none (timeout, network error). */
  afterRequest(status: number | null): void
}

export function createIdempotencyKeyPolicy(generate: () => string): IdempotencyKeyPolicy {
  const key = generate()
  return { current: () => key, fieldChanged: () => undefined, afterRequest: () => undefined }
}

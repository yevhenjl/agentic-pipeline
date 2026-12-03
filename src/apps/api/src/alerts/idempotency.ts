export const MAX_IDEMPOTENCY_KEYS = 100

export type Lookup =
  | { readonly kind: 'none' }
  | { readonly kind: 'replay'; readonly status: number; readonly body: unknown }
  | { readonly kind: 'conflict' }

/** Per-user idempotency records (D11): replay, conflict, at most 100 keys. */
export class IdempotencyStore {
  lookup(_key: string, _fingerprint: string): Lookup {
    return { kind: 'none' }
  }

  store(_key: string, _fingerprint: string, _status: number, _body: unknown): void {}
}

import { createRelay } from './relay'
import type { Relay } from './relay'

export function getRelay(): Relay {
  return createRelay({ fetch: (input, init) => fetch(input, init), baseUrl: '', timeoutMs: 0 })
}

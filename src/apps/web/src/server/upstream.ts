import { createRelay } from './relay'
import type { Relay } from './relay'

export const DEFAULT_ALERTS_API_URL = 'http://127.0.0.1:4000'
/** FR-035: no upstream response headers within 5 s. */
export const UPSTREAM_TIMEOUT_MS = 5000

/** Built per request so `ALERTS_API_URL` is read at run time, not frozen at build time (FR-001). */
export function getRelay(): Relay {
  const configured = process.env['ALERTS_API_URL']
  return createRelay({
    fetch: (input, init) => fetch(input, init),
    baseUrl: configured !== undefined && configured !== '' ? configured : DEFAULT_ALERTS_API_URL,
    timeoutMs: UPSTREAM_TIMEOUT_MS,
  })
}

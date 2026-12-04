import type { AlertListResponse } from '@alerts/contracts'
import { createRelay } from './relay'
import type { Relay } from './relay'
import { fetchSnapshot } from './snapshot'

export const DEFAULT_ALERTS_API_URL = 'http://127.0.0.1:4000'
/** FR-035, FR-037: no upstream answer within 5 s. */
export const UPSTREAM_TIMEOUT_MS = 5000

/** Read per request so `ALERTS_API_URL` is taken at run time, not frozen at build time (FR-001). */
function alertsApiUrl(): string {
  const configured = process.env['ALERTS_API_URL']
  return configured !== undefined && configured !== '' ? configured : DEFAULT_ALERTS_API_URL
}

export function getRelay(): Relay {
  return createRelay({
    fetch: (input, init) => fetch(input, init),
    baseUrl: alertsApiUrl(),
    timeoutMs: UPSTREAM_TIMEOUT_MS,
  })
}

/** The initial list for the page's user, or `null` when the alerts API cannot give it (FR-037). */
export function loadSnapshot(uid: string): Promise<AlertListResponse | null> {
  return fetchSnapshot(uid, {
    fetch: (input, init) => fetch(input, init),
    baseUrl: alertsApiUrl(),
    timeoutMs: UPSTREAM_TIMEOUT_MS,
  })
}

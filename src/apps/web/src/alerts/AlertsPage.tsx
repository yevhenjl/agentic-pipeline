import type { AlertListResponse } from '@alerts/contracts'
import type { FillRandom } from './idempotency-key'

export type Timers = {
  setTimeout(callback: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

/** Everything the page takes from the outside, so tests can replace it (R10). */
export type PageDeps = {
  fetch: (input: string, init: RequestInit) => Promise<Response>
  fill: FillRandom
  clock: () => number
  timers: Timers
  /** IANA zone for times; the browser's zone when omitted. */
  zone?: string
}

export type AlertsPageProps = {
  initial: AlertListResponse | null
  uid: string
  deps?: Partial<PageDeps>
}

/** The alerts page. */
export function AlertsPage(_props: AlertsPageProps) {
  return (
    <main>
      <h1>Price alerts</h1>
    </main>
  )
}

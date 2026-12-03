import type { AlertListResponse } from '@alerts/contracts'

/** Text chunks of an open stream; `done` when the server ended it. Rejects when the connection breaks. */
export type StreamReader = { read(): Promise<{ done: true } | { done: false; text: string }> }

/** The two requests of the sync (D31, D32); both end when `signal` aborts. */
export type Transport = {
  /** `GET /api/alerts`; rejects on a network error, a non-200 answer or an invalid body. */
  fetchSnapshot(signal: AbortSignal): Promise<AlertListResponse>
  /** `GET /api/alerts/stream` with `Last-Event-ID`; rejects unless the answer is a 200 with a body. */
  openStream(lastEventId: string, signal: AbortSignal): Promise<StreamReader>
}

export function createFetchTransport(
  _fetcher: (input: string, init: RequestInit) => Promise<Response>,
): Transport {
  return {
    fetchSnapshot: () => Promise.reject(new Error('not implemented')),
    openStream: () => Promise.reject(new Error('not implemented')),
  }
}

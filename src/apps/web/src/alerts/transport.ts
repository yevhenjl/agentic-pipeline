import type { AlertListResponse } from '@alerts/contracts'
import { parseSnapshot } from './stream-events'

/** Text chunks of an open stream; `done` when the server ended it. Rejects when the connection breaks. */
export type StreamReader = { read(): Promise<{ done: true } | { done: false; text: string }> }

/** The two requests of the sync (D31, D32); both end when `signal` aborts. */
export type Transport = {
  /** `GET /api/alerts`; rejects on a network error, a non-200 answer or an invalid body. */
  fetchSnapshot(signal: AbortSignal): Promise<AlertListResponse>
  /** `GET /api/alerts/stream` with `Last-Event-ID`; rejects unless the answer is a 200 with a body. */
  openStream(lastEventId: string, signal: AbortSignal): Promise<StreamReader>
}

type Fetcher = (input: string, init: RequestInit) => Promise<Response>

/** Our own reader over `fetch`, not the browser's `EventSource`, so `Last-Event-ID` is sent on every connect (FR-039). */
export function createFetchTransport(fetcher: Fetcher): Transport {
  return {
    async fetchSnapshot(signal) {
      const response = await fetcher('/api/alerts', { method: 'GET', cache: 'no-store', signal })
      if (response.status !== 200) {
        void response.body?.cancel()
        throw new Error(`snapshot answered ${String(response.status)}`)
      }
      const snapshot = parseSnapshot(await response.json())
      if (snapshot === null) throw new Error('invalid snapshot')
      return snapshot
    },

    async openStream(lastEventId, signal) {
      const response = await fetcher('/api/alerts/stream', {
        method: 'GET',
        cache: 'no-store',
        headers: { accept: 'text/event-stream', 'last-event-id': lastEventId },
        signal,
      })
      if (response.status !== 200 || response.body === null) {
        void response.body?.cancel()
        throw new Error(`stream answered ${String(response.status)}`)
      }
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      return {
        async read() {
          const chunk = await reader.read()
          if (chunk.done) return { done: true }
          return { done: false, text: decoder.decode(chunk.value, { stream: true }) }
        },
      }
    },
  }
}

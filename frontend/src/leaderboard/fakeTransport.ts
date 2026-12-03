import type { FeedHandlers, LeaderboardTransport } from './transport'

/** In-memory transport for tests: the test decides when the socket opens and what arrives. */
export class FakeTransport implements LeaderboardTransport {
  handlers: FeedHandlers[] = []
  connectCalls = 0
  closeCalls = 0
  snapshotRequests: { resolve: (raw: string) => void; reject: (error: Error) => void }[] = []

  connect(): void {
    this.connectCalls += 1
  }

  close(): void {
    this.closeCalls += 1
  }

  subscribe(handlers: FeedHandlers): () => void {
    this.handlers.push(handlers)
    return () => {
      this.handlers = this.handlers.filter((h) => h !== handlers)
    }
  }

  fetchSnapshot(): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      this.snapshotRequests.push({ resolve, reject })
    })
  }

  open(): void {
    this.handlers.forEach((h) => {
      h.onOpen()
    })
  }

  send(raw: string): void {
    this.handlers.forEach((h) => {
      h.onMessage(raw)
    })
  }

  /** The server side closes the connection (or it fails). */
  drop(): void {
    this.handlers.forEach((h) => {
      h.onClose()
    })
  }
}

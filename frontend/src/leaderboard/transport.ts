export interface FeedHandlers {
  /** The connection is open; the feed starts. */
  onOpen(): void
  /** One raw message, as a socket delivers it. */
  onMessage(raw: string): void
  /** The connection was closed or failed on the other side (not by `close()`). */
  onClose(): void
}

/** A WebSocket feed plus a REST snapshot endpoint, injectable so tests need no network. */
export interface LeaderboardTransport {
  /** Starts opening a connection; `onOpen` fires when it is ready. */
  connect(): void
  /** Closes the connection from the client side; no `onClose` notification. `connect()` may be called again. */
  close(): void
  /** Registers handlers; returns an unsubscribe function. */
  subscribe(handlers: FeedHandlers): () => void
  /** Resolves with the raw REST snapshot body. */
  fetchSnapshot(): Promise<string>
}

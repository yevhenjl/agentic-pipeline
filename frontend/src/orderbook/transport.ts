/** Timers and the clock are injected so tests need no real waits (CODING_STANDARDS). */
export type TimerHandle = ReturnType<typeof setTimeout>

export interface Scheduler {
  setTimeout(callback: () => void, ms: number): TimerHandle
  clearTimeout(handle: TimerHandle): void
  now(): number
}

export const realScheduler: Scheduler = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => {
    clearTimeout(handle)
  },
  now: () => Date.now(),
}

export interface FeedHandlers {
  /** The connection is open; the delta stream starts. */
  onOpen(): void
  /** One raw message, as a socket delivers it. */
  onMessage(raw: string): void
  /** The connection was closed by the other side (not by `close()`). */
  onClose(): void
}

/** Mimics a WebSocket delta stream plus a REST snapshot endpoint (D2). */
export interface FeedTransport {
  /** Starts opening a connection; `onOpen` fires when it is ready. */
  connect(): void
  /** Closes the connection from the client side; no `onClose` notification. */
  close(): void
  /** Registers handlers; returns an unsubscribe function. */
  subscribe(handlers: FeedHandlers): () => void
  /** Resolves with a raw snapshot message. */
  fetchSnapshot(): Promise<string>
}

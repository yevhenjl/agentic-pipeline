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

/** The part of a `WebSocket` the transport uses; injectable so tests need no network. */
export interface SocketLike {
  onopen: ((event: Event) => void) | null
  onmessage: ((event: MessageEvent) => void) | null
  onclose: ((event: CloseEvent) => void) | null
  onerror: ((event: Event) => void) | null
  close(): void
}

interface FetchResponse {
  ok: boolean
  status: number
  text(): Promise<string>
}

export interface HttpWsTransportOptions {
  tournamentId: string
  userId: string
  /** Defaults to `new WebSocket(url)`. */
  createSocket?: (url: string) => SocketLike
  /** Defaults to the global `fetch`. */
  fetch?: (url: string, init: { headers: Record<string, string> }) => Promise<FetchResponse>
  /** Where the page is served from; defaults to `window.location`. */
  location?: { protocol: string; host: string }
}

/** Number of top rows requested from the REST snapshot (the feed always carries the top 20). */
const SNAPSHOT_LIMIT = 20

/**
 * The real transport: REST snapshot and WebSocket feed under `/api`, which the dev proxy forwards
 * to the backend with the prefix stripped (D23). Each `connect()` opens a new socket; `close()`
 * detaches the old one first, so a client-side close never reports a connection loss.
 */
export function createHttpWsTransport(options: HttpWsTransportOptions): LeaderboardTransport {
  const id = encodeURIComponent(options.tournamentId)
  const user = encodeURIComponent(options.userId)
  const createSocket = options.createSocket ?? ((url: string): SocketLike => new WebSocket(url))
  const fetchFn = options.fetch ?? ((url, init) => fetch(url, init))
  const handlers = new Set<FeedHandlers>()
  let socket: SocketLike | null = null

  const detach = (): void => {
    if (socket !== null) {
      const old = socket
      socket = null
      old.onopen = null
      old.onmessage = null
      old.onclose = null
      old.onerror = null
      old.close()
    }
  }

  const lost = (current: SocketLike): void => {
    if (socket === current) {
      detach()
      handlers.forEach((h) => {
        h.onClose()
      })
    }
  }

  return {
    connect() {
      detach()
      const location = options.location ?? window.location
      const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:'
      const current = createSocket(`${scheme}//${location.host}/api/tournaments/${id}/ws?user_id=${user}`)
      socket = current
      current.onopen = () => {
        handlers.forEach((h) => {
          h.onOpen()
        })
      }
      current.onmessage = (event) => {
        const data: unknown = event.data
        if (typeof data === 'string') {
          const raw = data
          handlers.forEach((h) => {
            h.onMessage(raw)
          })
        }
      }
      current.onclose = () => {
        lost(current)
      }
      current.onerror = () => {
        lost(current)
      }
    },
    close() {
      detach()
    },
    subscribe(next) {
      handlers.add(next)
      return () => {
        handlers.delete(next)
      }
    },
    async fetchSnapshot() {
      const response = await fetchFn(`/api/tournaments/${id}/leaderboard?limit=${SNAPSHOT_LIMIT}`, {
        headers: { 'X-User-Id': options.userId },
      })
      if (!response.ok) {
        throw new Error(`snapshot request failed with status ${response.status}`)
      }
      return response.text()
    },
  }
}

import type { Alert, AlertListResponse } from '@alerts/contracts'
import type { ListAction } from './reducer'
import type { Logger } from './stream-events'
import type { SyncPhase } from './sync-machine'
import type { Timers } from './timers'
import type { Transport } from './transport'

/** Prices are flushed to the view at most this often (FR-042, D35). */
export const PRICE_FLUSH_MS = 250

export type SyncView = {
  alerts: readonly Alert[]
  connection: SyncPhase
  /** "Could not load alerts": from a failed server load until a snapshot is applied. */
  banner: boolean
  /** Latest price string per symbol, as the server sent it. */
  prices: Readonly<Record<string, string>>
}

export type SyncDeps = {
  transport: Transport
  timers: Timers
  random: () => number
  clock: () => number
  logger: Logger
  onToast: (text: string, note: string | null) => void
}

export type AlertsSyncStore = {
  getView(): SyncView
  subscribe(listener: () => void): () => void
  /** Starts the connection; `stop` releases everything it opened. */
  start(): void
  stop(): void
  /** A change made by this page (create / cancel answered 2xx). */
  applyLocal(action: ListAction): void
}

export function createAlertsSync(_deps: SyncDeps, initial: AlertListResponse | null): AlertsSyncStore {
  const view: SyncView = {
    alerts: initial?.alerts ?? [],
    connection: initial === null ? 'reconnecting' : 'connecting',
    banner: initial === null,
    prices: {},
  }
  return {
    getView: () => view,
    subscribe: () => () => undefined,
    start: () => undefined,
    stop: () => undefined,
    applyLocal: () => undefined,
  }
}

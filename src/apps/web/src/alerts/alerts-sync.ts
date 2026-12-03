import type { Alert, AlertListResponse } from '@alerts/contracts'
import { alertListReducer, applyAlertEvent, applySnapshot, initialAlertsState } from './reducer'
import type { AlertsState, ListAction } from './reducer'
import { decodeSse } from './sse-decoder'
import type { SseFrame } from './sse-decoder'
import { parseStreamEvent } from './stream-events'
import type { Logger } from './stream-events'
import { idleSyncState, SNAPSHOT_TIMEOUT_MS, stepSync } from './sync-machine'
import type { SyncCommand, SyncInput, SyncPhase } from './sync-machine'
import type { Timers } from './timers'
import type { StreamReader, Transport } from './transport'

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
  getView: () => SyncView
  subscribe: (listener: () => void) => () => void
  /** Starts the connection; `stop` releases everything it opened. */
  start: () => void
  stop: () => void
  /** A change made by this page (create / cancel answered 2xx). */
  applyLocal: (action: ListAction) => void
}

function initialView(initial: AlertListResponse | null): SyncView {
  return {
    alerts: initial?.alerts ?? [],
    connection: initial === null ? 'reconnecting' : 'connecting',
    banner: initial === null,
    prices: {},
  }
}

/**
 * The page's live connection outside React: runs `stepSync` commands against the injected transport and timers,
 * feeds frames to the list reducer and publishes a view. Prices wait in a buffer and reach the view at most
 * every 250 ms; alert events reach it at once (FR-042, D35). `stop` releases every stream, request and timer (FR-048).
 */
export function createAlertsSync(deps: SyncDeps, initial: AlertListResponse | null): AlertsSyncStore {
  const { transport, timers, random, clock, logger, onToast } = deps
  const listeners = new Set<() => void>()
  let view = initialView(initial)
  let list: AlertsState = initialAlertsState(initial)
  let machine = idleSyncState()
  let running = false

  let streamAbort: AbortController | null = null
  let streamToken = 0
  let snapshotAbort: AbortController | null = null
  let snapshotTimer: number | null = null
  let snapshotToken = 0
  let retryTimer: number | null = null
  let watchdogTimer: number | null = null
  let flushTimer: number | null = null
  const priceBuffer = new Map<string, string>()

  function setView(patch: Partial<SyncView>): void {
    view = { ...view, ...patch }
    for (const listener of [...listeners]) listener()
  }

  function clearTimer(handle: number | null): null {
    if (handle !== null) timers.clearTimeout(handle)
    return null
  }

  function dispatch(input: SyncInput): void {
    if (!running) return
    const result = stepSync(machine, input, random)
    machine = result.state
    if (view.connection !== machine.phase) setView({ connection: machine.phase })
    for (const command of result.commands) run(command)
  }

  function run(command: SyncCommand): void {
    switch (command.type) {
      case 'fetchSnapshot':
        fetchSnapshot()
        return
      case 'openStream':
        openStream(command.lastEventId)
        return
      case 'closeStream':
        streamToken += 1
        streamAbort?.abort()
        streamAbort = null
        return
      case 'schedule':
        retryTimer = clearTimer(retryTimer)
        retryTimer = timers.setTimeout(() => {
          retryTimer = null
          dispatch({ type: 'retry-due' })
        }, command.delayMs)
        return
      case 'armWatchdog':
        watchdogTimer = clearTimer(watchdogTimer)
        watchdogTimer = timers.setTimeout(() => {
          watchdogTimer = null
          dispatch({ type: 'stream-ended', now: clock() })
        }, command.ms)
        return
      case 'clearWatchdog':
        watchdogTimer = clearTimer(watchdogTimer)
        return
    }
  }

  function releaseSnapshot(): void {
    snapshotTimer = clearTimer(snapshotTimer)
    snapshotAbort = null
    snapshotToken += 1
  }

  /** A request unanswered for 5 s counts as failed (FR-039); an answer after that is ignored. */
  function fetchSnapshot(): void {
    const controller = new AbortController()
    snapshotAbort = controller
    snapshotToken += 1
    const token = snapshotToken
    snapshotTimer = timers.setTimeout(() => {
      snapshotTimer = null
      if (token !== snapshotToken) return
      releaseSnapshot()
      controller.abort()
      dispatch({ type: 'snapshot-failed', now: clock() })
    }, SNAPSHOT_TIMEOUT_MS)
    transport.fetchSnapshot(controller.signal).then(
      (snapshot) => {
        if (token !== snapshotToken) return
        releaseSnapshot()
        const applied = applySnapshot(list, snapshot)
        list = applied.state
        setView({ alerts: list.alerts, banner: false })
        for (const toast of applied.toasts) onToast(toast.text, toast.note)
        dispatch({ type: 'snapshot-ok', lastEventId: snapshot.lastEventId })
      },
      () => {
        if (token !== snapshotToken) return
        releaseSnapshot()
        dispatch({ type: 'snapshot-failed', now: clock() })
      },
    )
  }

  function openStream(lastEventId: string): void {
    const controller = new AbortController()
    streamAbort = controller
    streamToken += 1
    const token = streamToken
    transport.openStream(lastEventId, controller.signal).then(
      (reader) => {
        if (token !== streamToken) return
        dispatch({ type: 'stream-opened', now: clock() })
        void pump(reader, token)
      },
      () => {
        if (token !== streamToken) return
        dispatch({ type: 'stream-ended', now: clock() })
      },
    )
  }

  async function pump(reader: StreamReader, token: number): Promise<void> {
    let buffer = ''
    try {
      for (;;) {
        const chunk = await reader.read()
        if (token !== streamToken) return
        if (chunk.done) break
        dispatch({ type: 'bytes' })
        const decoded = decodeSse(buffer + chunk.text)
        buffer = decoded.rest
        for (const frame of decoded.frames) {
          if (token !== streamToken) return
          handleFrame(frame)
        }
      }
    } catch (error) {
      // A broken connection ends the stream like a clean end does; one we abandoned ourselves is not worth a line.
      if (token === streamToken) logger.warn('the event stream broke', error)
    }
    if (token === streamToken) dispatch({ type: 'stream-ended', now: clock() })
  }

  function handleFrame(frame: SseFrame): void {
    const parsed = parseStreamEvent(frame, logger)
    switch (parsed.kind) {
      case 'ignored':
        return
      case 'resync':
      case 'gap':
        dispatch({ type: 'resync' })
        return
      case 'price':
        priceBuffer.set(parsed.symbol, parsed.price)
        flushTimer ??= timers.setTimeout(flushPrices, PRICE_FLUSH_MS)
        return
      case 'alert': {
        const result = applyAlertEvent(list, parsed)
        if (result.outcome === 'gap') {
          dispatch({ type: 'resync' })
        } else if (result.outcome === 'applied') {
          list = result.state
          setView({ alerts: list.alerts })
          for (const toast of result.toasts) onToast(toast.text, toast.note)
          dispatch({ type: 'applied', lastEventId: parsed.id })
        }
      }
    }
  }

  function flushPrices(): void {
    flushTimer = null
    if (priceBuffer.size === 0) return
    const prices = { ...view.prices, ...Object.fromEntries(priceBuffer) }
    priceBuffer.clear()
    setView({ prices })
  }

  function stop(): void {
    running = false
    streamToken += 1
    streamAbort?.abort()
    streamAbort = null
    snapshotAbort?.abort()
    releaseSnapshot()
    retryTimer = clearTimer(retryTimer)
    watchdogTimer = clearTimer(watchdogTimer)
    flushTimer = clearTimer(flushTimer)
    priceBuffer.clear()
    machine = idleSyncState()
  }

  function start(): void {
    if (running) return
    stop()
    running = true
    list = initialAlertsState(initial)
    view = initialView(initial)
    dispatch({ type: 'start', lastEventId: initial?.lastEventId ?? null })
  }

  return {
    getView: () => view,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    start,
    stop,
    applyLocal(action) {
      list = { ...list, alerts: alertListReducer(list.alerts, action) }
      setView({ alerts: list.alerts })
    },
  }
}

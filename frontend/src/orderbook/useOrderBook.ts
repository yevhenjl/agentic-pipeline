import { useCallback, useEffect, useRef, useState } from 'react'
import type { Book } from './book'
import { DEFAULT_STEP, EMPTY_PROJECTION, project, type Projection } from './projection'
import { createInitialState, syncReducer, type SyncCommand, type SyncEvent, type SyncState, type SyncStatus } from './sync'
import { realScheduler, type FeedTransport, type Scheduler, type TimerHandle } from './transport'

export const PUBLISH_INTERVAL_MS = 100

export interface Logger {
  warn(message: string, context: Record<string, unknown>): void
}

const consoleLogger: Logger = {
  warn: (message, context) => {
    console.warn(message, context)
  },
}

export interface UseOrderBookOptions {
  transport: FeedTransport
  scheduler?: Scheduler
  /** Jitter source for the reconnect backoff, in [0, 1). */
  random?: () => number
  logger?: Logger
  publishIntervalMs?: number
}

export interface OrderBookView extends Projection {
  status: SyncStatus
  step: bigint
}

export interface UseOrderBook {
  view: OrderBookView
  setStep: (step: bigint) => void
}

interface Controller {
  setStep(step: bigint): void
  dispose(): void
}

/**
 * Messages are applied to a mutable state held outside React; a timer publishes an immutable
 * view at most once per interval, and only if something changed (D20).
 */
function startController(
  transport: FeedTransport,
  scheduler: Scheduler,
  random: () => number,
  logger: Logger,
  publishIntervalMs: number,
  publish: (view: OrderBookView) => void,
): Controller {
  let state: SyncState = createInitialState()
  let step = DEFAULT_STEP
  let projection: Projection = EMPTY_PROJECTION
  /** Last applied book; kept while the book is discarded so a step change can re-project it (D19). */
  let lastBook: Book | null = null
  let publishedStatus: SyncStatus | null = null
  let dirty = false
  let disposed = false
  const timers = new Set<TimerHandle>()

  const later = (ms: number, action: () => void): void => {
    const handle = scheduler.setTimeout(() => {
      timers.delete(handle)
      if (!disposed) {
        action()
      }
    }, ms)
    timers.add(handle)
  }

  const requestSnapshot = (epoch: number): void => {
    transport.fetchSnapshot().then(
      (raw) => {
        if (!disposed) {
          dispatch({ type: 'snapshot', epoch, raw, now: scheduler.now() })
        }
      },
      () => {
        if (!disposed) {
          dispatch({ type: 'snapshotFailed', epoch, now: scheduler.now() })
        }
      },
    )
  }

  const run = (command: SyncCommand): void => {
    switch (command.type) {
      case 'log':
        logger.warn(command.message, command.context)
        break
      case 'fetchSnapshot':
        if (command.delayMs <= 0) {
          requestSnapshot(command.epoch)
        } else {
          later(command.delayMs, () => {
            requestSnapshot(command.epoch)
          })
        }
        break
      case 'reconnect':
        transport.close()
        later(command.delayMs, () => {
          transport.connect()
        })
        break
    }
  }

  function dispatch(event: SyncEvent): void {
    const result = syncReducer(state, event, random)
    if (result.state.book !== state.book || result.state.status !== state.status) {
      dirty = true
    }
    state = result.state
    result.commands.forEach(run)
  }

  const publishNow = (): void => {
    if (state.book !== null) {
      lastBook = state.book
    }
    if (lastBook !== null) {
      projection = project(lastBook, step)
    }
    publishedStatus = state.status
    dirty = false
    publish({ ...projection, status: state.status, step })
  }

  const tick = (): void => {
    dispatch({ type: 'tick', now: scheduler.now() })
    if (dirty || publishedStatus !== state.status) {
      publishNow()
    }
    later(publishIntervalMs, tick)
  }

  const unsubscribe = transport.subscribe({
    onOpen: () => {
      dispatch({ type: 'open', now: scheduler.now() })
    },
    onMessage: (raw) => {
      dispatch({ type: 'message', raw, now: scheduler.now() })
    },
    onClose: () => {
      dispatch({ type: 'closed', now: scheduler.now() })
    },
  })
  later(publishIntervalMs, tick)
  transport.connect()

  return {
    setStep(next) {
      step = next
      publishNow()
    },
    dispose() {
      disposed = true
      unsubscribe()
      timers.forEach((handle) => {
        scheduler.clearTimeout(handle)
      })
      timers.clear()
      transport.close()
    },
  }
}

const INITIAL_VIEW: OrderBookView = { ...EMPTY_PROJECTION, status: 'connecting', step: DEFAULT_STEP }

export function useOrderBook(options: UseOrderBookOptions): UseOrderBook {
  const {
    transport,
    scheduler = realScheduler,
    random = Math.random,
    logger = consoleLogger,
    publishIntervalMs = PUBLISH_INTERVAL_MS,
  } = options
  const [view, setView] = useState<OrderBookView>(INITIAL_VIEW)
  const controllerRef = useRef<Controller | null>(null)

  // Callers often pass inline functions; keep the latest ones in refs so that a new identity
  // does not restart the controller (which would reconnect).
  const randomRef = useRef(random)
  const loggerRef = useRef(logger)
  useEffect(() => {
    randomRef.current = random
    loggerRef.current = logger
  })

  useEffect(() => {
    const controller = startController(
      transport,
      scheduler,
      () => randomRef.current(),
      { warn: (message, context) => { loggerRef.current.warn(message, context) } },
      publishIntervalMs,
      setView,
    )
    controllerRef.current = controller
    return () => {
      controller.dispose()
      controllerRef.current = null
    }
  }, [transport, scheduler, publishIntervalMs])

  const setStep = useCallback((step: bigint) => {
    controllerRef.current?.setStep(step)
  }, [])

  return { view, setStep }
}

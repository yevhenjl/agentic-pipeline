import { useEffect, useRef, useState } from 'react'
import { SNAPSHOT_TIMEOUT_MS } from '../orderbook/sync'
import { realScheduler, type Scheduler, type TimerHandle } from '../orderbook/transport'
import type { Leaderboard } from './messages'
import {
  createInitialState,
  leaderboardReducer,
  type RankMove,
  type SyncCommand,
  type SyncEvent,
  type SyncState,
  type SyncStatus,
} from './sync'
import type { LeaderboardTransport } from './transport'

export interface Logger {
  warn(message: string, context: Record<string, unknown>): void
}

const consoleLogger: Logger = {
  warn: (message, context) => {
    console.warn(message, context)
  },
}

export interface UseLeaderboardOptions {
  transport: LeaderboardTransport
  scheduler?: Scheduler
  /** Jitter source for the reconnect backoff, in [0, 1). */
  random?: () => number
  logger?: Logger
}

/** What the table renders: the last applied state, its rank movement and the sync status. */
export interface LeaderboardView {
  status: SyncStatus
  applied: Leaderboard | null
  moves: ReadonlyMap<string, RankMove>
}

function toView(state: SyncState): LeaderboardView {
  return { status: state.status, applied: state.applied, moves: state.moves }
}

/**
 * Feeds transport events through the pure reducer and publishes a new view only when the status
 * or the applied state changed, i.e. once per applied message; stale and invalid messages cause
 * no `setState` (D27). Reconnect, snapshot retry and the 5 s stability check run on the injected
 * scheduler (D25).
 */
function startController(
  transport: LeaderboardTransport,
  scheduler: Scheduler,
  random: () => number,
  logger: Logger,
  publish: (view: LeaderboardView) => void,
): () => void {
  let state = createInitialState()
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

  // A request that stays unanswered this long counts as failed, so `syncing` cannot hang (D25).
  const requestSnapshot = (epoch: number): void => {
    const timeout = scheduler.setTimeout(() => {
      timers.delete(timeout)
      if (!disposed) {
        dispatch({ type: 'snapshotFailed', epoch })
      }
    }, SNAPSHOT_TIMEOUT_MS)
    timers.add(timeout)
    const settle = (): void => {
      scheduler.clearTimeout(timeout)
      timers.delete(timeout)
    }
    // After a timeout the epoch has moved on, so a late answer is dropped by the reducer.
    transport.fetchSnapshot().then(
      (raw) => {
        settle()
        if (!disposed) {
          dispatch({ type: 'snapshot', epoch, raw })
        }
      },
      () => {
        settle()
        if (!disposed) {
          dispatch({ type: 'snapshotFailed', epoch })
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
      case 'startStableTimer':
        later(command.delayMs, () => {
          dispatch({ type: 'stable', epoch: command.epoch })
        })
        break
    }
  }

  function dispatch(event: SyncEvent): void {
    const result = leaderboardReducer(state, event, random)
    const changed = result.state.status !== state.status || result.state.applied !== state.applied
    state = result.state
    result.commands.forEach(run)
    if (changed) {
      publish(toView(state))
    }
  }

  const unsubscribe = transport.subscribe({
    onOpen: () => {
      dispatch({ type: 'open' })
    },
    onMessage: (raw) => {
      dispatch({ type: 'message', raw })
    },
    onClose: () => {
      dispatch({ type: 'closed' })
    },
  })
  transport.connect()

  return () => {
    disposed = true
    unsubscribe()
    timers.forEach((handle) => {
      scheduler.clearTimeout(handle)
    })
    timers.clear()
    transport.close()
  }
}

const INITIAL_VIEW: LeaderboardView = toView(createInitialState())

export function useLeaderboard(options: UseLeaderboardOptions): LeaderboardView {
  const { transport, scheduler = realScheduler, random = Math.random, logger = consoleLogger } = options
  const [view, setView] = useState<LeaderboardView>(INITIAL_VIEW)

  // Callers often pass inline functions; keep the latest in refs so that a new identity does
  // not restart the controller (which would reconnect).
  const randomRef = useRef(random)
  const loggerRef = useRef(logger)
  useEffect(() => {
    randomRef.current = random
    loggerRef.current = logger
  })

  useEffect(
    () =>
      startController(
        transport,
        scheduler,
        () => randomRef.current(),
        {
          warn: (message, context) => {
            loggerRef.current.warn(message, context)
          },
        },
        setView,
      ),
    [transport, scheduler],
  )

  return view
}

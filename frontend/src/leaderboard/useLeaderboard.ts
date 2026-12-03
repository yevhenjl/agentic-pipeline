import { useEffect, useRef, useState } from 'react'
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
 * no `setState` (D27).
 */
function startController(
  transport: LeaderboardTransport,
  logger: Logger,
  publish: (view: LeaderboardView) => void,
): () => void {
  let state = createInitialState()
  let disposed = false

  const run = (command: SyncCommand): void => {
    switch (command.type) {
      case 'log':
        logger.warn(command.message, command.context)
        break
      case 'fetchSnapshot':
        transport.fetchSnapshot().then(
          (raw) => {
            if (!disposed) {
              dispatch({ type: 'snapshot', epoch: command.epoch, raw })
            }
          },
          (error: unknown) => {
            if (!disposed) {
              logger.warn('snapshot request failed', { error: String(error) })
            }
          },
        )
        break
    }
  }

  function dispatch(event: SyncEvent): void {
    const result = leaderboardReducer(state, event)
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
  })
  transport.connect()

  return () => {
    disposed = true
    unsubscribe()
    transport.close()
  }
}

const INITIAL_VIEW: LeaderboardView = toView(createInitialState())

export function useLeaderboard(options: UseLeaderboardOptions): LeaderboardView {
  const { transport, logger = consoleLogger } = options
  const [view, setView] = useState<LeaderboardView>(INITIAL_VIEW)

  // Callers often pass an inline logger; keep the latest in a ref so that a new identity does
  // not restart the controller (which would reconnect).
  const loggerRef = useRef(logger)
  useEffect(() => {
    loggerRef.current = logger
  })

  useEffect(
    () =>
      startController(
        transport,
        {
          warn: (message, context) => {
            loggerRef.current.warn(message, context)
          },
        },
        setView,
      ),
    [transport],
  )

  return view
}

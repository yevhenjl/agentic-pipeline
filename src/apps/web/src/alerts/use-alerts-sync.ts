import type { AlertListResponse } from '@alerts/contracts'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { createAlertsSync } from './alerts-sync'
import type { SyncDeps, SyncView } from './alerts-sync'
import type { ListAction } from './reducer'

/**
 * The page's live data: list, connection state, banner and prices (FR-038 – FR-042).
 * The connection starts after mount and is fully released on unmount (FR-048).
 */
export function useAlertsSync({ initial, deps }: { initial: AlertListResponse | null; deps: SyncDeps }): {
  view: SyncView
  applyLocal: (action: ListAction) => void
} {
  const [store] = useState(() => createAlertsSync(deps, initial))
  useEffect(() => {
    store.start()
    return () => {
      store.stop()
    }
  }, [store])
  const view = useSyncExternalStore(store.subscribe, store.getView, store.getView)
  return { view, applyLocal: store.applyLocal }
}

import type { AlertListResponse } from '@alerts/contracts'
import type { SyncDeps, SyncView } from './alerts-sync'
import type { ListAction } from './reducer'

export function useAlertsSync(_options: { initial: AlertListResponse | null; deps: SyncDeps }): {
  view: SyncView
  applyLocal: (action: ListAction) => void
} {
  return {
    view: { alerts: [], connection: 'connecting', banner: false, prices: {} },
    applyLocal: () => undefined,
  }
}

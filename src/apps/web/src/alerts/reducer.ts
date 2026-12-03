import type { Alert } from '@alerts/contracts'

export type ListAction = { type: 'created'; alert: Alert } | { type: 'cancelled'; alert: Alert }

/** The list in server order (newest first). A later duplicate of an alert already in the list is ignored (D36). */
export function alertListReducer(alerts: readonly Alert[], action: ListAction): readonly Alert[] {
  if (action.type === 'created') {
    return alerts.some((alert) => alert.id === action.alert.id) ? alerts : [action.alert, ...alerts]
  }
  return alerts.map((alert) => (alert.id === action.alert.id ? action.alert : alert))
}

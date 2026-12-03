import type { Alert } from '@alerts/contracts'

export type ListAction = { type: 'created'; alert: Alert } | { type: 'cancelled'; alert: Alert }

export function alertListReducer(alerts: readonly Alert[], _action: ListAction): readonly Alert[] {
  return alerts
}

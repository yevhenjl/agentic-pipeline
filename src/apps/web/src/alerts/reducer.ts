import type { Alert, AlertListResponse } from '@alerts/contracts'
import type { ParsedEvent } from './stream-events'

/** The list and the position in the user's event history it reflects (data-model.md, "Web page state"). */
export type AlertsState = {
  alerts: readonly Alert[]
  lastApplied: { epoch: string; seq: number } | null
}

export type ToastText = { text: string; note: string | null }

export type AlertEvent = Extract<ParsedEvent, { kind: 'alert' }>

export type EventResult = {
  state: AlertsState
  toasts: ToastText[]
  /** `applied`: the event moved `lastApplied`; `ignored`: already seen; `gap`: the list must be refetched. */
  outcome: 'applied' | 'ignored' | 'gap'
}

export function initialAlertsState(_snapshot: AlertListResponse | null): AlertsState {
  return { alerts: [], lastApplied: null }
}

export function applyAlertEvent(state: AlertsState, _event: AlertEvent): EventResult {
  return { state, toasts: [], outcome: 'ignored' }
}

export function applySnapshot(
  state: AlertsState,
  _snapshot: AlertListResponse,
): { state: AlertsState; toasts: ToastText[] } {
  return { state, toasts: [] }
}

export type ListAction ={ type: 'created'; alert: Alert } | { type: 'cancelled'; alert: Alert }

/** The list in server order (newest first). A later duplicate of an alert already in the list is ignored (D36). */
export function alertListReducer(alerts: readonly Alert[], action: ListAction): readonly Alert[] {
  if (action.type === 'created') {
    return alerts.some((alert) => alert.id === action.alert.id) ? alerts : [action.alert, ...alerts]
  }
  return alerts.map((alert) => (alert.id === action.alert.id ? action.alert : alert))
}

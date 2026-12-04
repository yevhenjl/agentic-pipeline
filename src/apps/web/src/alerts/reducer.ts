import { parseEventId, retain } from '@alerts/contracts'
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

function positionOf(lastEventId: string): AlertsState['lastApplied'] {
  return parseEventId(lastEventId)
}

/** The state of a server list: its alerts in server order and the position of its `lastEventId`. */
export function initialAlertsState(snapshot: AlertListResponse | null): AlertsState {
  if (snapshot === null) return { alerts: [], lastApplied: null }
  return { alerts: snapshot.alerts, lastApplied: positionOf(snapshot.lastEventId) }
}

const ARROWS = { crossing_up: '↑', crossing_down: '↓' } as const

/** "BTCUSDT ↑ 100000 — triggered at 100000.12"; level and price are the server's strings (FR-046, D38). */
function triggerToast(alert: Alert): ToastText {
  return {
    text: `${alert.symbol} ${ARROWS[alert.condition]} ${alert.level} — triggered at ${alert.triggeredPrice ?? ''}`,
    note: alert.note,
  }
}

/**
 * One alert event through the pure transition (FR-038, D31): ignore what was seen (same epoch, `seq` ≤ last),
 * report another epoch as a gap, otherwise create / cancel / trigger by id and then retain (FR-023).
 */
export function applyAlertEvent(state: AlertsState, event: AlertEvent): EventResult {
  const last = state.lastApplied
  if (last === null || last.epoch !== event.epoch) return { state, toasts: [], outcome: 'gap' }
  if (event.seq <= last.seq) return { state, toasts: [], outcome: 'ignored' }

  const { alert } = event
  let alerts: readonly Alert[]
  if (event.type === 'alert.created') {
    alerts = state.alerts.some((a) => a.id === alert.id) ? state.alerts : [alert, ...state.alerts]
  } else {
    alerts = state.alerts.map((a) => (a.id === alert.id ? alert : a))
  }
  return {
    state: { alerts: retain(alerts), lastApplied: { epoch: event.epoch, seq: event.seq } },
    toasts: event.type === 'alert.triggered' ? [triggerToast(alert)] : [],
    outcome: 'applied',
  }
}

/** A refetched list replaces the page's; every alert active here and triggered there gets a toast (FR-046, D38). */
export function applySnapshot(
  state: AlertsState,
  snapshot: AlertListResponse,
): { state: AlertsState; toasts: ToastText[] } {
  const wasActive = new Set(state.alerts.filter((a) => a.status === 'active').map((a) => a.id))
  const toasts = snapshot.alerts
    .filter((a) => a.status === 'triggered' && wasActive.has(a.id))
    .map(triggerToast)
  return { state: initialAlertsState(snapshot), toasts }
}

export type ListAction = { type: 'created'; alert: Alert } | { type: 'cancelled'; alert: Alert }

/** The list in server order (newest first). A later duplicate of an alert already in the list is ignored (D36). */
export function alertListReducer(alerts: readonly Alert[], action: ListAction): readonly Alert[] {
  if (action.type === 'created') {
    return alerts.some((alert) => alert.id === action.alert.id) ? alerts : [action.alert, ...alerts]
  }
  return alerts.map((alert) => (alert.id === action.alert.id ? action.alert : alert))
}

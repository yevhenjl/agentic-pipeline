import type { Alert, AlertListResponse } from '@alerts/contracts'
import { describe, expect, test } from 'vitest'
import { applyAlertEvent, applySnapshot, initialAlertsState } from './reducer'
import type { AlertEvent, AlertsState } from './reducer'

const EPOCH = 'k3j9x0aa'

function id(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
}

function alert(n: number, overrides: Partial<Alert> = {}): Alert {
  return {
    id: id(n),
    symbol: 'BTCUSDT',
    condition: 'crossing_up',
    level: '100000',
    note: null,
    status: 'active',
    createdAt: `2026-12-03T10:${String(n % 60).padStart(2, '0')}:00.000Z`,
    triggeredAt: null,
    triggeredPrice: null,
    cancelledAt: null,
    ...overrides,
  }
}

function triggered(n: number, overrides: Partial<Alert> = {}): Alert {
  return alert(n, {
    status: 'triggered',
    triggeredAt: '2026-12-03T11:00:00.000Z',
    triggeredPrice: '100000.12',
    ...overrides,
  })
}

function cancelled(n: number, overrides: Partial<Alert> = {}): Alert {
  return alert(n, { status: 'cancelled', cancelledAt: '2026-12-03T11:00:00.000Z', ...overrides })
}

function event(type: AlertEvent['type'], seq: number, a: Alert, epoch = EPOCH): AlertEvent {
  return { kind: 'alert', type, id: `${epoch}-${String(seq)}`, epoch, seq, alert: a }
}

function stateOf(seq: number, ...alerts: Alert[]): AlertsState {
  return { alerts, lastApplied: { epoch: EPOCH, seq } }
}

function ids(state: AlertsState): string[] {
  return state.alerts.map((a) => a.id)
}

describe('initialAlertsState', () => {
  test('from a snapshot: the list and the position of its lastEventId', () => {
    const state = initialAlertsState({ lastEventId: `${EPOCH}-7`, alerts: [alert(2), alert(1)] })
    expect(ids(state)).toEqual([id(2), id(1)])
    expect(state.lastApplied).toEqual({ epoch: EPOCH, seq: 7 })
  })

  test('without a snapshot: empty and no position', () => {
    expect(initialAlertsState(null)).toEqual({ alerts: [], lastApplied: null })
  })
})

describe('applyAlertEvent: create, cancel, trigger by id (FR-038, D31)', () => {
  test('created: the alert is added newest first and the position moves', () => {
    const result = applyAlertEvent(stateOf(7, alert(1)), event('alert.created', 8, alert(2)))
    expect(result.outcome).toBe('applied')
    expect(ids(result.state)).toEqual([id(2), id(1)])
    expect(result.state.lastApplied).toEqual({ epoch: EPOCH, seq: 8 })
    expect(result.toasts).toEqual([])
  })

  test('created for an id already in the list (the form added it first): not duplicated, position still moves', () => {
    const result = applyAlertEvent(stateOf(7, alert(1)), event('alert.created', 8, alert(1)))
    expect(ids(result.state)).toEqual([id(1)])
    expect(result.state.lastApplied?.seq).toBe(8)
    expect(result.outcome).toBe('applied')
  })

  test('cancelled: the row with that id is replaced in place', () => {
    const result = applyAlertEvent(stateOf(7, alert(2), alert(1)), event('alert.cancelled', 8, cancelled(1)))
    expect(result.state.alerts.map((a) => [a.id, a.status])).toEqual([
      [id(2), 'active'],
      [id(1), 'cancelled'],
    ])
    expect(result.toasts).toEqual([])
  })

  test('triggered: the row gets the triggered price and a toast is made', () => {
    const result = applyAlertEvent(stateOf(7, alert(1)), event('alert.triggered', 8, triggered(1)))
    expect(result.state.alerts[0]).toMatchObject({ status: 'triggered', triggeredPrice: '100000.12' })
    expect(result.toasts).toEqual([{ text: 'BTCUSDT ↑ 100000 — triggered at 100000.12', note: null }])
  })

  test('cancelled or triggered for an id not in the list: the list is unchanged; triggered still makes its toast', () => {
    const base = stateOf(7, alert(1))
    expect(applyAlertEvent(base, event('alert.cancelled', 8, cancelled(9))).state.alerts).toEqual(base.alerts)
    const result = applyAlertEvent(base, event('alert.triggered', 8, triggered(9)))
    expect(result.state.alerts).toEqual(base.alerts)
    expect(result.toasts).toHaveLength(1)
  })

  test('a gap in seq within the epoch (7 then 9) is applied; only the epoch and the order matter', () => {
    const result = applyAlertEvent(stateOf(7, alert(1)), event('alert.created', 9, alert(2)))
    expect(result.outcome).toBe('applied')
    expect(result.state.lastApplied?.seq).toBe(9)
  })

  test('the input state is not modified', () => {
    const base = stateOf(7, alert(1))
    const copy = structuredClone(base)
    applyAlertEvent(base, event('alert.triggered', 8, triggered(1)))
    expect(base).toEqual(copy)
  })
})

describe('applyAlertEvent: duplicates and epochs (T13)', () => {
  test.each([8, 7, 1, 0])('seq %i with last applied 8 in the same epoch is ignored: no change, no toast', (seq) => {
    const base = stateOf(8, alert(1))
    const result = applyAlertEvent(base, event('alert.triggered', seq, triggered(1)))
    expect(result.outcome).toBe('ignored')
    expect(result.state).toBe(base)
    expect(result.toasts).toEqual([])
  })

  test('a replayed duplicate does not make a second toast', () => {
    const first = applyAlertEvent(stateOf(7, alert(1)), event('alert.triggered', 8, triggered(1)))
    const again = applyAlertEvent(first.state, event('alert.triggered', 8, triggered(1)))
    expect(first.toasts).toHaveLength(1)
    expect(again.toasts).toHaveLength(0)
  })

  test('an event of another epoch without a resync is a gap: nothing applied, no toast', () => {
    const base = stateOf(8, alert(1))
    const result = applyAlertEvent(base, event('alert.triggered', 9, triggered(1), 'zzzzzzzz'))
    expect(result.outcome).toBe('gap')
    expect(result.state).toBe(base)
    expect(result.toasts).toEqual([])
  })

  test('with no position yet every alert event is a gap', () => {
    const result = applyAlertEvent(initialAlertsState(null), event('alert.created', 1, alert(1)))
    expect(result.outcome).toBe('gap')
  })
})

describe('applyAlertEvent: retention after each event (FR-023, D16)', () => {
  function inactive(count: number): Alert[] {
    // Newest first: n = count is the newest.
    return Array.from({ length: count }, (_, i) => cancelled(count - i + 100, {
      createdAt: `2026-12-02T10:00:${String(count - i).padStart(2, '0')}.000Z`,
    })).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
  }

  test('the 101st inactive alert pushes the oldest inactive one out, without an event', () => {
    const list = [alert(1, { createdAt: '2026-12-03T09:00:00.000Z' }), ...inactive(100)]
    const oldest = list[list.length - 1]
    const result = applyAlertEvent(stateOf(7, ...list), event('alert.cancelled', 8, cancelled(1, { createdAt: '2026-12-03T09:00:00.000Z' })))
    expect(result.state.alerts).toHaveLength(100)
    expect(result.state.alerts.some((a) => a.id === oldest?.id)).toBe(false)
    expect(result.state.alerts.some((a) => a.id === id(1))).toBe(true)
  })

  test('active alerts are never evicted', () => {
    const actives = Array.from({ length: 20 }, (_, i) => alert(i + 1, { createdAt: `2026-11-01T10:00:${String(i).padStart(2, '0')}.000Z` }))
    const result = applyAlertEvent(stateOf(7, ...actives, ...inactive(100)), event('alert.created', 8, alert(50)))
    expect(result.state.alerts.filter((a) => a.status === 'active')).toHaveLength(21)
  })
})

describe('trigger toast text (FR-046, D38)', () => {
  test('crossing_down uses ↓ and the level exactly as stored', () => {
    const a = triggered(1, { condition: 'crossing_down', symbol: 'ETHUSDT', level: '3500.5', triggeredPrice: '3499.99' })
    const result = applyAlertEvent(stateOf(7, alert(1)), event('alert.triggered', 8, a))
    expect(result.toasts).toEqual([{ text: 'ETHUSDT ↓ 3500.5 — triggered at 3499.99', note: null }])
  })

  test('the note is carried separately as plain text', () => {
    const note = '<img src=x onerror=alert(1)>'
    const result = applyAlertEvent(stateOf(7, alert(1)), event('alert.triggered', 8, triggered(1, { note })))
    expect(result.toasts[0]?.note).toBe(note)
  })

  test('a replayed trigger makes a toast just as a live one does', () => {
    let state = stateOf(5, alert(1), alert(2))
    const texts: string[] = []
    for (const [seq, n] of [[6, 1], [7, 2]] as const) {
      const result = applyAlertEvent(state, event('alert.triggered', seq, triggered(n)))
      state = result.state
      texts.push(...result.toasts.map((t) => t.text))
    }
    expect(texts).toHaveLength(2)
  })
})

describe('applySnapshot (FR-038, FR-046)', () => {
  function snapshot(lastEventId: string, ...alerts: Alert[]): AlertListResponse {
    return { lastEventId, alerts }
  }

  test('replaces the list and continues from its lastEventId, also across epochs', () => {
    const result = applySnapshot(stateOf(8, alert(1)), snapshot('zzzzzzzz-3', alert(5)))
    expect(ids(result.state)).toEqual([id(5)])
    expect(result.state.lastApplied).toEqual({ epoch: 'zzzzzzzz', seq: 3 })
  })

  test('an empty server list empties the page (API restarted)', () => {
    const result = applySnapshot(stateOf(8, alert(1)), snapshot('zzzzzzzz-0'))
    expect(result.state.alerts).toEqual([])
    expect(result.toasts).toEqual([])
  })

  test('a toast for every alert active locally and triggered in the snapshot', () => {
    const local = stateOf(8, alert(2), alert(1))
    const result = applySnapshot(local, snapshot(`${EPOCH}-12`, triggered(2), triggered(1, { note: 'n1' })))
    expect(result.toasts).toEqual([
      { text: 'BTCUSDT ↑ 100000 — triggered at 100000.12', note: null },
      { text: 'BTCUSDT ↑ 100000 — triggered at 100000.12', note: 'n1' },
    ])
  })

  test('no toast for an alert already triggered locally, cancelled in the snapshot, unknown locally or still active', () => {
    const local = stateOf(8, triggered(1), alert(2), alert(3))
    const result = applySnapshot(
      local,
      snapshot(`${EPOCH}-12`, triggered(1), cancelled(2), triggered(9), alert(3)),
    )
    expect(result.toasts).toEqual([])
  })
})

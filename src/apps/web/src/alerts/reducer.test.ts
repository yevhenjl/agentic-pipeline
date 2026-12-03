import type { Alert } from '@alerts/contracts'
import { describe, expect, test } from 'vitest'
import { alertListReducer } from './reducer'

function alert(n: number, overrides: Partial<Alert> = {}): Alert {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    symbol: 'BTCUSDT',
    condition: 'crossing_up',
    level: '100000',
    note: null,
    status: 'active',
    createdAt: '2026-12-03T10:00:00.000Z',
    triggeredAt: null,
    triggeredPrice: null,
    cancelledAt: null,
    ...overrides,
  }
}

describe('alertListReducer', () => {
  test('created: the alert goes first (newest first)', () => {
    const list = alertListReducer([alert(1)], { type: 'created', alert: alert(2) })
    expect(list.map((a) => a.id)).toEqual([alert(2).id, alert(1).id])
  })

  test('created twice with the same id: added once', () => {
    const once = alertListReducer([], { type: 'created', alert: alert(1) })
    const twice = alertListReducer(once, { type: 'created', alert: alert(1) })
    expect(twice).toHaveLength(1)
  })

  test('cancelled: replaces the alert with the same id, keeping the order', () => {
    const cancelled = alert(1, { status: 'cancelled', cancelledAt: '2026-12-03T10:05:00.000Z' })
    const list = alertListReducer([alert(2), alert(1)], { type: 'cancelled', alert: cancelled })
    expect(list.map((a) => [a.id, a.status])).toEqual([
      [alert(2).id, 'active'],
      [alert(1).id, 'cancelled'],
    ])
  })

  test('cancelled for an unknown id: the list is unchanged', () => {
    const list = [alert(1)]
    const next = alertListReducer(list, {
      type: 'cancelled',
      alert: alert(9, { status: 'cancelled', cancelledAt: '2026-12-03T10:05:00.000Z' }),
    })
    expect(next).toEqual(list)
  })
})

import { describe, expect, test } from 'bun:test'
import type { Alert } from '@alerts/contracts'
import { uuid } from '../../test/support/fakes'
import { Journal, MAX_JOURNAL_EVENTS } from './journal'

function alert(n: number): Alert {
  return {
    id: uuid(n),
    symbol: 'BTCUSDT',
    condition: 'crossing_up',
    level: '100000',
    note: null,
    status: 'active',
    createdAt: '2026-12-03T10:00:00.000Z',
    triggeredAt: null,
    triggeredPrice: null,
    cancelledAt: null,
  }
}

describe('Journal', () => {
  test('before any event the last event id is <epoch>-0', () => {
    expect(new Journal('k3j9x0aa').lastEventId()).toBe('k3j9x0aa-0')
  })

  test('append numbers events from 1 and returns the event with its id', () => {
    const journal = new Journal('k3j9x0aa')
    const first = journal.append('alert.created', alert(1))
    const second = journal.append('alert.cancelled', alert(1))
    expect(first).toEqual({ type: 'alert.created', id: 'k3j9x0aa-1', data: alert(1) })
    expect(second.id).toBe('k3j9x0aa-2')
    expect(second.type).toBe('alert.cancelled')
    expect(journal.lastEventId()).toBe('k3j9x0aa-2')
    expect(journal.events().map((e) => e.id)).toEqual(['k3j9x0aa-1', 'k3j9x0aa-2'])
  })

  test('only the last 200 events are kept; ids keep counting', () => {
    const journal = new Journal('k3j9x0aa')
    for (let i = 1; i <= MAX_JOURNAL_EVENTS + 1; i += 1) journal.append('alert.created', alert(i))
    const events = journal.events()
    expect(events).toHaveLength(200)
    expect(events[0]?.id).toBe('k3j9x0aa-2')
    expect(events.at(-1)?.id).toBe('k3j9x0aa-201')
    expect(journal.lastEventId()).toBe('k3j9x0aa-201')
  })

  test('each journal counts for itself (seq from 1 per user)', () => {
    const a = new Journal('k3j9x0aa')
    const b = new Journal('k3j9x0aa')
    a.append('alert.created', alert(1))
    expect(b.append('alert.created', alert(2)).id).toBe('k3j9x0aa-1')
  })
})

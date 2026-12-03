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

  describe('since (contracts/sse-stream.md start table)', () => {
    function journalOf(count: number): Journal {
      const journal = new Journal('k3j9x0aa')
      for (let i = 1; i <= count; i += 1) journal.append('alert.created', alert(i))
      return journal
    }
    const ids = (start: ReturnType<Journal['since']>): string[] | 'resync' =>
      'resync' in start ? 'resync' : start.replay.map((e) => e.id)

    test('absent header: live events only (nothing to replay)', () => {
      expect(ids(journalOf(3).since(undefined))).toEqual([])
    })

    test.each(['', 'garbage', 'k3j9x0aa', 'k3j9x0aa-', 'k3j9x0aa-01', 'k3j9x0aa--1', 'K3J9X0AA-1', 'k3j9x0a-1', 'k3j9x0aa-1x'])(
      'malformed %p → resync',
      (value) => {
        expect(ids(journalOf(3).since(value))).toBe('resync')
      },
    )

    test('another epoch → resync, whatever the seq', () => {
      expect(ids(journalOf(3).since('zzzzzzzz-2'))).toBe('resync')
      expect(ids(journalOf(3).since('zzzzzzzz-0'))).toBe('resync')
    })

    test('same epoch, seq ahead of the newest → resync', () => {
      expect(ids(journalOf(3).since('k3j9x0aa-4'))).toBe('resync')
      expect(ids(new Journal('k3j9x0aa').since('k3j9x0aa-1'))).toBe('resync')
    })

    test('seq 0 with the journal still starting at 1 → replay everything kept', () => {
      expect(ids(journalOf(3).since('k3j9x0aa-0'))).toEqual(['k3j9x0aa-1', 'k3j9x0aa-2', 'k3j9x0aa-3'])
    })

    test('seq 0 on an empty journal → replay nothing (no resync)', () => {
      expect(ids(new Journal('k3j9x0aa').since('k3j9x0aa-0'))).toEqual([])
    })

    test('seq 0 after an eviction (journal starts at 2) → resync', () => {
      expect(ids(journalOf(MAX_JOURNAL_EVENTS + 1).since('k3j9x0aa-0'))).toBe('resync')
    })

    test('seq within the kept events → the events after it, in order', () => {
      expect(ids(journalOf(5).since('k3j9x0aa-2'))).toEqual(['k3j9x0aa-3', 'k3j9x0aa-4', 'k3j9x0aa-5'])
      expect(ids(journalOf(5).since('k3j9x0aa-1'))).toEqual(['k3j9x0aa-2', 'k3j9x0aa-3', 'k3j9x0aa-4', 'k3j9x0aa-5'])
    })

    test('seq equal to the newest → nothing to replay and no resync', () => {
      expect(ids(journalOf(5).since('k3j9x0aa-5'))).toEqual([])
    })

    test('seq older than the kept events → resync; the oldest kept seq itself is replayable', () => {
      const journal = journalOf(MAX_JOURNAL_EVENTS + 5) // kept: 6..205
      expect(ids(journal.since('k3j9x0aa-5'))).toBe('resync')
      expect(ids(journal.since('k3j9x0aa-1'))).toBe('resync')
      const fromFirst = ids(journal.since('k3j9x0aa-6'))
      expect(fromFirst).toHaveLength(MAX_JOURNAL_EVENTS - 1)
      expect(fromFirst === 'resync' ? null : fromFirst[0]).toBe('k3j9x0aa-7')
    })
  })

  test('each journal counts for itself (seq from 1 per user)', () => {
    const a = new Journal('k3j9x0aa')
    const b = new Journal('k3j9x0aa')
    a.append('alert.created', alert(1))
    expect(b.append('alert.created', alert(2)).id).toBe('k3j9x0aa-1')
  })
})

import { describe, expect, test } from 'vitest'
import { formatTime } from './format'

const NOW = new Date('2026-12-03T12:00:00.000Z')

describe('formatTime (FR-045, D37)', () => {
  test('HH:mm:ss in UTC when the time is today', () => {
    expect(formatTime('2026-12-03T10:00:05.123Z', NOW, 'UTC')).toBe('10:00:05')
  })

  test('HH:mm:ss in the given zone', () => {
    expect(formatTime('2026-12-03T10:00:05.000Z', NOW, 'Europe/Kyiv')).toBe('12:00:05')
    expect(formatTime('2026-12-03T10:00:05.000Z', NOW, 'America/New_York')).toBe('05:00:05')
  })

  test('the date is added when the time is not today', () => {
    expect(formatTime('2026-12-02T22:30:00.000Z', NOW, 'UTC')).toBe('2026-12-02 22:30:00')
  })

  test('"today" is decided in the given zone, not in UTC', () => {
    // 22:30 UTC on Dec 2 is 00:30 on Dec 3 in Kyiv: today there, yesterday in UTC.
    expect(formatTime('2026-12-02T22:30:00.000Z', NOW, 'Europe/Kyiv')).toBe('00:30:00')
    expect(formatTime('2026-12-03T22:30:00.000Z', NOW, 'America/New_York')).toBe('17:30:00')
  })

  test('midnight boundary: 00:00:00 is today at midnight, 23:59:59 the second before is yesterday', () => {
    const midnight = new Date('2026-12-03T00:00:00.000Z')
    expect(formatTime('2026-12-03T00:00:00.000Z', midnight, 'UTC')).toBe('00:00:00')
    expect(formatTime('2026-12-02T23:59:59.999Z', midnight, 'UTC')).toBe('2026-12-02 23:59:59')
  })

  test('accepts the clock as epoch milliseconds', () => {
    expect(formatTime('2026-12-03T10:00:05.000Z', NOW.getTime(), 'UTC')).toBe('10:00:05')
  })

  test('the date is shown for a time in the future of another day too', () => {
    expect(formatTime('2026-12-04T01:02:03.000Z', NOW, 'UTC')).toBe('2026-12-04 01:02:03')
  })
})

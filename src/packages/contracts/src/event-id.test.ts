import { describe, expect, test } from 'bun:test'
import { formatEventId, parseEventId } from './event-id'
import { EVENT_ID_PATTERN } from './formats'

describe('formatEventId', () => {
  test('joins epoch and sequence with a dash', () => {
    expect(formatEventId('k3j9x0aa', 7)).toBe('k3j9x0aa-7')
    expect(formatEventId('k3j9x0aa', 0)).toBe('k3j9x0aa-0')
  })

  test('formatted ids match the EventId pattern', () => {
    expect(EVENT_ID_PATTERN.test(formatEventId('00000000', 1))).toBe(true)
  })
})

describe('parseEventId', () => {
  test('parses epoch and sequence', () => {
    expect(parseEventId('k3j9x0aa-7')).toEqual({ epoch: 'k3j9x0aa', seq: 7 })
  })

  test('<epoch>-0 is valid and means no events yet', () => {
    expect(parseEventId('k3j9x0aa-0')).toEqual({ epoch: 'k3j9x0aa', seq: 0 })
  })

  test('format then parse round trips', () => {
    expect(parseEventId(formatEventId('abc12345', 200))).toEqual({ epoch: 'abc12345', seq: 200 })
  })

  test('16 digit sequence is accepted, 17 digits is not', () => {
    expect(parseEventId('k3j9x0aa-1234567890123456')).not.toBeNull()
    expect(parseEventId('k3j9x0aa-12345678901234567')).toBeNull()
  })

  test.each([
    ['k3j9x0aa--0', 'negative'],
    ['k3j9x0aa-01', 'leading zero'],
    ['k3j9x0aa-00', 'double zero'],
    ['K3J9X0AA-1', 'upper-case epoch'],
    ['k3j9x0a-1', 'epoch too short'],
    ['k3j9x0aaa-1', 'epoch too long'],
    ['k3j9x0aa-', 'empty sequence'],
    ['k3j9x0aa', 'no sequence'],
    ['k3j9x0aa-1x', 'trailing text'],
    [' k3j9x0aa-1', 'leading space'],
    ['k3j9x0aa-1\n', 'trailing newline'],
    ['k3j9_0aa-1', 'underscore in epoch'],
    ['', 'empty'],
  ])('rejects %p (%s)', (text) => {
    expect(parseEventId(text)).toBeNull()
  })
})

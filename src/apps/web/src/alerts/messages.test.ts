import { describe, expect, test } from 'vitest'
import { GENERIC_ERROR, messageForError } from './messages'

describe('messageForError (plan: message map)', () => {
  test.each([
    ['level_already_crossed', 'Level is already crossed at the current price'],
    ['alert_limit_reached', 'You already have 20 active alerts'],
    ['price_unavailable', 'No price for this symbol yet'],
    ['alert_not_active', 'Alert already triggered'],
    ['alert_not_found', 'Alert not found'],
  ])('%s', (code, message) => {
    expect(messageForError(code, null)).toBe(message)
  })

  test('rate_limited names the wait from Retry-After', () => {
    expect(messageForError('rate_limited', 3)).toBe('Too many requests, try again in 3 s')
  })

  test('rate_limited without a usable Retry-After waits at least 1 s', () => {
    expect(messageForError('rate_limited', null)).toBe('Too many requests, try again in 1 s')
  })

  test.each(['idempotency_conflict', 'upstream_unavailable', 'upstream_timeout', 'internal', 'whatever', null])(
    'code %j is the generic line',
    (code) => {
      expect(messageForError(code, null)).toBe(GENERIC_ERROR)
    },
  )

  test('the generic line is exactly the planned text', () => {
    expect(GENERIC_ERROR).toBe('Could not reach the server, try again')
  })
})

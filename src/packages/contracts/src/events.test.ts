import { describe, expect, test } from 'bun:test'
import { z } from 'zod'
import { CreateAlertBody } from './schemas'
import { ErrorBody, StreamEvent, ValidationErrorBody, toValidationIssues } from './events'

const alert = {
  id: '3b1f6a52-8c0e-4d7a-9a3e-0f1b2c3d4e5f',
  symbol: 'BTCUSDT',
  condition: 'crossing_up',
  level: '100000.5',
  note: null,
  status: 'active',
  createdAt: '2026-12-03T10:00:00.000Z',
  triggeredAt: null,
  triggeredPrice: null,
  cancelledAt: null,
}
const triggered = {
  ...alert,
  status: 'triggered',
  triggeredAt: '2026-12-03T10:05:00.000Z',
  triggeredPrice: '100000.50',
}
const cancelled = { ...alert, status: 'cancelled', cancelledAt: '2026-12-03T10:01:00.000Z' }

function parses(schema: { safeParse(v: unknown): { success: boolean } }, v: unknown): boolean {
  return schema.safeParse(v).success
}

describe('StreamEvent', () => {
  test('alert.created carries an id and the full alert', () => {
    const r = StreamEvent.safeParse({ type: 'alert.created', id: 'k3j9x0aa-1', data: alert })
    expect(r.success).toBe(true)
    if (r.success) expect(r.data.type).toBe('alert.created')
  })

  test('alert.cancelled and alert.triggered carry the full alert', () => {
    expect(parses(StreamEvent, { type: 'alert.cancelled', id: 'k3j9x0aa-2', data: cancelled })).toBe(true)
    expect(parses(StreamEvent, { type: 'alert.triggered', id: 'k3j9x0aa-3', data: triggered })).toBe(true)
  })

  test('price carries a price tick and no id', () => {
    const tick = { symbol: 'BTCUSDT', price: '97012.5', ts: '2026-12-03T10:00:00.120Z' }
    const r = StreamEvent.safeParse({ type: 'price', data: tick })
    expect(r.success).toBe(true)
    if (r.success && r.data.type === 'price') expect(r.data.data.price).toBe('97012.5')
  })

  test('resync has no id and no data', () => {
    expect(parses(StreamEvent, { type: 'resync' })).toBe(true)
  })

  test('alert events with a bad id, a bad alert or no id are rejected', () => {
    expect(parses(StreamEvent, { type: 'alert.created', id: 'k3j9x0aa-01', data: alert })).toBe(false)
    expect(parses(StreamEvent, { type: 'alert.created', data: alert })).toBe(false)
    expect(parses(StreamEvent, { type: 'alert.created', id: 'k3j9x0aa-1', data: { ...alert, level: 5 } })).toBe(false)
  })

  test('price with an invalid tick is rejected', () => {
    expect(parses(StreamEvent, { type: 'price', data: { symbol: 'BTCUSDT', price: '0', ts: '2026-12-03T10:00:00.120Z' } })).toBe(false)
    expect(parses(StreamEvent, { type: 'price' })).toBe(false)
  })

  test('an unknown event type is rejected', () => {
    expect(parses(StreamEvent, { type: 'alert.deleted', id: 'k3j9x0aa-1', data: alert })).toBe(false)
    expect(parses(StreamEvent, {})).toBe(false)
    expect(parses(StreamEvent, null)).toBe(false)
  })
})

describe('ErrorBody', () => {
  test('business error body: code and detail', () => {
    expect(parses(ErrorBody, { code: 'level_already_crossed', detail: 'Level is already crossed' })).toBe(true)
  })

  test('validation error body: code, detail and issues with path and message', () => {
    const body = {
      code: 'validation_failed',
      detail: 'Invalid request',
      issues: [{ path: 'level', message: 'Invalid level' }],
    }
    expect(parses(ValidationErrorBody, body)).toBe(true)
    expect(parses(ErrorBody, body)).toBe(true)
  })

  test('the whole-body issue path is the empty string', () => {
    expect(parses(ValidationErrorBody, { code: 'validation_failed', detail: 'x', issues: [{ path: '', message: 'm' }] })).toBe(true)
  })

  test('validation body needs code validation_failed and well-formed issues', () => {
    expect(parses(ValidationErrorBody, { code: 'other', detail: 'x', issues: [] })).toBe(false)
    expect(parses(ValidationErrorBody, { code: 'validation_failed', detail: 'x' })).toBe(false)
    expect(parses(ValidationErrorBody, { code: 'validation_failed', detail: 'x', issues: [{ path: 'a' }] })).toBe(false)
    expect(parses(ValidationErrorBody, { code: 'validation_failed', detail: 'x', issues: [{ path: ['a'], message: 'm' }] })).toBe(false)
  })

  test('bodies without code or detail are rejected', () => {
    expect(parses(ErrorBody, { code: 'x' })).toBe(false)
    expect(parses(ErrorBody, { detail: 'x' })).toBe(false)
    expect(parses(ErrorBody, { code: 1, detail: 'x' })).toBe(false)
  })
})

describe('toValidationIssues', () => {
  test('maps zod issues to dot-joined paths and messages', () => {
    const r = CreateAlertBody.safeParse({ symbol: 'BTCUSDT', condition: 'crossing_up', level: '0' })
    expect(r.success).toBe(false)
    if (!r.success) {
      const issues = toValidationIssues(r.error)
      expect(issues.length).toBeGreaterThan(0)
      expect(issues[0]?.path).toBe('level')
      expect(typeof issues[0]?.message).toBe('string')
    }
  })

  test('uses the empty path for an error on the whole body', () => {
    const r = CreateAlertBody.safeParse('not an object')
    expect(r.success).toBe(false)
    if (!r.success) expect(toValidationIssues(r.error)[0]?.path).toBe('')
  })

  test('joins nested paths with dots', () => {
    const r = z.object({ a: z.object({ b: z.array(z.string()) }) }).safeParse({ a: { b: ['x', 1] } })
    expect(r.success).toBe(false)
    if (!r.success) expect(toValidationIssues(r.error)[0]?.path).toBe('a.b.1')
  })
})

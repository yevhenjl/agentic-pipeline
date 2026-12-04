import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { fetchSnapshot } from './snapshot'

const BASE = 'http://upstream.test:4000/'
const ALERT = {
  id: '3b1f2c4e-0000-4000-8000-000000000000',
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
const BODY = { lastEventId: 'k3j9x0aa-7', alerts: [ALERT] }

type Call = { url: string; init: RequestInit }

function json(body: unknown, status = 200): Promise<Response> {
  return Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
  )
}

function run(respond: () => Promise<Response>, timeoutMs = 5000) {
  const calls: Call[] = []
  const result = fetchSnapshot('alice', {
    fetch: (url, init) => {
      calls.push({ url, init })
      return respond()
    },
    baseUrl: BASE,
    timeoutMs,
  })
  return { calls, result }
}

describe('fetchSnapshot (FR-037, D30)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  test('success: the parsed snapshot, fetched from /alerts with the uid as X-User-Id', async () => {
    const { calls, result } = run(() => json(BODY))
    await expect(result).resolves.toEqual(BODY)
    expect(calls[0]?.url).toBe('http://upstream.test:4000/alerts')
    expect(new Headers(calls[0]?.init.headers).get('x-user-id')).toBe('alice')
    expect(calls[0]?.init.method ?? 'GET').toBe('GET')
  })

  test('no answer within the timeout: null', async () => {
    const { result } = run(() => new Promise<Response>(() => undefined), 5000)
    await vi.advanceTimersByTimeAsync(4999)
    let settled = false
    void result.then(() => {
      settled = true
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await expect(result).resolves.toBeNull()
  })

  test('the timeout aborts the request', async () => {
    const { calls, result } = run(() => new Promise<Response>(() => undefined), 5000)
    await vi.advanceTimersByTimeAsync(5000)
    await result
    expect(calls[0]?.init.signal?.aborted).toBe(true)
  })

  test('connection refused: null', async () => {
    const { result } = run(() => Promise.reject(new TypeError('fetch failed')))
    await expect(result).resolves.toBeNull()
  })

  test.each([401, 429, 500, 502])('status %i: null', async (status) => {
    const { result } = run(() => json({ code: 'x', detail: 'y' }, status))
    await expect(result).resolves.toBeNull()
  })

  test.each([
    ['not JSON', () => Promise.resolve(new Response('<html>', { status: 200 }))],
    ['wrong shape', () => json({ alerts: 'x' })],
    ['alert with status "x"', () => json({ ...BODY, alerts: [{ ...ALERT, status: 'x' }] })],
    ['bad lastEventId', () => json({ ...BODY, lastEventId: 'nope' })],
  ])('invalid body (%s): null', async (_name, respond) => {
    const { result } = run(respond)
    await expect(result).resolves.toBeNull()
  })

  test('the timer is cleared after an answer', async () => {
    const { result } = run(() => json(BODY))
    await result
    expect(vi.getTimerCount()).toBe(0)
  })
})

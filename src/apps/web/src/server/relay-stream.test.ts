import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createRelay } from './relay'

type FakeFetch = (input: string, init: RequestInit) => Promise<Response>

const BASE = 'http://upstream.test:4000'
const encoder = new TextEncoder()

function req(init: RequestInit = {}): Request {
  return new Request('http://web.test/api/alerts/stream', init)
}

/** An upstream whose body the test feeds by hand. */
function liveUpstream(headers: Record<string, string> = { 'content-type': 'text/event-stream; charset=utf-8' }) {
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c
    },
  })
  const calls: { url: string; init: RequestInit }[] = []
  const fetch: FakeFetch = (url, init) => {
    calls.push({ url, init })
    return Promise.resolve(new Response(body, { status: 200, headers }))
  }
  return {
    calls,
    fetch,
    push: (text: string) => controller?.enqueue(encoder.encode(text)),
    end: () => controller?.close(),
  }
}

describe('stream relay (FR-036, D29)', () => {
  test('GET /alerts/stream with the cookie identity and the forwarded Last-Event-ID', async () => {
    const upstream = liveUpstream()
    const relay = createRelay({ fetch: upstream.fetch, baseUrl: BASE, timeoutMs: 5000 })
    await relay.forwardStream(
      req({ headers: { cookie: 'uid=alice', 'last-event-id': 'k3j9x0aa-7', 'x-user-id': 'bob' } }),
      '/alerts/stream',
    )
    const call = upstream.calls[0]
    expect(call?.url).toBe(`${BASE}/alerts/stream`)
    const headers = new Headers(call?.init.headers)
    expect(headers.get('x-user-id')).toBe('alice')
    expect(headers.get('last-event-id')).toBe('k3j9x0aa-7')
  })

  test('chunks reach the browser before the upstream ends', async () => {
    const upstream = liveUpstream()
    const relay = createRelay({ fetch: upstream.fetch, baseUrl: BASE, timeoutMs: 5000 })
    const response = await relay.forwardStream(req({ headers: { cookie: 'uid=alice' } }), '/alerts/stream')
    expect(response.status).toBe(200)
    const reader = response.body?.getReader()
    upstream.push('event: resync\n\n')
    const first = await reader?.read()
    expect(new TextDecoder().decode(first?.value)).toBe('event: resync\n\n')
    upstream.push(': hb\n\n')
    const second = await reader?.read()
    expect(new TextDecoder().decode(second?.value)).toBe(': hb\n\n')
    upstream.end()
    expect((await reader?.read())?.done).toBe(true)
  })

  test('the stream is not buffered or transformed on its way: no-cache, no-transform, X-Accel-Buffering no', async () => {
    const upstream = liveUpstream()
    const relay = createRelay({ fetch: upstream.fetch, baseUrl: BASE, timeoutMs: 5000 })
    const response = await relay.forwardStream(req({ headers: { cookie: 'uid=alice' } }), '/alerts/stream')
    expect(response.headers.get('content-type')).toBe('text/event-stream; charset=utf-8')
    expect(response.headers.get('cache-control')).toBe('no-cache, no-transform')
    expect(response.headers.get('x-accel-buffering')).toBe('no')
  })

  test('the browser aborting aborts the upstream request', async () => {
    const upstream = liveUpstream()
    const relay = createRelay({ fetch: upstream.fetch, baseUrl: BASE, timeoutMs: 5000 })
    const browser = new AbortController()
    await relay.forwardStream(req({ headers: { cookie: 'uid=alice' }, signal: browser.signal }), '/alerts/stream')
    const signal = upstream.calls[0]?.init.signal
    expect(signal?.aborted).toBe(false)
    browser.abort()
    expect(signal?.aborted).toBe(true)
  })

  test('a browser that already aborted aborts the upstream request at once', async () => {
    const upstream = liveUpstream()
    const relay = createRelay({ fetch: upstream.fetch, baseUrl: BASE, timeoutMs: 5000 })
    const browser = new AbortController()
    browser.abort()
    await relay.forwardStream(req({ signal: browser.signal }), '/alerts/stream').catch(() => undefined)
    expect(upstream.calls[0]?.init.signal?.aborted).toBe(true)
  })

  test('a refused upstream gives 502 upstream_unavailable', async () => {
    const relay = createRelay({
      fetch: () => Promise.reject(new TypeError('fetch failed')),
      baseUrl: BASE,
      timeoutMs: 5000,
    })
    const response = await relay.forwardStream(req(), '/alerts/stream')
    expect(response.status).toBe(502)
    const body: { code: string } = await response.json()
    expect(body.code).toBe('upstream_unavailable')
  })

  test('an upstream refusal such as 429 passes through with its body', async () => {
    const relay = createRelay({
      fetch: () =>
        Promise.resolve(
          new Response('{"code":"too_many_streams","detail":"x"}', {
            status: 429,
            headers: { 'content-type': 'application/json; charset=utf-8' },
          }),
        ),
      baseUrl: BASE,
      timeoutMs: 5000,
    })
    const response = await relay.forwardStream(req({ headers: { cookie: 'uid=alice' } }), '/alerts/stream')
    expect(response.status).toBe(429)
    expect(await response.text()).toContain('too_many_streams')
  })

  describe('header timeout', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    test('no response headers within 5 s gives 504 upstream_timeout and aborts the request', async () => {
      let signal: AbortSignal | undefined
      const relay = createRelay({
        fetch: (_input, init) => {
          signal = init.signal ?? undefined
          return new Promise<Response>(() => undefined)
        },
        baseUrl: BASE,
        timeoutMs: 5000,
      })
      const pending = relay.forwardStream(req(), '/alerts/stream')
      await vi.advanceTimersByTimeAsync(5000)
      const response = await pending
      expect(response.status).toBe(504)
      const body: { code: string } = await response.json()
      expect(body.code).toBe('upstream_timeout')
      expect(signal?.aborted).toBe(true)
    })

    test('an open stream is not cut by the header timeout', async () => {
      const upstream = liveUpstream()
      const relay = createRelay({ fetch: upstream.fetch, baseUrl: BASE, timeoutMs: 5000 })
      await relay.forwardStream(req({ headers: { cookie: 'uid=alice' } }), '/alerts/stream')
      await vi.advanceTimersByTimeAsync(60_000)
      expect(upstream.calls[0]?.init.signal?.aborted).toBe(false)
    })
  })
})

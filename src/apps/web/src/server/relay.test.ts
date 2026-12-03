import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { alertPath, createRelay } from './relay'

type FetchCall = { url: string; init: RequestInit }
type FakeFetch = (input: string, init: RequestInit) => Promise<Response>

const BASE = 'http://upstream.test:4000'
const ID = '3b1f2c4e-0000-4000-8000-000000000000'

function recorder(respond: () => Promise<Response>) {
  const calls: FetchCall[] = []
  const fetch: FakeFetch = (input, init) => {
    calls.push({ url: input, init })
    return respond()
  }
  return { calls, fetch }
}

function ok(): Promise<Response> {
  return Promise.resolve(new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }))
}

function sent(call: FetchCall | undefined): Headers {
  return new Headers(call?.init.headers)
}

function relayWith(respond: () => Promise<Response>, timeoutMs = 5000) {
  const { calls, fetch } = recorder(respond)
  return { calls, relay: createRelay({ fetch, baseUrl: BASE, timeoutMs }) }
}

function req(path: string, init: RequestInit = {}): Request {
  return new Request(`http://web.test${path}`, init)
}

describe('relay identity (FR-003, T1)', () => {
  test('X-User-Id sent by the browser is dropped when there is no cookie', async () => {
    const { calls, relay } = relayWith(ok)
    await relay.forward(req('/api/alerts', { headers: { 'x-user-id': 'bob' } }), '/alerts')
    expect(sent(calls[0]).has('x-user-id')).toBe(false)
  })

  test('the header is set from a valid cookie and replaces the browser header', async () => {
    const { calls, relay } = relayWith(ok)
    await relay.forward(
      req('/api/alerts', { headers: { cookie: 'uid=alice', 'x-user-id': 'bob' } }),
      '/alerts',
    )
    expect(sent(calls[0]).get('x-user-id')).toBe('alice')
  })

  test.each(['uid=a b', 'uid=', `uid=${'x'.repeat(65)}`, 'theme=dark'])(
    'no header for the cookie header %j, even with a browser header',
    async (cookie) => {
      const { calls, relay } = relayWith(ok)
      await relay.forward(
        req('/api/alerts', { headers: { cookie, 'x-user-id': 'bob' } }),
        '/alerts',
      )
      expect(sent(calls[0]).has('x-user-id')).toBe(false)
    },
  )
})

describe('relay request forwarding (FR-035)', () => {
  test('Idempotency-Key, Content-Type and Last-Event-ID are forwarded', async () => {
    const { calls, relay } = relayWith(ok)
    await relay.forward(
      req('/api/alerts', {
        method: 'POST',
        body: '{}',
        headers: {
          'idempotency-key': 'key-12345678',
          'content-type': 'application/json',
          'last-event-id': 'k3j9x0aa-7',
        },
      }),
      '/alerts',
    )
    const headers = sent(calls[0])
    expect(headers.get('idempotency-key')).toBe('key-12345678')
    expect(headers.get('content-type')).toBe('application/json')
    expect(headers.get('last-event-id')).toBe('k3j9x0aa-7')
  })

  test('cookies and all other headers are not forwarded', async () => {
    const { calls, relay } = relayWith(ok)
    await relay.forward(
      req('/api/alerts', {
        headers: {
          cookie: 'uid=alice; theme=dark',
          authorization: 'Bearer secret',
          accept: 'text/html',
          'user-agent': 'x',
          'x-forwarded-for': '10.0.0.1',
          origin: 'http://evil.test',
        },
      }),
      '/alerts',
    )
    const names = [...sent(calls[0]).keys()].sort()
    expect(names).toEqual(['x-user-id'])
  })

  test('method, URL and body are forwarded raw', async () => {
    const { calls, relay } = relayWith(ok)
    const raw = '{ "level" : "100000.0",\n "note":"  x " }'
    await relay.forward(
      req('/api/alerts', { method: 'POST', body: raw, headers: { 'content-type': 'application/json' } }),
      '/alerts',
    )
    expect(calls[0]?.url).toBe(`${BASE}/alerts`)
    expect(calls[0]?.init.method).toBe('POST')
    expect(await new Response(calls[0]?.init.body).text()).toBe(raw)
  })

  test('DELETE goes to the given upstream path without a body', async () => {
    const { calls, relay } = relayWith(ok)
    await relay.forward(req(`/api/alerts/${ID}`, { method: 'DELETE' }), `/alerts/${ID}`)
    expect(calls[0]?.url).toBe(`${BASE}/alerts/${ID}`)
    expect(calls[0]?.init.method).toBe('DELETE')
    expect(calls[0]?.init.body ?? null).toBeNull()
  })

  test('GET has no body', async () => {
    const { calls, relay } = relayWith(ok)
    await relay.forward(req('/api/alerts'), '/alerts')
    expect(calls[0]?.init.method).toBe('GET')
    expect(calls[0]?.init.body ?? null).toBeNull()
  })

  test('a base URL with a trailing slash does not double the slash', async () => {
    const calls: FetchCall[] = []
    const relay = createRelay({
      fetch: (input, init) => {
        calls.push({ url: input, init })
        return ok()
      },
      baseUrl: `${BASE}/`,
      timeoutMs: 5000,
    })
    await relay.forward(req('/api/alerts'), '/alerts')
    expect(calls[0]?.url).toBe(`${BASE}/alerts`)
  })
})

describe('relay response pass-through (FR-035)', () => {
  const retryAfter: Record<string, string> = { 'retry-after': '3' }
  const cases: [number, string, Record<string, string>][] = [
    [201, '{"id":"x"}', {}],
    [401, '{"code":"unauthenticated","detail":"no"}', {}],
    [409, '{"code":"idempotency_conflict","detail":"no"}', {}],
    [413, '{"code":"payload_too_large","detail":"no"}', {}],
    [422, '{"code":"validation_failed","detail":"no","issues":[]}', {}],
    [429, '{"code":"rate_limited","detail":"no"}', retryAfter],
  ]
  test.each(cases)('status %i, Content-Type, Retry-After and body pass through unchanged', async (status, body, extra) => {
    const { relay } = relayWith(() =>
      Promise.resolve(
        new Response(body, {
          status,
          headers: { 'content-type': 'application/json; charset=utf-8', ...extra },
        }),
      ),
    )
    const response = await relay.forward(req('/api/alerts'), '/alerts')
    expect(response.status).toBe(status)
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8')
    expect(response.headers.get('retry-after')).toBe(extra['retry-after'] ?? null)
    expect(await response.text()).toBe(body)
  })

  test('other upstream headers are not passed on', async () => {
    const { relay } = relayWith(() =>
      Promise.resolve(
        new Response('{}', {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'set-cookie': 'uid=evil',
            'x-powered-by': 'Express',
            server: 'internal',
          },
        }),
      ),
    )
    const response = await relay.forward(req('/api/alerts'), '/alerts')
    expect(response.headers.has('set-cookie')).toBe(false)
    expect(response.headers.has('x-powered-by')).toBe(false)
    expect(response.headers.has('server')).toBe(false)
  })

  test('a body-less upstream answer stays body-less', async () => {
    const { relay } = relayWith(() => Promise.resolve(new Response(null, { status: 204 })))
    const response = await relay.forward(req('/api/alerts'), '/alerts')
    expect(response.status).toBe(204)
    expect(response.body).toBeNull()
  })
})

describe('relay upstream failures (FR-035, T16)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  test('no response headers within 5 s gives 504 upstream_timeout and aborts the request', async () => {
    let signal: AbortSignal | undefined
    const hanging = createRelay({
      fetch: (_input, init) => {
        signal = init.signal ?? undefined
        return new Promise<Response>(() => undefined)
      },
      baseUrl: BASE,
      timeoutMs: 5000,
    })
    const pending = hanging.forward(req('/api/alerts'), '/alerts')
    await vi.advanceTimersByTimeAsync(4999)
    expect(signal?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    const response = await pending
    expect(response.status).toBe(504)
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8')
    const body = (await response.json()) as { code: string; detail: string }
    expect(body.code).toBe('upstream_timeout')
    expect(body.detail).toEqual(expect.any(String))
    expect(Object.keys(body).sort()).toEqual(['code', 'detail'])
    expect(signal?.aborted).toBe(true)
  })

  test('the timeout is the configured one', async () => {
    const { relay } = relayWith(() => new Promise<Response>(() => undefined), 100)
    const pending = relay.forward(req('/api/alerts'), '/alerts')
    await vi.advanceTimersByTimeAsync(100)
    expect((await pending).status).toBe(504)
  })

  test('the timer is cleared once headers arrive, so a slow body is not cut', async () => {
    let signal: AbortSignal | undefined
    const relay = createRelay({
      fetch: (_input, init) => {
        signal = init.signal ?? undefined
        return ok()
      },
      baseUrl: BASE,
      timeoutMs: 5000,
    })
    const response = await relay.forward(req('/api/alerts'), '/alerts')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(signal?.aborted).toBe(false)
    expect(response.status).toBe(200)
  })

  test.each([
    ['connection refused', { code: 'ECONNREFUSED', address: '127.0.0.1', port: 4000 }],
    ['connection reset', { code: 'ECONNRESET', address: '127.0.0.1', port: 4000 }],
    ['DNS failure', { code: 'ENOTFOUND', hostname: 'upstream.test' }],
  ])('%s gives 502 upstream_unavailable without upstream address or stack', async (_name, cause) => {
    const failure = new TypeError('fetch failed', { cause })
    const { relay } = relayWith(() => Promise.reject(failure))
    const response = await relay.forward(req('/api/alerts'), '/alerts')
    expect(response.status).toBe(502)
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8')
    const text = await response.text()
    const body = JSON.parse(text) as { code: string; detail: string }
    expect(body.code).toBe('upstream_unavailable')
    expect(Object.keys(body).sort()).toEqual(['code', 'detail'])
    for (const leak of ['127.0.0.1', '4000', 'upstream.test', 'ECONN', 'ENOTFOUND', 'fetch failed', ' at ']) {
      expect(text).not.toContain(leak)
    }
  })

  test('the 504 body does not contain the upstream address either', async () => {
    const { relay } = relayWith(() => new Promise<Response>(() => undefined))
    const pending = relay.forward(req('/api/alerts'), '/alerts')
    await vi.advanceTimersByTimeAsync(5000)
    const text = await (await pending).text()
    expect(text).not.toContain('upstream.test')
    expect(text).not.toContain('4000')
  })
})

describe('alertPath (path traversal, T17)', () => {
  test('a UUID is mapped to the fixed upstream route', () => {
    expect(alertPath(ID)).toBe(`/alerts/${ID}`)
  })

  test('a non-UUID id made of safe characters is left to the alerts API (422)', () => {
    expect(alertPath('abc')).toBe('/alerts/abc')
  })

  test.each(['..', '.', '%2e%2e', '../__test/ticks', '..%2F__test%2Fticks', 'a/b', 'a\\b', '', 'a b', 'a?x=1', 'a#b', 'a%2Fb'])(
    'the id %j is not mapped',
    (id) => {
      expect(alertPath(id)).toBeNull()
    },
  )
})

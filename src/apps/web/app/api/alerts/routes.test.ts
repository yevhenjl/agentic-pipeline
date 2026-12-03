import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { DELETE } from './[id]/route'
import { GET, POST } from './route'

const ID = '3b1f2c4e-0000-4000-8000-000000000000'

type FetchMock = (input: string, init: RequestInit) => Promise<Response>
let upstream: ReturnType<typeof vi.fn<FetchMock>>

beforeEach(() => {
  upstream = vi.fn<FetchMock>(async () => new Response('{}', { status: 200 }))
  vi.stubGlobal('fetch', upstream)
  vi.stubEnv('ALERTS_API_URL', '')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

function req(path: string, init: RequestInit = {}): Request {
  return new Request(`http://web.test${path}`, init)
}

function params(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) }
}

describe('relay routes', () => {
  test('GET /api/alerts relays to GET /alerts on the default upstream with the cookie identity', async () => {
    const response = await GET(req('/api/alerts', { headers: { cookie: 'uid=alice' } }))
    expect(response.status).toBe(200)
    const [url, init] = upstream.mock.calls[0] ?? []
    expect(url).toBe('http://127.0.0.1:4000/alerts')
    expect(init?.method).toBe('GET')
    expect(new Headers(init?.headers).get('x-user-id')).toBe('alice')
  })

  test('POST /api/alerts relays the body to POST /alerts', async () => {
    await POST(
      req('/api/alerts', {
        method: 'POST',
        body: '{"level":"1"}',
        headers: { cookie: 'uid=alice', 'idempotency-key': 'key-12345678' },
      }),
    )
    const [url, init] = upstream.mock.calls[0] ?? []
    expect(url).toBe('http://127.0.0.1:4000/alerts')
    expect(init?.method).toBe('POST')
    expect(await new Response(init?.body).text()).toBe('{"level":"1"}')
    expect(new Headers(init?.headers).get('idempotency-key')).toBe('key-12345678')
  })

  test('DELETE /api/alerts/[id] relays to DELETE /alerts/:id', async () => {
    await DELETE(req(`/api/alerts/${ID}`, { method: 'DELETE', headers: { cookie: 'uid=alice' } }), params(ID))
    const [url, init] = upstream.mock.calls[0] ?? []
    expect(url).toBe(`http://127.0.0.1:4000/alerts/${ID}`)
    expect(init?.method).toBe('DELETE')
  })

  test('ALERTS_API_URL decides the upstream', async () => {
    vi.stubEnv('ALERTS_API_URL', 'http://127.0.0.1:4555')
    await GET(req('/api/alerts'))
    expect(upstream.mock.calls[0]?.[0]).toBe('http://127.0.0.1:4555/alerts')
  })

  test('a non-UUID id made of safe characters reaches the alerts API (422 comes from there)', async () => {
    upstream.mockResolvedValueOnce(new Response('{"code":"validation_failed"}', { status: 422 }))
    const response = await DELETE(req('/api/alerts/abc', { method: 'DELETE' }), params('abc'))
    expect(response.status).toBe(422)
    expect(upstream.mock.calls[0]?.[0]).toBe('http://127.0.0.1:4000/alerts/abc')
  })

  test.each(['..', '%2e%2e', '../__test/ticks', '..%2F__test%2Fticks', 'a/b'])(
    'DELETE with the non-UUID id %j is 422 in the API error shape and never reaches the alerts API (US2 #12)',
    async (id) => {
      const response = await DELETE(req('/api/alerts/x', { method: 'DELETE' }), params(id))
      expect(response.status).toBe(422)
      expect(response.headers.get('content-type')).toMatch(/^application\/json/)
      expect(await response.json()).toEqual({
        code: 'validation_failed',
        detail: 'Alert id must be a UUID v4',
        issues: [{ path: 'id', message: 'Must be a UUID v4' }],
      })
      expect(upstream).not.toHaveBeenCalled()
    },
  )
})

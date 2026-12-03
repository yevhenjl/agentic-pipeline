import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { GET } from './route'

type FetchMock = (input: string, init: RequestInit) => Promise<Response>
let upstream: ReturnType<typeof vi.fn<FetchMock>>

beforeEach(() => {
  upstream = vi.fn<FetchMock>(() =>
    Promise.resolve(
      new Response('event: resync\n\n', {
        status: 200,
        headers: { 'content-type': 'text/event-stream; charset=utf-8' },
      }),
    ),
  )
  vi.stubGlobal('fetch', upstream)
  vi.stubEnv('ALERTS_API_URL', '')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('GET /api/alerts/stream', () => {
  test('relays to GET /alerts/stream with the cookie identity and Last-Event-ID', async () => {
    const response = await GET(
      new Request('http://web.test/api/alerts/stream', {
        headers: { cookie: 'uid=alice', 'last-event-id': 'k3j9x0aa-7' },
      }),
    )
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('event: resync\n\n')
    const [url, init] = upstream.mock.calls[0] ?? []
    expect(url).toBe('http://127.0.0.1:4000/alerts/stream')
    const headers = new Headers(init?.headers)
    expect(headers.get('x-user-id')).toBe('alice')
    expect(headers.get('last-event-id')).toBe('k3j9x0aa-7')
  })

  test('a refused upstream is 502', async () => {
    upstream.mockRejectedValueOnce(new TypeError('fetch failed'))
    const response = await GET(new Request('http://web.test/api/alerts/stream'))
    expect(response.status).toBe(502)
  })
})

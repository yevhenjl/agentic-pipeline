import { describe, expect, test } from 'vitest'
import { createFetchTransport } from './transport'

type Call = { url: string; init: RequestInit }

function recorder(respond: () => Promise<Response>) {
  const calls: Call[] = []
  const fetcher = (url: string, init: RequestInit): Promise<Response> => {
    calls.push({ url, init })
    return respond()
  }
  return { calls, transport: createFetchTransport(fetcher) }
}

function bodyOf(...chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      controller.close()
    },
  })
}

const SNAPSHOT = {
  lastEventId: 'k3j9x0aa-7',
  alerts: [],
}

describe('createFetchTransport.openStream (FR-039, D32)', () => {
  test('GET /api/alerts/stream with Last-Event-ID and the abort signal', async () => {
    const { calls, transport } = recorder(() => Promise.resolve(new Response(bodyOf(), { status: 200 })))
    const controller = new AbortController()
    await transport.openStream('k3j9x0aa-7', controller.signal)
    expect(calls[0]?.url).toBe('/api/alerts/stream')
    expect(calls[0]?.init.method ?? 'GET').toBe('GET')
    const headers = new Headers(calls[0]?.init.headers)
    expect(headers.get('last-event-id')).toBe('k3j9x0aa-7')
    expect(headers.get('accept')).toBe('text/event-stream')
    expect(calls[0]?.init.signal).toBe(controller.signal)
  })

  test('reads text chunks and then done', async () => {
    const encoder = new TextEncoder()
    const { transport } = recorder(() =>
      Promise.resolve(new Response(bodyOf(encoder.encode('event: resync\n\n'), encoder.encode(': hb\n\n')), { status: 200 })),
    )
    const reader = await transport.openStream('k3j9x0aa-7', new AbortController().signal)
    expect(await reader.read()).toEqual({ done: false, text: 'event: resync\n\n' })
    expect(await reader.read()).toEqual({ done: false, text: ': hb\n\n' })
    expect(await reader.read()).toEqual({ done: true })
  })

  test('a multi-byte character split across two chunks is decoded whole', async () => {
    const bytes = new TextEncoder().encode('—')
    const { transport } = recorder(() =>
      Promise.resolve(new Response(bodyOf(bytes.slice(0, 1), bytes.slice(1)), { status: 200 })),
    )
    const reader = await transport.openStream('k3j9x0aa-7', new AbortController().signal)
    let text = ''
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      text += chunk.text
    }
    expect(text).toBe('—')
  })

  test.each([429, 502, 504, 401])('status %i rejects', async (status) => {
    const { transport } = recorder(() => Promise.resolve(new Response('{}', { status })))
    await expect(transport.openStream('k3j9x0aa-7', new AbortController().signal)).rejects.toThrow(
      `stream answered ${String(status)}`,
    )
  })

  test('a 200 without a body rejects', async () => {
    const { transport } = recorder(() => Promise.resolve(new Response(null, { status: 200 })))
    await expect(transport.openStream('k3j9x0aa-7', new AbortController().signal)).rejects.toThrow(
      'stream answered 200',
    )
  })

  test('a network error rejects', async () => {
    const { transport } = recorder(() => Promise.reject(new TypeError('fetch failed')))
    await expect(transport.openStream('k3j9x0aa-7', new AbortController().signal)).rejects.toThrow('fetch failed')
  })
})

describe('createFetchTransport.fetchSnapshot (FR-040, D33)', () => {
  const ok = (body: unknown, status = 200) => () => Promise.resolve(new Response(JSON.stringify(body), { status }))

  test('GET /api/alerts without cache, and the valid list', async () => {
    const { calls, transport } = recorder(ok(SNAPSHOT))
    const controller = new AbortController()
    expect(await transport.fetchSnapshot(controller.signal)).toEqual(SNAPSHOT)
    expect(calls[0]?.url).toBe('/api/alerts')
    expect(calls[0]?.init.cache).toBe('no-store')
    expect(calls[0]?.init.signal).toBe(controller.signal)
  })

  test.each([
    ['a non-200 answer', ok({ code: 'x', detail: 'y' }, 503)],
    ['an invalid list', ok({ lastEventId: 'nope', alerts: [] })],
    ['a body that is not JSON', () => Promise.resolve(new Response('<html>', { status: 200 }))],
    ['a network error', () => Promise.reject(new TypeError('fetch failed'))],
  ])('%s is a failed fetch', async (_name, respond) => {
    const { transport } = recorder(respond)
    await expect(transport.fetchSnapshot(new AbortController().signal)).rejects.toBeInstanceOf(Error)
  })
})

import { describe, expect, it, vi } from 'vitest'
import type { FeedHandlers } from './transport'
import { createHttpWsTransport, type SocketLike } from './transport'

class FakeSocket implements SocketLike {
  static instances: FakeSocket[] = []
  onopen: ((event: Event) => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  onclose: ((event: CloseEvent) => void) | null = null
  onerror: ((event: Event) => void) | null = null
  closeCalls = 0
  readonly url: string

  constructor(url: string) {
    this.url = url
    FakeSocket.instances.push(this)
  }

  open(): void {
    this.onopen?.(new Event('open'))
  }

  receive(data: unknown): void {
    this.onmessage?.(new MessageEvent('message', { data }))
  }

  fail(): void {
    this.onerror?.(new Event('error'))
  }

  shut(): void {
    this.onclose?.(new CloseEvent('close'))
  }

  close(): void {
    this.closeCalls += 1
  }
}

function spies() {
  const onOpen = vi.fn<() => void>()
  const onMessage = vi.fn<(raw: string) => void>()
  const onClose = vi.fn<() => void>()
  const handlers: FeedHandlers = { onOpen, onMessage, onClose }
  return { handlers, onOpen, onMessage, onClose }
}

function setup(tournamentId = 'demo', userId = 'demo-user', protocol = 'http:') {
  FakeSocket.instances = []
  const fetchFn = vi.fn<(url: string, init: { headers: Record<string, string> }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>>()
  const transport = createHttpWsTransport({
    tournamentId,
    userId,
    createSocket: (url) => new FakeSocket(url),
    fetch: fetchFn,
    location: { protocol, host: 'localhost:5173' },
  })
  const handlers = spies()
  transport.subscribe(handlers.handlers)
  return { transport, handlers, fetchFn }
}

const last = (): FakeSocket => {
  const socket = FakeSocket.instances.at(-1)
  if (socket === undefined) {
    throw new Error('no socket was created')
  }
  return socket
}

describe('createHttpWsTransport: websocket', () => {
  it('opens ws://<host>/api/tournaments/{id}/ws?user_id=…', () => {
    const { transport } = setup()
    transport.connect()
    expect(last().url).toBe('ws://localhost:5173/api/tournaments/demo/ws?user_id=demo-user')
  })

  it('uses wss on https pages', () => {
    const { transport } = setup('demo', 'demo-user', 'https:')
    transport.connect()
    expect(last().url).toBe('wss://localhost:5173/api/tournaments/demo/ws?user_id=demo-user')
  })

  it('percent-encodes the ids', () => {
    const { transport } = setup('a b', 'x&y')
    transport.connect()
    expect(last().url).toBe('ws://localhost:5173/api/tournaments/a%20b/ws?user_id=x%26y')
  })

  it('forwards open, text messages and close; ignores binary data', () => {
    const { transport, handlers } = setup()
    transport.connect()
    const socket = last()
    socket.open()
    socket.receive('{"a":1}')
    socket.receive(new ArrayBuffer(2))
    socket.shut()
    expect(handlers.onOpen).toHaveBeenCalledTimes(1)
    expect(handlers.onMessage).toHaveBeenCalledTimes(1)
    expect(handlers.onMessage).toHaveBeenCalledWith('{"a":1}')
    expect(handlers.onClose).toHaveBeenCalledTimes(1)
  })

  it('treats an error like a close and reports a connection loss once', () => {
    const { transport, handlers } = setup()
    transport.connect()
    const socket = last()
    socket.fail()
    socket.shut()
    expect(handlers.onClose).toHaveBeenCalledTimes(1)
  })

  it('close() closes the socket without notifying and silences it', () => {
    const { transport, handlers } = setup()
    transport.connect()
    const socket = last()
    transport.close()
    expect(socket.closeCalls).toBe(1)
    socket.open()
    socket.receive('x')
    socket.shut()
    expect(handlers.onOpen).not.toHaveBeenCalled()
    expect(handlers.onMessage).not.toHaveBeenCalled()
    expect(handlers.onClose).not.toHaveBeenCalled()
  })

  it('connect() after close() opens a new socket, and a second connect() replaces the first', () => {
    const { transport, handlers } = setup()
    transport.connect()
    transport.close()
    transport.connect()
    const first = FakeSocket.instances[0]
    const second = FakeSocket.instances[1]
    expect(FakeSocket.instances).toHaveLength(2)
    transport.connect()
    expect(second.closeCalls).toBe(1)
    first.open()
    second.receive('old')
    expect(handlers.onOpen).not.toHaveBeenCalled()
    expect(handlers.onMessage).not.toHaveBeenCalled()
  })

  it('does not notify an unsubscribed handler', () => {
    const { transport, handlers } = setup()
    const other = spies()
    const unsubscribe = transport.subscribe(other.handlers)
    unsubscribe()
    transport.connect()
    last().open()
    expect(other.onOpen).not.toHaveBeenCalled()
    expect(handlers.onOpen).toHaveBeenCalledTimes(1)
  })
})

describe('createHttpWsTransport: snapshot', () => {
  it('GETs /api/tournaments/{id}/leaderboard?limit=20 with X-User-Id and resolves with the body', async () => {
    const { transport, fetchFn } = setup()
    fetchFn.mockResolvedValue({ ok: true, status: 200, text: () => Promise.resolve('{"seq":1}') })
    await expect(transport.fetchSnapshot()).resolves.toBe('{"seq":1}')
    expect(fetchFn).toHaveBeenCalledWith('/api/tournaments/demo/leaderboard?limit=20', {
      headers: { 'X-User-Id': 'demo-user' },
    })
  })

  it('rejects on a non-2xx status', async () => {
    const { transport, fetchFn } = setup()
    fetchFn.mockResolvedValue({ ok: false, status: 503, text: () => Promise.resolve('') })
    await expect(transport.fetchSnapshot()).rejects.toThrow('503')
  })

  it('rejects when the request fails', async () => {
    const { transport, fetchFn } = setup()
    fetchFn.mockRejectedValue(new Error('network'))
    await expect(transport.fetchSnapshot()).rejects.toThrow('network')
  })
})

import { afterEach, describe, expect, test } from 'bun:test'
import { PriceTick, type Alert } from '@alerts/contracts'
import net from 'node:net'
import { StreamHub } from '../src/stream/stream-hub'
import { alertOf, startServer, type TestServer } from './support/http-server'
import { dataOf, linesOf, openStream, type SseClient } from './support/sse-client'

let server: TestServer | null = null
let clients: SseClient[] = []
let raw: net.Socket | null = null

afterEach(async () => {
  raw?.destroy()
  raw = null
  for (const client of clients) client.close()
  clients = []
  await server?.app.close()
  server = null
})

async function start(): Promise<TestServer> {
  server = await startServer()
  return server
}

async function open(s: TestServer, user?: string | null, lastEventId?: string): Promise<SseClient> {
  const client = await openStream(s.base, {
    ...(user === undefined ? {} : { user }),
    ...(lastEventId === undefined ? {} : { lastEventId }),
  })
  clients.push(client)
  return client
}

async function waitFor(condition: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('condition not met in time')
    await Bun.sleep(10)
  }
}

const UP_100K = { symbol: 'BTCUSDT', condition: 'crossing_up', level: '100000' }
/** Start prices carry no tick time yet: the hub stamps them with the clock, which still stands at its start. */
const NOW = '2026-12-03T10:00:00.000Z'

describe('GET /alerts/stream: start and refusals', () => {
  test('200 with the stream headers of the contract', async () => {
    const s = await start()
    const client = await open(s)
    expect(client.status).toBe(200)
    expect(client.headers.get('content-type')).toBe('text/event-stream; charset=utf-8')
    expect(client.headers.get('cache-control')).toBe('no-cache, no-transform')
    expect(client.headers.get('x-accel-buffering')).toBe('no')
  })

  test.each([null, '', 'a b', 'x'.repeat(65)])('identity %p → 401 unauthenticated, no stream', async (user) => {
    const s = await start()
    const client = await open(s, user)
    expect(client.status).toBe(401)
    expect(s.scheduler.running(500)).toBe(0)
  })

  test('a stream without Last-Event-ID gets live events only, not the journal', async () => {
    const s = await start()
    await s.create(UP_100K)
    const client = await open(s)
    await s.create({ ...UP_100K, level: '110000' })
    const [frame] = await client.frames(1)
    expect(linesOf(frame ?? '')[0]).toBe(`id: ${s.states.epoch}-2`)
  })

  test('Last-Event-ID within the journal: the missed events are replayed in order, then live ones', async () => {
    const s = await start()
    await s.create(UP_100K)
    await s.create({ ...UP_100K, level: '110000' })
    await s.create({ ...UP_100K, level: '120000' })
    const epoch = s.states.epoch
    const client = await open(s, 'alice', `${epoch}-1`)
    await s.create({ ...UP_100K, level: '130000' })
    const frames = await client.frames(3)
    expect(frames.map((f) => linesOf(f)[0])).toEqual([`id: ${epoch}-2`, `id: ${epoch}-3`, `id: ${epoch}-4`])
  })

  test('Last-Event-ID equal to the newest: nothing replayed, live events follow', async () => {
    const s = await start()
    await s.create(UP_100K)
    const epoch = s.states.epoch
    const client = await open(s, 'alice', `${epoch}-1`)
    await s.create({ ...UP_100K, level: '110000' })
    const [frame] = await client.frames(1)
    expect(linesOf(frame ?? '')[0]).toBe(`id: ${epoch}-2`)
  })

  test('Last-Event-ID <epoch>-0 while the journal starts at 1: everything is replayed', async () => {
    const s = await start()
    await s.create(UP_100K)
    await s.create({ ...UP_100K, level: '110000' })
    const epoch = s.states.epoch
    const client = await open(s, 'alice', `${epoch}-0`)
    expect((await client.frames(2)).map((f) => linesOf(f)[0])).toEqual([`id: ${epoch}-1`, `id: ${epoch}-2`])
  })

  test.each(['garbage', 'zzzzzzzz-1', 'EPOCH-1', ''])(
    'Last-Event-ID %p (malformed or another epoch) → a bare resync frame first, then live events',
    async (lastEventId) => {
      const s = await start()
      await s.create(UP_100K)
      const client = await open(s, 'alice', lastEventId)
      await s.create({ ...UP_100K, level: '110000' })
      const [resync, live] = await client.frames(2)
      expect(resync).toBe('event: resync')
      expect(linesOf(live ?? '')[0]).toBe(`id: ${s.states.epoch}-2`)
    },
  )

  test('Last-Event-ID ahead of the journal → resync', async () => {
    const s = await start()
    await s.create(UP_100K)
    const client = await open(s, 'alice', `${s.states.epoch}-9`)
    expect(await client.frames(1)).toEqual(['event: resync'])
  })
})

describe('GET /alerts/stream: frames and routing', () => {
  test('alert events are id/event/data frames with the full alert; price has no id', async () => {
    const s = await start()
    const client = await open(s)
    const epoch = s.states.epoch

    const created = alertOf(await s.create(UP_100K))
    await s.tick('BTCUSDT', '100000.12', '2026-12-03T11:00:01.000Z')
    await s.cancel(alertOf(await s.create({ ...UP_100K, level: '110000' })).id)

    const frames = await client.frames(4)
    expect(frames.map((f) => linesOf(f).slice(0, 2))).toEqual([
      [`id: ${epoch}-1`, 'event: alert.created'],
      [`id: ${epoch}-2`, 'event: alert.triggered'],
      [`id: ${epoch}-3`, 'event: alert.created'],
      [`id: ${epoch}-4`, 'event: alert.cancelled'],
    ])
    for (const frame of frames) {
      expect(linesOf(frame)).toHaveLength(3)
      expect(linesOf(frame)[2]?.startsWith('data: {')).toBe(true)
    }
    expect(dataOf(frames[0] ?? '')).toEqual(created)
    expect(dataOf(frames[1] ?? '')).toMatchObject({
      id: created.id,
      status: 'triggered',
      triggeredPrice: '100000.12',
      triggeredAt: '2026-12-03T11:00:01.000Z',
    })
    expect(dataOf(frames[3] ?? '')).toMatchObject({ status: 'cancelled' })
    const list = (await s.list()).alerts
    expect(dataOf(frames[1] ?? '')).toEqual(list.find((a: Alert) => a.id === created.id))
  })

  test('a user receives only their own alert events (two users)', async () => {
    const s = await start()
    const alice = await open(s, 'alice')
    const bob = await open(s, 'bob')

    const bobAlert = alertOf(await s.create(UP_100K, 'bob'))
    await s.tick('BTCUSDT', '100001', '2026-12-03T11:00:01.000Z')
    await s.cancel(alertOf(await s.create({ ...UP_100K, level: '120000' }, 'bob')).id, 'bob')
    s.scheduler.run(500)

    // Bob sees his created, triggered, created, cancelled, then prices.
    const bobFrames = await bob.frames(4)
    expect(bobFrames.map((f) => linesOf(f)[1])).toEqual([
      'event: alert.created',
      'event: alert.triggered',
      'event: alert.created',
      'event: alert.cancelled',
    ])
    expect(dataOf(bobFrames[0] ?? '')).toMatchObject({ id: bobAlert.id })
    // Alice's first frames are prices only: nothing of Bob's came through before them.
    const aliceFrames = await alice.frames(3)
    expect(aliceFrames.every((f) => f.startsWith('event: price\n'))).toBe(true)

    await s.create({ ...UP_100K, level: '130000' }, 'alice')
    const [own] = await alice.frames(1)
    expect(linesOf(own ?? '')[0]).toBe(`id: ${s.states.epoch}-1`)
  })
})

describe('GET /alerts/stream: prices (FR-033)', () => {
  test('a new connection gets all three symbols on the first run; later runs send only changes', async () => {
    const s = await start()
    const client = await open(s)
    expect(s.scheduler.running(500)).toBe(1)

    s.scheduler.run(500)
    const first = await client.frames(3)
    expect(first.map((f) => linesOf(f))).toEqual([
      ['event: price', `data: {"symbol":"BTCUSDT","price":"97000","ts":"${NOW}"}`],
      ['event: price', `data: {"symbol":"ETHUSDT","price":"3500","ts":"${NOW}"}`],
      ['event: price', `data: {"symbol":"SOLUSDT","price":"180","ts":"${NOW}"}`],
    ])

    s.scheduler.run(500) // nothing changed: nothing sent
    await s.tick('ETHUSDT', '3501.25', '2026-12-03T11:00:01.000Z')
    s.scheduler.run(500)
    expect(await client.frames(1)).toEqual([
      'event: price\ndata: {"symbol":"ETHUSDT","price":"3501.25","ts":"2026-12-03T11:00:01.000Z"}',
    ])

    // A tick that sets the same price string is not a change.
    await s.tick('ETHUSDT', '3501.25', '2026-12-03T11:00:02.000Z')
    await s.tick('SOLUSDT', '181', '2026-12-03T11:00:02.000Z')
    s.scheduler.run(500)
    expect(await client.frames(1)).toEqual([
      'event: price\ndata: {"symbol":"SOLUSDT","price":"181","ts":"2026-12-03T11:00:02.000Z"}',
    ])
  })

  test('each connection keeps its own record: a second connection gets all three while the first gets none', async () => {
    const s = await start()
    const first = await open(s)
    s.scheduler.run(500)
    await first.frames(3)

    const second = await open(s, 'bob')
    s.scheduler.run(500)
    expect((await second.frames(3)).map((f) => PriceTick.parse(dataOf(f)).symbol)).toEqual([
      'BTCUSDT',
      'ETHUSDT',
      'SOLUSDT',
    ])
    await s.tick('BTCUSDT', '97001', '2026-12-03T11:00:03.000Z')
    s.scheduler.run(500)
    expect((await first.frames(1))[0]).toContain('"price":"97001"')
    expect((await second.frames(1))[0]).toContain('"price":"97001"')
  })
})

describe('GET /alerts/stream: heartbeat and limits (FR-034)', () => {
  test('a comment frame ": hb" is sent when the 10 s timer runs', async () => {
    const s = await start()
    const client = await open(s)
    expect(s.scheduler.running(10_000)).toBe(1)
    s.scheduler.run(10_000)
    expect(await client.frames(1)).toEqual([': hb'])
  })

  test('the 6th concurrent stream of a user is 429 too_many_streams before any stream byte; others are unaffected', async () => {
    const s = await start()
    for (let i = 0; i < 5; i += 1) expect((await open(s)).status).toBe(200)
    const sixth = await open(s)
    expect(sixth.status).toBe(429)
    expect(sixth.headers.get('content-type')).toContain('application/json')
    expect(sixth.headers.get('content-type')).not.toContain('event-stream')
    expect(s.app.get(StreamHub).connectionCount('alice')).toBe(5)
    expect((await open(s, 'bob')).status).toBe(200)
  })

  test('closing a stream frees the slot', async () => {
    const s = await start()
    const streams: SseClient[] = []
    for (let i = 0; i < 5; i += 1) streams.push(await open(s))
    expect((await open(s)).status).toBe(429)
    streams[0]?.close()
    const hub = s.app.get(StreamHub)
    await waitFor(() => hub.connectionCount('alice') === 4)
    expect((await open(s)).status).toBe(200)
  })

  test('a connection whose unsent data exceeds 1 MiB is closed and frees its slot', async () => {
    const s = await start()
    const hub = s.app.get(StreamHub)
    const port = Number(new URL(s.base).port)
    // A raw client that sends the request and then never reads.
    await new Promise<void>((resolve) => {
      raw = net.connect(port, '127.0.0.1', () => {
        raw?.write(`GET /alerts/stream HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nX-User-Id: alice\r\n\r\n`)
        raw?.pause()
        resolve()
      })
    })
    await waitFor(() => hub.connectionCount('alice') === 1)

    const big = alertOf(await s.create(UP_100K))
    let published = 0
    while (hub.connectionCount('alice') === 1 && published < 1000) {
      hub.publish('alice', {
        type: 'alert.created',
        id: `${s.states.epoch}-${published + 1}`,
        data: { ...big, note: 'x'.repeat(64 * 1024) },
      })
      published += 1
    }
    expect(hub.connectionCount('alice')).toBe(0)
    expect(published).toBeLessThan(1000)
  })
})

describe('GET /alerts/stream: shutdown (FR-034)', () => {
  test('closing the application ends every stream and stops the hub timers', async () => {
    const s = await start()
    const alice = await open(s, 'alice')
    const bob = await open(s, 'bob')
    expect(s.scheduler.running(500)).toBe(1)
    expect(s.scheduler.running(10_000)).toBe(1)

    await s.app.close()
    server = null
    expect(await alice.ended()).toBe(true)
    expect(await bob.ended()).toBe(true)
    expect(s.scheduler.running(500)).toBe(0)
    expect(s.scheduler.running(10_000)).toBe(0)
  })
})

import { afterEach, describe, expect, test } from 'bun:test'
import { Alert, AlertListResponse } from '@alerts/contracts'
import type { LoggerService } from '@nestjs/common'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { UserStates } from '../src/alerts/user-states'
import { buildApp } from '../src/build-app'
import { boundAddress } from '../src/common/address'
import { PriceBook } from '../src/prices/price-book'
import { fakeClock, sequentialIds, uuid, type FakeClock } from './support/fakes'

let running: NestExpressApplication | null = null

afterEach(async () => {
  await running?.close()
  running = null
})

interface Server {
  readonly app: NestExpressApplication
  readonly clock: FakeClock
  readonly logs: string[]
  readonly states: UserStates
  call(method: string, path: string, options?: CallOptions): Promise<Reply>
}

interface CallOptions {
  readonly user?: string | null
  readonly key?: string | null
  readonly body?: unknown
  /** Raw body text; wins over `body`. */
  readonly raw?: string
}

interface Reply {
  readonly status: number
  readonly text: string
  readonly json: unknown
  readonly retryAfter: string | null
}

const VALID = { symbol: 'BTCUSDT', condition: 'crossing_up', level: '100000', note: 'tp' }

async function start(random: () => number = () => 0): Promise<Server> {
  const clock = fakeClock()
  const logs: string[] = []
  const app = await buildApp({ clock, newId: sequentialIds(), random }, { logger: false, priceMode: 'manual' })
  const logger: LoggerService = {
    log: (message: unknown) => logs.push(String(message)),
    warn: () => undefined,
    error: () => undefined,
  }
  app.useLogger(logger)
  await app.listen(0, '127.0.0.1')
  running = app
  const base = `http://127.0.0.1:${boundAddress(app.getHttpServer()).port}`

  async function call(method: string, path: string, options: CallOptions = {}): Promise<Reply> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    const user = options.user === undefined ? 'alice' : options.user
    if (user !== null) headers['X-User-Id'] = user
    if (options.key !== undefined && options.key !== null) headers['Idempotency-Key'] = options.key
    const body = options.raw ?? (options.body === undefined ? undefined : JSON.stringify(options.body))
    const res = await fetch(`${base}${path}`, { method, headers, ...(body === undefined ? {} : { body }) })
    const text = await res.text()
    let json: unknown = null
    try {
      json = JSON.parse(text)
    } catch {
      json = null
    }
    return { status: res.status, text, json, retryAfter: res.headers.get('retry-after') }
  }

  return {
    app,
    clock,
    logs,
    get states() {
      return app.get(UserStates)
    },
    call,
  }
}

/** One write per call, spaced so the rate limiter never interferes (200 ms = one token). */
async function create(server: Server, body: unknown, key: string, user = 'alice'): Promise<Reply> {
  server.clock.advance(200)
  return server.call('POST', '/alerts', { body, key, user })
}

function list(reply: Reply): AlertListResponse {
  return AlertListResponse.parse(reply.json)
}

function idOf(reply: Reply): string {
  return Alert.parse(reply.json).id
}

function keysOf(json: unknown): string[] {
  return typeof json === 'object' && json !== null ? Object.keys(json).sort() : []
}

describe('auth guard (FR-004, T2)', () => {
  const badIdentities: (string | null)[] = [null, '', 'a b', 'x'.repeat(65), 'alice;']

  test.each(badIdentities)('identity %p → 401 unauthenticated on POST, GET and DELETE, nothing changes', async (user) => {
    const server = await start()
    const post = await server.call('POST', '/alerts', { user, key: 'key-00001', body: VALID })
    const get = await server.call('GET', '/alerts', { user })
    const del = await server.call('DELETE', `/alerts/${uuid(1)}`, { user })
    for (const reply of [post, get, del]) {
      expect(reply.status).toBe(401)
      expect(reply.json).toMatchObject({ code: 'unauthenticated' })
      expect(keysOf(reply.json)).toEqual(['code', 'detail'])
    }
    expect(list(await server.call('GET', '/alerts')).alerts).toEqual([])
  })

  test('a valid identity is accepted', async () => {
    const server = await start()
    expect((await server.call('GET', '/alerts', { user: 'alice_1-X' })).status).toBe(200)
  })
})

describe('POST /alerts: order of checks (FR-019)', () => {
  test('no identity wins over an oversized body, a missing key and an empty bucket', async () => {
    const server = await start()
    const reply = await server.call('POST', '/alerts', { user: null, raw: 'x'.repeat(5000) })
    expect(reply.status).toBe(401)
  })

  test('an empty bucket wins over a missing key', async () => {
    const server = await start()
    for (let i = 0; i < 10; i += 1) await server.call('DELETE', `/alerts/${uuid(900 + i)}`)
    const reply = await server.call('POST', '/alerts', { body: VALID })
    expect(reply.status).toBe(429)
    expect(reply.json).toMatchObject({ code: 'rate_limited' })
  })

  test('a missing key wins over an invalid body', async () => {
    const server = await start()
    const reply = await server.call('POST', '/alerts', { raw: '{ not json' })
    expect(reply.status).toBe(400)
    expect(reply.json).toMatchObject({ code: 'idempotency_key_required' })
  })

  test('an invalid key format is 400 idempotency_key_required', async () => {
    const server = await start()
    const reply = await server.call('POST', '/alerts', { key: 'short12', body: VALID })
    expect(reply.status).toBe(400)
    expect(reply.json).toMatchObject({ code: 'idempotency_key_required' })
  })

  test('a 5 KiB body is 413 payload_too_large before the schema is checked', async () => {
    const server = await start()
    const reply = await server.call('POST', '/alerts', { key: 'key-00001', raw: JSON.stringify({ level: 1, note: 'x'.repeat(5000) }) })
    expect(reply.status).toBe(413)
    expect(reply.json).toMatchObject({ code: 'payload_too_large' })
  })

  test('malformed JSON is 422 validation_failed with issue path ""', async () => {
    const server = await start()
    const reply = await server.call('POST', '/alerts', { key: 'key-00001', raw: '{ not json' })
    expect(reply.status).toBe(422)
    expect(reply.json).toMatchObject({ code: 'validation_failed', issues: [{ path: '' }] })
  })

  test('a schema violation is 422 with the field path, and nothing is created', async () => {
    const server = await start()
    const reply = await server.call('POST', '/alerts', { key: 'key-00001', body: { ...VALID, level: 100000 } })
    expect(reply.status).toBe(422)
    expect(reply.json).toMatchObject({ code: 'validation_failed', issues: [{ path: 'level' }] })
    expect(list(await server.call('GET', '/alerts')).alerts).toEqual([])
  })
})

describe('POST /alerts: creation and level side', () => {
  test('201 with the alert; GET then lists it', async () => {
    const server = await start()
    const reply = await server.call('POST', '/alerts', { key: 'key-00001', body: { ...VALID, level: '100000.50' } })
    expect(reply.status).toBe(201)
    expect(reply.json).toEqual({
      id: uuid(1),
      symbol: 'BTCUSDT',
      condition: 'crossing_up',
      level: '100000.5',
      note: 'tp',
      status: 'active',
      createdAt: '2026-12-03T10:00:00.000Z',
      triggeredAt: null,
      triggeredPrice: null,
      cancelledAt: null,
    })
    expect(list(await server.call('GET', '/alerts')).alerts).toEqual([Alert.parse(reply.json)])
  })

  test.each([
    ['crossing_up', '97000'],
    ['crossing_up', '90000'],
    ['crossing_down', '97000'],
    ['crossing_down', '98000'],
  ])('%s at %s with last price 97000 → 400 level_already_crossed', async (condition, level) => {
    const server = await start()
    const reply = await server.call('POST', '/alerts', { key: 'key-00001', body: { ...VALID, condition, level } })
    expect(reply.status).toBe(400)
    expect(reply.json).toMatchObject({ code: 'level_already_crossed' })
  })

  test('crossing_up at 97000.00000001 is accepted', async () => {
    const server = await start()
    const reply = await server.call('POST', '/alerts', { key: 'key-00001', body: { ...VALID, level: '97000.00000001' } })
    expect(reply.status).toBe(201)
  })
})

describe('POST /alerts: alert limit', () => {
  test('the 21st active alert is 400 alert_limit_reached; after one cancel a new one is accepted', async () => {
    const server = await start()
    for (let i = 0; i < 20; i += 1) expect((await create(server, VALID, `key-fill-${i}`)).status).toBe(201)
    const rejected = await create(server, VALID, 'key-21st-1')
    expect(rejected.status).toBe(400)
    expect(rejected.json).toMatchObject({ code: 'alert_limit_reached' })

    server.clock.advance(200)
    expect((await server.call('DELETE', `/alerts/${uuid(1)}`)).status).toBe(200)
    expect((await create(server, VALID, 'key-21st-2')).status).toBe(201)
  })

  test('after one trigger a new alert is accepted', async () => {
    const server = await start()
    for (let i = 0; i < 20; i += 1) await create(server, VALID, `key-fill-${i}`)
    server.states.get('alice').book.trigger(uuid(1), '100000', '2026-12-03T10:05:00.000Z')
    expect((await create(server, VALID, 'key-21st-1')).status).toBe(201)
  })
})

describe('POST /alerts: idempotency (FR-017, T7, T8)', () => {
  test('the same key and normalised body → identical status and body, one alert', async () => {
    const server = await start()
    const first = await server.call('POST', '/alerts', { key: 'key-00001', body: VALID })
    const second = await server.call('POST', '/alerts', { key: 'key-00001', body: { ...VALID, level: '100000.0', note: ' tp ' } })
    expect(second.status).toBe(first.status)
    expect(second.text).toBe(first.text)
    expect(list(await server.call('GET', '/alerts')).alerts).toHaveLength(1)
  })

  test('the same key with a different body → 409 idempotency_conflict', async () => {
    const server = await start()
    await server.call('POST', '/alerts', { key: 'key-00001', body: VALID })
    const reply = await server.call('POST', '/alerts', { key: 'key-00001', body: { ...VALID, level: '100001' } })
    expect(reply.status).toBe(409)
    expect(reply.json).toMatchObject({ code: 'idempotency_conflict' })
  })

  test('a stored rejection is replayed', async () => {
    const server = await start()
    const body = { ...VALID, level: '90000' }
    const first = await server.call('POST', '/alerts', { key: 'key-00001', body })
    const second = await server.call('POST', '/alerts', { key: 'key-00001', body })
    expect(first.status).toBe(400)
    expect(second.text).toBe(first.text)
  })

  test('keys are per user: alice and bob use the same key and both get an alert', async () => {
    const server = await start()
    expect((await server.call('POST', '/alerts', { key: 'key-00001', body: VALID, user: 'alice' })).status).toBe(201)
    expect((await server.call('POST', '/alerts', { key: 'key-00001', body: VALID, user: 'bob' })).status).toBe(201)
  })
})

describe('rate limit (FR-018, T18)', () => {
  test('11 writes at one instant: the 11th is 429 rate_limited with Retry-After >= 1', async () => {
    const server = await start()
    for (let i = 0; i < 10; i += 1) expect((await server.call('POST', '/alerts', { key: `key-0000${i}`, body: VALID })).status).toBe(201)
    const reply = await server.call('POST', '/alerts', { key: 'key-00010', body: VALID })
    expect(reply.status).toBe(429)
    expect(reply.json).toMatchObject({ code: 'rate_limited' })
    expect(Number(reply.retryAfter)).toBeGreaterThanOrEqual(1)
  })

  test('after 200 ms exactly one more write is allowed', async () => {
    const server = await start()
    for (let i = 0; i < 10; i += 1) await server.call('DELETE', `/alerts/${uuid(900 + i)}`)
    server.clock.advance(200)
    expect((await server.call('DELETE', `/alerts/${uuid(950)}`)).status).toBe(404)
    expect((await server.call('DELETE', `/alerts/${uuid(951)}`)).status).toBe(429)
  })

  test('replays and DELETEs consume tokens', async () => {
    const server = await start()
    for (let i = 0; i < 9; i += 1) expect((await server.call('POST', '/alerts', { key: 'key-00001', body: VALID })).status).toBe(201)
    expect((await server.call('DELETE', `/alerts/${uuid(1)}`)).status).toBe(200)
    expect((await server.call('POST', '/alerts', { key: 'key-00001', body: VALID })).status).toBe(429)
  })

  test('GET does not consume tokens', async () => {
    const server = await start()
    for (let i = 0; i < 30; i += 1) expect((await server.call('GET', '/alerts')).status).toBe(200)
    for (let i = 0; i < 10; i += 1) expect((await server.call('POST', '/alerts', { key: `key-0000${i}`, body: VALID })).status).toBe(201)
  })

  test('buckets are per user', async () => {
    const server = await start()
    for (let i = 0; i < 11; i += 1) await server.call('DELETE', `/alerts/${uuid(900 + i)}`, { user: 'alice' })
    expect((await server.call('DELETE', `/alerts/${uuid(900)}`, { user: 'bob' })).status).toBe(404)
  })
})

describe('GET /alerts (FR-022)', () => {
  test('before any event: lastEventId <epoch>-0 and an empty list', async () => {
    const server = await start()
    const reply = await server.call('GET', '/alerts')
    expect(reply.status).toBe(200)
    expect(reply.json).toEqual({ lastEventId: '00000000-0', alerts: [] })
  })

  test('the epoch is 8 characters of [0-9a-z] from the injected random source', async () => {
    const server = await start(() => 0.9999)
    expect(list(await server.call('GET', '/alerts')).lastEventId).toBe('zzzzzzzz-0')
  })

  test('alerts are newest first by createdAt, then id descending; lastEventId follows the journal', async () => {
    const server = await start()
    const a = await server.call('POST', '/alerts', { key: 'key-00001', body: VALID })
    const b = await server.call('POST', '/alerts', { key: 'key-00002', body: VALID })
    server.clock.advance(1)
    const c = await server.call('POST', '/alerts', { key: 'key-00003', body: VALID })
    const ids = [a, b, c].map(idOf)
    const snapshot = list(await server.call('GET', '/alerts'))
    expect(snapshot.alerts.map((x) => x.id)).toEqual(ids.toReversed())
    expect(snapshot.lastEventId).toBe('00000000-3')
  })

  test('only the own alerts are listed', async () => {
    const server = await start()
    await server.call('POST', '/alerts', { key: 'key-00001', body: VALID, user: 'alice' })
    expect(list(await server.call('GET', '/alerts', { user: 'bob' }))).toEqual({ lastEventId: '00000000-0', alerts: [] })
  })
})

describe('DELETE /alerts/:id (FR-020, T9)', () => {
  test('an id that is not a UUID v4 → 422 validation_failed', async () => {
    const server = await start()
    const reply = await server.call('DELETE', '/alerts/123')
    expect(reply.status).toBe(422)
    expect(reply.json).toMatchObject({ code: 'validation_failed', issues: [{ path: 'id' }] })
  })

  test('the id format is checked after the rate limit', async () => {
    const server = await start()
    for (let i = 0; i < 10; i += 1) await server.call('DELETE', `/alerts/${uuid(900 + i)}`)
    expect((await server.call('DELETE', '/alerts/123')).status).toBe(429)
  })

  test('an unknown id → 404 alert_not_found', async () => {
    const server = await start()
    const reply = await server.call('DELETE', `/alerts/${uuid(77)}`)
    expect(reply.status).toBe(404)
    expect(reply.json).toMatchObject({ code: 'alert_not_found' })
  })

  test("another user's alert → 404 and the alert is unchanged", async () => {
    const server = await start()
    const created = await server.call('POST', '/alerts', { key: 'key-00001', body: VALID, user: 'alice' })
    const id = idOf(created)
    expect((await server.call('DELETE', `/alerts/${id}`, { user: 'bob' })).status).toBe(404)
    expect(list(await server.call('GET', '/alerts', { user: 'alice' })).alerts[0]?.status).toBe('active')
  })

  test('an active alert → 200 cancelled with cancelledAt and an alert.cancelled journal event', async () => {
    const server = await start()
    const created = await server.call('POST', '/alerts', { key: 'key-00001', body: VALID })
    const id = idOf(created)
    server.clock.advance(2500)
    const reply = await server.call('DELETE', `/alerts/${id}`)
    expect(reply.status).toBe(200)
    expect(reply.json).toMatchObject({ id, status: 'cancelled', cancelledAt: '2026-12-03T10:00:02.500Z' })
    const events = server.states.get('alice').journal.events()
    expect(events.map((e) => [e.type, e.id])).toEqual([
      ['alert.created', '00000000-1'],
      ['alert.cancelled', '00000000-2'],
    ])
  })

  test('cancelling again → 200 with the same body and no new event', async () => {
    const server = await start()
    const created = await server.call('POST', '/alerts', { key: 'key-00001', body: VALID })
    const id = idOf(created)
    const first = await server.call('DELETE', `/alerts/${id}`)
    server.clock.advance(5000)
    const second = await server.call('DELETE', `/alerts/${id}`)
    expect(second.status).toBe(200)
    expect(second.text).toBe(first.text)
    expect(server.states.get('alice').journal.events()).toHaveLength(2)
  })

  test('a triggered alert → 409 alert_not_active', async () => {
    const server = await start()
    const created = await server.call('POST', '/alerts', { key: 'key-00001', body: VALID })
    const id = idOf(created)
    server.states.get('alice').book.trigger(id, '100000.12', '2026-12-03T10:05:00.000Z')
    const reply = await server.call('DELETE', `/alerts/${id}`)
    expect(reply.status).toBe(409)
    expect(reply.json).toMatchObject({ code: 'alert_not_active' })
  })
})

describe('one PriceBook shared by alerts and the price service (ADR-0004)', () => {
  test('a tick ingested through the price service changes the last price that creation checks the level against', async () => {
    const server = await start()
    const crossingDown = { ...VALID, condition: 'crossing_down', level: '98500' }
    // Last price is the start price 97000: a crossing_down at 98500 is already crossed.
    expect((await server.call('POST', '/alerts', { key: 'key-00001', body: crossingDown })).status).toBe(400)

    const tick = await server.call('POST', '/__test/ticks', {
      user: null,
      body: { symbol: 'BTCUSDT', price: '99000', ts: '2026-12-03T10:00:01.000Z' },
    })
    expect(tick.status).toBe(204)

    // After the tick the last price is 99000: the same level is now on the far side for crossing_down ...
    expect((await server.call('POST', '/alerts', { key: 'key-00002', body: crossingDown })).status).toBe(201)
    // ... and a crossing_up at 98500 is the one that is already crossed.
    const up = await server.call('POST', '/alerts', { key: 'key-00003', body: { ...VALID, level: '98500' } })
    expect(up.status).toBe(400)
    expect(up.json).toMatchObject({ code: 'level_already_crossed' })
  })

  test('the app has exactly one PriceBook instance', async () => {
    const server = await start()
    expect(server.app.get(PriceBook, { strict: false })).toBe(server.app.get(PriceBook, { strict: false }))
    await server.call('POST', '/__test/ticks', { user: null, body: { symbol: 'ETHUSDT', price: '3600', ts: '2026-12-03T10:00:01.000Z' } })
    expect(server.app.get(PriceBook, { strict: false }).last('ETHUSDT')?.lastPrice).toBe('3600')
  })
})

describe('logging and error bodies (T14, T16)', () => {
  test('writes are logged with user, alert id and key', async () => {
    const server = await start()
    await server.call('POST', '/alerts', { key: 'key-00001', body: VALID, user: 'alice' })
    expect(server.logs.some((m) => m.includes('alice') && m.includes(uuid(1)) && m.includes('key-00001'))).toBe(true)
    server.logs.length = 0
    await server.call('DELETE', `/alerts/${uuid(1)}`, { user: 'alice' })
    expect(server.logs.some((m) => m.includes('alice') && m.includes(uuid(1)))).toBe(true)
  })

  test('error bodies hold only code, detail (and issues): no stack or internals', async () => {
    const server = await start()
    const replies = [
      await server.call('POST', '/alerts', { key: 'key-00001', raw: '{ not json' }),
      await server.call('POST', '/alerts', { key: 'key-00002', body: { ...VALID, level: '1' } }),
      await server.call('DELETE', `/alerts/${uuid(5)}`),
    ]
    for (const reply of replies) {
      expect(keysOf(reply.json).every((k) => ['code', 'detail', 'issues'].includes(k))).toBe(true)
      expect(reply.text).not.toContain('    at ')
    }
  })
})

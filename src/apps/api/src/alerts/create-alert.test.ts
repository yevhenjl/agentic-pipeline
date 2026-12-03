import { describe, expect, test } from 'bun:test'
import { Readable } from 'node:stream'
import { fakeClock, rejectionOf, sequentialIds, uuid } from '../../test/support/fakes'
import { readBody } from '../common/read-body'
import { PriceBook } from '../prices/price-book'
import { createAlert, type CreateAlertCommand, type CreateAlertDeps } from './create-alert'
import { UserStates } from './user-states'

const KEY = 'key-00001'
const VALID = { symbol: 'BTCUSDT', condition: 'crossing_up', level: '100000', note: 'tp' }

interface Harness {
  readonly states: UserStates
  readonly prices: PriceBook
  readonly logs: string[]
  deps(userId: string): CreateAlertDeps
}

function harness(prices = new PriceBook()): Harness {
  const states = new UserStates(fakeClock(), sequentialIds(), 'k3j9x0aa')
  const logs: string[] = []
  return {
    states,
    prices,
    logs,
    deps: (userId) => ({ state: states.get(userId), prices, log: (m) => logs.push(m), onCreated: () => undefined }),
  }
}

/** A body source that reports how many times it was read. */
function command(
  body: unknown,
  key: string | null = KEY,
  userId = 'alice',
): CreateAlertCommand & { readonly reads: { count: number } } {
  const reads = { count: 0 }
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  return {
    userId,
    idempotencyKey: key ?? undefined,
    reads,
    readBody: (limit) => {
      reads.count += 1
      return readBody(Object.assign(Readable.from([Buffer.from(text)]), { headers: {} }), limit)
    },
  }
}

async function post(h: Harness, body: unknown, key: string | null = KEY, userId = 'alice') {
  return createAlert(command(body, key, userId), h.deps(userId))
}

describe('createAlert: success', () => {
  test('201 with the new active alert; the alert.created event is journaled', async () => {
    const h = harness()
    const res = await post(h, VALID)
    expect(res.status).toBe(201)
    expect(res.body).toEqual({
      id: uuid(1),
      symbol: 'BTCUSDT',
      condition: 'crossing_up',
      level: '100000',
      note: 'tp',
      status: 'active',
      createdAt: '2026-12-03T10:00:00.000Z',
      triggeredAt: null,
      triggeredPrice: null,
      cancelledAt: null,
    })
    const events = h.states.get('alice').journal.events()
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ type: 'alert.created', id: 'k3j9x0aa-1', data: res.body })
  })

  test('unknown fields are ignored and a blank note becomes null', async () => {
    const res = await post(harness(), { ...VALID, note: '   ', extra: 1, userId: 'mallory' })
    expect(res.status).toBe(201)
    expect(res.body).toMatchObject({ note: null })
  })

  test('the write is logged with user, alert id and key', async () => {
    const h = harness()
    await post(h, VALID)
    expect(h.logs).toHaveLength(1)
    expect(h.logs[0]).toContain('alice')
    expect(h.logs[0]).toContain(uuid(1))
    expect(h.logs[0]).toContain(KEY)
  })
})

describe('createAlert: FR-019 order of checks', () => {
  test.each([null, '', 'short12', 'has space ok', 'x'.repeat(65)])(
    'key %p → 400 idempotency_key_required, before the body is read',
    async (key) => {
      const h = harness()
      const cmd = command('{ not json', key)
      expect(await rejectionOf(createAlert(cmd, h.deps('alice')))).toMatchObject({ status: 400, code: 'idempotency_key_required' })
      expect(cmd.reads.count).toBe(0)
    },
  )

  test('a 5 KiB body → 413 before the schema is looked at', async () => {
    const h = harness()
    expect(await rejectionOf(post(h, { ...VALID, level: 'not a level', note: 'x'.repeat(5000) }))).toMatchObject({
      status: 413,
      code: 'payload_too_large',
    })
  })

  test('malformed JSON → 422 validation_failed with issue path ""', async () => {
    expect(await rejectionOf(post(harness(), '{ not json'))).toMatchObject({
      status: 422,
      code: 'validation_failed',
      extra: { issues: [{ path: '' }] },
    })
  })

  test('a schema violation → 422 with the field path (level as a JSON number)', async () => {
    expect(await rejectionOf(post(harness(), { ...VALID, level: 100000 }))).toMatchObject({
      status: 422,
      code: 'validation_failed',
      extra: { issues: [{ path: 'level' }] },
    })
  })

  test('schema before idempotency lookup: an invalid body with a used key is 422, not a replay or conflict', async () => {
    const h = harness()
    await post(h, VALID)
    expect(await rejectionOf(post(h, { ...VALID, symbol: 'XRPUSDT' }))).toMatchObject({ status: 422 })
  })

  test('idempotency lookup before domain: a replay wins over the alert limit, a conflict over the level side', async () => {
    const h = harness()
    const first = await post(h, VALID, 'key-first1')
    for (let i = 0; i < 19; i += 1) await post(h, VALID, `key-fill-${i}`)
    expect(await post(h, VALID, 'key-first1')).toEqual(first)
    expect(await rejectionOf(post(h, { ...VALID, level: '1' }, 'key-first1'))).toMatchObject({
      status: 409,
      code: 'idempotency_conflict',
    })
  })
})

describe('createAlert: domain outcomes', () => {
  test('21st active alert → 400 alert_limit_reached', async () => {
    const h = harness()
    for (let i = 0; i < 20; i += 1) await post(h, VALID, `key-fill-${i}`)
    const res = await post(h, VALID, 'key-21st-1')
    expect(res.status).toBe(400)
    expect(res.body).toMatchObject({ code: 'alert_limit_reached' })
  })

  test('limit is checked before the price: 21st alert on an unknown price is alert_limit_reached', async () => {
    const h = harness(new PriceBook({ BTCUSDT: '97000' }))
    for (let i = 0; i < 20; i += 1) await post(h, VALID, `key-fill-${i}`)
    const res = await post(h, { ...VALID, symbol: 'SOLUSDT' }, 'key-21st-1')
    expect(res.body).toMatchObject({ code: 'alert_limit_reached' })
  })

  test('a price book without the symbol → 503 price_unavailable', async () => {
    const h = harness(new PriceBook({}))
    expect(await rejectionOf(post(h, VALID))).toMatchObject({ status: 503, code: 'price_unavailable' })
  })

  test('price_unavailable is not stored: the same key works once the price exists', async () => {
    const prices = new PriceBook({})
    const h = harness(prices)
    expect(await rejectionOf(post(h, VALID))).toMatchObject({ status: 503 })
    prices.apply({ symbol: 'BTCUSDT', price: '97000', ts: '2026-12-03T10:00:00.000Z' })
    expect((await post(h, VALID)).status).toBe(201)
  })

  test.each([
    ['crossing_up', '97000'],
    ['crossing_up', '90000'],
    ['crossing_down', '97000'],
    ['crossing_down', '98000'],
  ])('%s at %s with last 97000 → 400 level_already_crossed', async (condition, level) => {
    const res = await post(harness(), { ...VALID, condition, level })
    expect(res.status).toBe(400)
    expect(res.body).toMatchObject({ code: 'level_already_crossed' })
  })

  test('crossing_up at 97000.00000001 is accepted', async () => {
    expect((await post(harness(), { ...VALID, level: '97000.00000001' })).status).toBe(201)
  })
})

describe('createAlert: idempotency', () => {
  test('the same key and body → identical status and body, one alert', async () => {
    const h = harness()
    const first = await post(h, VALID)
    const second = await post(h, VALID)
    expect(second).toEqual(first)
    expect(h.states.get('alice').book.snapshot()).toHaveLength(1)
    expect(h.states.get('alice').journal.events()).toHaveLength(1)
  })

  test('the body is compared normalised: "100000.0" equals "100000", " tp " equals "tp"', async () => {
    const h = harness()
    const first = await post(h, VALID)
    expect(await post(h, { ...VALID, level: '100000.0', note: ' tp ' })).toEqual(first)
    expect(h.states.get('alice').book.snapshot()).toHaveLength(1)
  })

  test('the stored response is replayed even after the alert changed', async () => {
    const h = harness()
    const first = await post(h, VALID)
    h.states.get('alice').book.cancel(uuid(1))
    expect(await post(h, VALID)).toEqual(first)
  })

  test('the same key with a different body → 409 idempotency_conflict', async () => {
    const h = harness()
    await post(h, VALID)
    expect(await rejectionOf(post(h, { ...VALID, level: '100001' }))).toMatchObject({ status: 409, code: 'idempotency_conflict' })
    expect(await rejectionOf(post(h, { ...VALID, note: 'other' }))).toMatchObject({ status: 409 })
  })

  test('a stored level_already_crossed replays after the price moved back', async () => {
    const prices = new PriceBook()
    const h = harness(prices)
    const body = { ...VALID, level: '98000' }
    prices.apply({ symbol: 'BTCUSDT', price: '99000', ts: '2026-12-03T10:00:00.000Z' })
    const rejected = await post(h, body)
    expect(rejected.body).toMatchObject({ code: 'level_already_crossed' })
    prices.apply({ symbol: 'BTCUSDT', price: '97000', ts: '2026-12-03T10:00:01.000Z' })
    expect(await post(h, body)).toEqual(rejected)
    expect(h.states.get('alice').book.snapshot()).toHaveLength(0)
  })

  test('a stored alert_limit_reached replays even after a slot became free', async () => {
    const h = harness()
    for (let i = 0; i < 20; i += 1) await post(h, VALID, `key-fill-${i}`)
    const rejected = await post(h, VALID, 'key-21st-1')
    h.states.get('alice').book.cancel(uuid(1))
    expect(await post(h, VALID, 'key-21st-1')).toEqual(rejected)
  })

  test('422, 413 and key-format errors leave the key unused', async () => {
    const h = harness()
    expect(await rejectionOf(post(h, { ...VALID, level: 1 }))).toMatchObject({ status: 422 })
    expect((await post(h, VALID)).status).toBe(201)
  })

  test('keys are per user: alice and bob use the same key and both get an alert', async () => {
    const h = harness()
    expect((await post(h, VALID, KEY, 'alice')).status).toBe(201)
    expect((await post(h, { ...VALID, level: '100001' }, KEY, 'bob')).status).toBe(201)
  })

  test('the 101st stored key evicts the oldest: its key is unused again', async () => {
    const h = harness()
    // Inactive alerts do not count towards the limit of 20; cancel to keep creating.
    for (let i = 0; i < 101; i += 1) {
      const res = await post(h, VALID, `key-${i.toString().padStart(4, '0')}`)
      expect(res.status).toBe(201)
      h.states.get('alice').book.cancel(uuid(i + 1))
    }
    // key-0000 was evicted: reusing it with another body is a new request, not a conflict.
    expect((await post(h, { ...VALID, level: '100002' }, 'key-0000')).status).toBe(201)
    // key-0002 is still stored.
    expect(await rejectionOf(post(h, { ...VALID, level: '100002' }, 'key-0002'))).toMatchObject({ status: 409 })
  })
})

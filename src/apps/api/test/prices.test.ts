import { afterEach, describe, expect, test } from 'bun:test'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { buildApp } from '../src/build-app'
import { boundAddress } from '../src/common/address'
import type { Clock, Scheduler } from '../src/common/clock'
import type { PriceMode } from '../src/config'
import { PriceBook } from '../src/prices/price-book'

let running: NestExpressApplication | null = null

afterEach(async () => {
  await running?.close()
  running = null
})

/** Scheduler whose tasks run only when the test calls them. */
class FakeScheduler implements Scheduler {
  readonly tasks: { intervalMs: number; task: () => void; stopped: boolean }[] = []

  every(intervalMs: number, task: () => void): () => void {
    const entry = { intervalMs, task, stopped: false }
    this.tasks.push(entry)
    return () => {
      entry.stopped = true
    }
  }
}

class FakeClock implements Clock {
  constructor(private ms: number) {}
  now(): number {
    return this.ms
  }
  advance(ms: number): void {
    this.ms += ms
  }
}

const T0 = Date.parse('2026-12-03T10:00:00.000Z')

interface Started {
  readonly base: string
  readonly book: PriceBook
  readonly scheduler: FakeScheduler
  readonly clock: FakeClock
}

/** `random` returns the factor draw `u = 5000` (the maximum rise of 0.05 %) every time. */
async function start(mode: PriceMode): Promise<Started> {
  const scheduler = new FakeScheduler()
  const clock = new FakeClock(T0)
  const app = await buildApp({ scheduler, clock, random: () => 0.99995 }, { priceMode: mode, logger: false })
  await app.listen(0, '127.0.0.1')
  running = app
  return {
    base: `http://127.0.0.1:${boundAddress(app.getHttpServer()).port}`,
    book: app.get(PriceBook),
    scheduler,
    clock,
  }
}

function postTick(base: string, body: unknown): Promise<Response> {
  return fetch(`${base}/__test/ticks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

describe('random mode', () => {
  test('a scheduler task every 100 ms produces one tick for each of the three symbols', async () => {
    const { book, scheduler, clock } = await start('random')
    expect(scheduler.tasks.map((t) => t.intervalMs)).toEqual([100])
    expect(book.last('BTCUSDT')?.lastTs).toBeNull()

    scheduler.tasks[0]?.task()
    expect(book.last('BTCUSDT')).toMatchObject({ lastPrice: '97048.5', lastTs: '2026-12-03T10:00:00.000Z' })
    expect(book.last('ETHUSDT')).toMatchObject({ lastPrice: '3501.75', lastTs: '2026-12-03T10:00:00.000Z' })
    expect(book.last('SOLUSDT')).toMatchObject({ lastPrice: '180.09', lastTs: '2026-12-03T10:00:00.000Z' })

    clock.advance(100)
    scheduler.tasks[0]?.task()
    expect(book.last('BTCUSDT')).toMatchObject({ lastPrice: '97097.02', lastTs: '2026-12-03T10:00:00.100Z' })
  })

  test('a tick generated at the same instant as the previous one is dropped as stale', async () => {
    const { book, scheduler } = await start('random')
    scheduler.tasks[0]?.task()
    scheduler.tasks[0]?.task()
    expect(book.last('BTCUSDT')?.lastPrice).toBe('97048.5')
  })

  test('POST /__test/ticks does not exist', async () => {
    const { base } = await start('random')
    const res = await postTick(base, { symbol: 'BTCUSDT', price: '1', ts: '2026-12-03T10:00:00.000Z' })
    expect(res.status).toBe(404)
  })

  test('the ticker stops when the application shuts down', async () => {
    const { scheduler } = await start('random')
    expect(scheduler.tasks[0]?.stopped).toBe(false)
    await running?.close()
    running = null
    expect(scheduler.tasks[0]?.stopped).toBe(true)
  })
})

describe('manual mode', () => {
  test('no ticks arrive on their own: nothing is scheduled and the start prices stay', async () => {
    const { book, scheduler } = await start('manual')
    expect(scheduler.tasks).toEqual([])
    expect(book.last('BTCUSDT')).toMatchObject({ lastPrice: '97000', lastTs: null })
    expect(book.last('ETHUSDT')?.lastPrice).toBe('3500')
    expect(book.last('SOLUSDT')?.lastPrice).toBe('180')
  })

  test('POST /__test/ticks applies a valid tick and answers 204 without any identity', async () => {
    const { base, book } = await start('manual')
    const res = await postTick(base, { symbol: 'BTCUSDT', price: '97123.45', ts: '2026-12-03T10:00:00.000Z' })
    expect(res.status).toBe(204)
    expect(await res.text()).toBe('')
    expect(book.last('BTCUSDT')).toMatchObject({ lastPrice: '97123.45', lastTs: '2026-12-03T10:00:00.000Z' })
  })

  test('the first tick of a symbol is accepted with any valid ts, also an old one', async () => {
    const { base } = await start('manual')
    const res = await postTick(base, { symbol: 'SOLUSDT', price: '181', ts: '2000-01-01T00:00:00.000Z' })
    expect(res.status).toBe(204)
  })

  test('an invalid tick answers 422 validation_failed with the field paths and changes nothing', async () => {
    const { base, book } = await start('manual')
    const res = await postTick(base, { symbol: 'XRPUSDT', price: '0', ts: 'yesterday' })
    expect(res.status).toBe(422)
    expect(res.headers.get('content-type')).toContain('application/json')
    expect(await res.json()).toEqual({
      code: 'validation_failed',
      detail: expect.any(String),
      issues: [
        { path: 'symbol', message: expect.any(String) },
        { path: 'price', message: expect.any(String) },
        { path: 'ts', message: expect.any(String) },
      ],
    })
    expect(book.last('BTCUSDT')?.lastTs).toBeNull()
  })

  test('a body that is not JSON answers 422 with the issue path ""', async () => {
    const { base } = await start('manual')
    const res = await postTick(base, '{not json')
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({
      code: 'validation_failed',
      detail: expect.any(String),
      issues: [{ path: '', message: expect.any(String) }],
    })
  })

  test('a tick whose ts is equal to or earlier than the previous one answers 409 stale_tick and is not applied', async () => {
    const { base, book } = await start('manual')
    await postTick(base, { symbol: 'BTCUSDT', price: '97100', ts: '2026-12-03T10:00:01.000Z' })
    const equal = await postTick(base, { symbol: 'BTCUSDT', price: '1', ts: '2026-12-03T10:00:01.000Z' })
    expect(equal.status).toBe(409)
    expect(await equal.json()).toEqual({ code: 'stale_tick', detail: expect.any(String) })
    const earlier = await postTick(base, { symbol: 'BTCUSDT', price: '2', ts: '2026-12-03T10:00:00.999Z' })
    expect(earlier.status).toBe(409)
    expect(book.last('BTCUSDT')?.lastPrice).toBe('97100')
  })

  test('the ts of another symbol does not make a tick stale', async () => {
    const { base } = await start('manual')
    await postTick(base, { symbol: 'BTCUSDT', price: '97100', ts: '2026-12-03T10:00:05.000Z' })
    const res = await postTick(base, { symbol: 'ETHUSDT', price: '3501', ts: '2026-12-03T10:00:00.000Z' })
    expect(res.status).toBe(204)
  })
})

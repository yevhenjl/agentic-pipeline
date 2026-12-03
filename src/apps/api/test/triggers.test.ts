import { afterEach, describe, expect, test } from 'bun:test'
import { alertOf, startServer, type TestServer } from './support/http-server'

let server: TestServer | null = null

afterEach(async () => {
  await server?.app.close()
  server = null
})

async function start(): Promise<TestServer> {
  server = await startServer()
  return server
}

const UP_100K = { symbol: 'BTCUSDT', condition: 'crossing_up', level: '100000' }

describe('tick → trigger (US1, FR-024)', () => {
  test('an active alert triggers once with the tick string and the tick time; later recrossings change nothing', async () => {
    const s = await start()
    const id = alertOf(await s.create(UP_100K)).id

    await s.tick('BTCUSDT', '99999.99', '2026-12-03T11:00:01.000Z')
    expect((await s.list()).alerts[0]).toMatchObject({ status: 'active', triggeredAt: null, triggeredPrice: null })

    await s.tick('BTCUSDT', '100000.12', '2026-12-03T11:00:02.000Z')
    const triggered = (await s.list()).alerts[0]
    expect(triggered).toMatchObject({
      id,
      status: 'triggered',
      triggeredPrice: '100000.12',
      triggeredAt: '2026-12-03T11:00:02.000Z',
      cancelledAt: null,
    })

    await s.tick('BTCUSDT', '90000', '2026-12-03T11:00:03.000Z')
    await s.tick('BTCUSDT', '101000', '2026-12-03T11:00:04.000Z')
    expect((await s.list()).alerts[0]).toEqual(triggered)
    const events = s.states.get('alice').journal.events().map((e) => e.type)
    expect(events).toEqual(['alert.created', 'alert.triggered'])
  })

  test('the alert.triggered event carries the full triggered alert and the next event id', async () => {
    const s = await start()
    await s.create(UP_100K)
    await s.tick('BTCUSDT', '100000', '2026-12-03T11:00:01.000Z')
    const [, event] = s.states.get('alice').journal.events()
    expect(event).toMatchObject({
      type: 'alert.triggered',
      id: `${s.states.epoch}-2`,
      data: { status: 'triggered', triggeredPrice: '100000', triggeredAt: '2026-12-03T11:00:01.000Z' },
    })
    expect((await s.list()).lastEventId).toBe(`${s.states.epoch}-2`)
  })

  test('a crossing_down alert triggers on a tick exactly at its level (touching counts)', async () => {
    const s = await start()
    await s.create({ symbol: 'BTCUSDT', condition: 'crossing_down', level: '95000' })
    await s.tick('BTCUSDT', '95000.01', '2026-12-03T11:00:01.000Z')
    expect((await s.list()).alerts[0]?.status).toBe('active')
    await s.tick('BTCUSDT', '95000', '2026-12-03T11:00:02.000Z')
    expect((await s.list()).alerts[0]).toMatchObject({ status: 'triggered', triggeredPrice: '95000' })
  })

  test('a tick of another symbol does not trigger the alert', async () => {
    const s = await start()
    await s.create(UP_100K)
    await s.tick('ETHUSDT', '200000', '2026-12-03T11:00:01.000Z')
    expect((await s.list()).alerts[0]?.status).toBe('active')
  })

  test('one tick triggers several alerts, with events in createdAt order, not level order', async () => {
    const s = await start()
    const first = alertOf(await s.create({ ...UP_100K, level: '99000' }))
    const second = alertOf(await s.create({ ...UP_100K, level: '98000' }))
    const third = alertOf(await s.create({ ...UP_100K, level: '101000' }))

    await s.tick('BTCUSDT', '100000', '2026-12-03T11:00:01.000Z')

    const triggered = s.states
      .get('alice')
      .journal.events()
      .filter((e) => e.type === 'alert.triggered')
    expect(triggered.map((e) => e.data.id)).toEqual([first.id, second.id])
    const byId = new Map((await s.list()).alerts.map((a) => [a.id, a.status]))
    expect(byId.get(first.id)).toBe('triggered')
    expect(byId.get(second.id)).toBe('triggered')
    expect(byId.get(third.id)).toBe('active')
  })

  test("only the owner sees the trigger: another user's journal and list stay untouched", async () => {
    const s = await start()
    await s.create(UP_100K, 'alice')
    await s.create({ ...UP_100K, level: '120000' }, 'bob')
    await s.tick('BTCUSDT', '100000', '2026-12-03T11:00:01.000Z')
    expect(s.states.get('bob').journal.events().map((e) => e.type)).toEqual(['alert.created'])
    expect((await s.list('bob')).alerts[0]?.status).toBe('active')
  })
})

describe('cancel vs crossing tick (FR-021, T11)', () => {
  test('cancel first, then the crossing tick: the alert stays cancelled, one terminal event', async () => {
    const s = await start()
    const id = alertOf(await s.create(UP_100K)).id
    expect((await s.cancel(id)).status).toBe(200)
    await s.tick('BTCUSDT', '100001', '2026-12-03T11:00:01.000Z')
    expect((await s.list()).alerts[0]).toMatchObject({ id, status: 'cancelled', triggeredAt: null, triggeredPrice: null })
    expect(s.states.get('alice').journal.events().map((e) => e.type)).toEqual(['alert.created', 'alert.cancelled'])
  })

  test('crossing tick first, then cancel: 409 alert_not_active, the alert stays triggered, one terminal event', async () => {
    const s = await start()
    const id = alertOf(await s.create(UP_100K)).id
    await s.tick('BTCUSDT', '100001', '2026-12-03T11:00:01.000Z')
    const reply = await s.cancel(id)
    expect(reply.status).toBe(409)
    expect(reply.json).toMatchObject({ code: 'alert_not_active' })
    expect((await s.list()).alerts[0]).toMatchObject({ id, status: 'triggered', cancelledAt: null })
    expect(s.states.get('alice').journal.events().map((e) => e.type)).toEqual(['alert.created', 'alert.triggered'])
  })

  test('a cancelled alert is not revived by later crossings', async () => {
    const s = await start()
    const id = alertOf(await s.create(UP_100K)).id
    await s.cancel(id)
    await s.tick('BTCUSDT', '100001', '2026-12-03T11:00:01.000Z')
    await s.tick('BTCUSDT', '90000', '2026-12-03T11:00:02.000Z')
    await s.tick('BTCUSDT', '100002', '2026-12-03T11:00:03.000Z')
    expect((await s.list()).alerts[0]?.status).toBe('cancelled')
    expect(s.states.get('alice').journal.events()).toHaveLength(2)
  })
})

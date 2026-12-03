// A listening manual-mode app with fake clock, ids and scheduler, and small helpers to call it.

import { Alert, AlertListResponse } from '@alerts/contracts'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { UserStates } from '../../src/alerts/user-states'
import { buildApp } from '../../src/build-app'
import { boundAddress } from '../../src/common/address'
import type { Scheduler } from '../../src/common/clock'
import { fakeClock, sequentialIds, type FakeClock } from './fakes'

/** Scheduler whose tasks run only when the test calls them. */
export class FakeScheduler implements Scheduler {
  readonly tasks: { intervalMs: number; task: () => void; stopped: boolean }[] = []

  every(intervalMs: number, task: () => void): () => void {
    const entry = { intervalMs, task, stopped: false }
    this.tasks.push(entry)
    return () => {
      entry.stopped = true
    }
  }

  /** Runs every running task with this interval once. */
  run(intervalMs: number): void {
    for (const entry of this.tasks) if (entry.intervalMs === intervalMs && !entry.stopped) entry.task()
  }

  /** Tasks with this interval that have not been stopped. */
  running(intervalMs: number): number {
    return this.tasks.filter((entry) => entry.intervalMs === intervalMs && !entry.stopped).length
  }
}

export interface Reply {
  readonly status: number
  readonly json: unknown
}

export interface TestServer {
  readonly app: NestExpressApplication
  readonly base: string
  readonly clock: FakeClock
  readonly scheduler: FakeScheduler
  readonly states: UserStates
  /** Creates an alert for `user`; the clock moves 200 ms first so the rate limit never interferes. */
  create(body: Record<string, string>, user?: string): Promise<Reply>
  cancel(id: string, user?: string): Promise<Reply>
  list(user?: string): Promise<AlertListResponse>
  /** Sends a manual tick; `ts` defaults to a time one second later than the previous default. */
  tick(symbol: string, price: string, ts?: string): Promise<Reply>
}

export async function startServer(): Promise<TestServer> {
  const clock = fakeClock()
  const scheduler = new FakeScheduler()
  const app = await buildApp(
    { clock, scheduler, newId: sequentialIds(), random: () => 0 },
    { logger: false, priceMode: 'manual' },
  )
  await app.listen(0, '127.0.0.1')
  const base = `http://127.0.0.1:${boundAddress(app.getHttpServer()).port}`
  let keys = 0
  let tickTime = Date.parse('2026-12-03T11:00:00.000Z')

  async function send(
    method: string,
    path: string,
    user: string | null,
    extra: Record<string, string>,
    body?: unknown,
  ): Promise<Reply> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json', ...extra }
    if (user !== null) headers['X-User-Id'] = user
    const res = await fetch(`${base}${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const text = await res.text()
    let json: unknown = null
    try {
      json = JSON.parse(text)
    } catch {
      json = null
    }
    return { status: res.status, json }
  }

  return {
    app,
    base,
    clock,
    scheduler,
    get states() {
      return app.get(UserStates)
    },
    create(body, user = 'alice') {
      clock.advance(200)
      keys += 1
      return send('POST', '/alerts', user, { 'Idempotency-Key': `key-${String(keys).padStart(6, '0')}` }, body)
    },
    cancel(id, user = 'alice') {
      clock.advance(200)
      return send('DELETE', `/alerts/${id}`, user, {})
    },
    async list(user = 'alice') {
      return AlertListResponse.parse((await send('GET', '/alerts', user, {})).json)
    },
    tick(symbol, price, ts) {
      tickTime += 1000
      return send('POST', '/__test/ticks', null, {}, { symbol, price, ts: ts ?? new Date(tickTime).toISOString() })
    },
  }
}

export function alertOf(reply: Reply): Alert {
  return Alert.parse(reply.json)
}

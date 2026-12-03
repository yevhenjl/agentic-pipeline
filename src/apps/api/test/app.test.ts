import { afterEach, describe, expect, test } from 'bun:test'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { buildApp } from '../src/build-app'
import { bootstrap } from '../src/bootstrap'
import { ProbeModule } from './support/probe-module'

let running: NestExpressApplication | null = null

afterEach(async () => {
  await running?.close()
  running = null
})

async function start(): Promise<string> {
  const app = await buildApp({}, { extraModules: [ProbeModule], logger: false })
  await app.listen(0, '127.0.0.1')
  running = app
  const address = app.getHttpServer().address() as { port: number }
  return `http://127.0.0.1:${address.port}`
}

describe('global error filter', () => {
  test('ApiError becomes {code, detail, ...extra} with its status', async () => {
    const base = await start()
    const res = await fetch(`${base}/__probe/api-error`)
    expect(res.status).toBe(400)
    expect(res.headers.get('content-type')).toContain('application/json')
    expect(await res.json()).toEqual({
      code: 'level_already_crossed',
      detail: 'Level is already crossed',
      issues: [{ path: 'level', message: 'm' }],
    })
  })

  test('an unknown error becomes 500 {"code":"internal","detail":"Internal error"} without stack or message', async () => {
    const base = await start()
    const res = await fetch(`${base}/__probe/boom`)
    expect(res.status).toBe(500)
    const text = await res.text()
    expect(JSON.parse(text)).toEqual({ code: 'internal', detail: 'Internal error' })
    expect(text).not.toContain('secret internal detail')
    expect(text).not.toContain('at ')
  })

  test('an unknown route stays 404, not 500', async () => {
    const base = await start()
    const res = await fetch(`${base}/no-such-route`)
    expect(res.status).toBe(404)
  })
})

describe('request body handling', () => {
  test('the built-in body parser is off: the controller sees no parsed body', async () => {
    const base = await start()
    const res = await fetch(`${base}/__probe/echo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ a: 1 }),
    })
    expect(await res.json()).toEqual({ bodyParsed: false })
  })
})

describe('bootstrap', () => {
  test('listens on the loopback interface only', async () => {
    const { app, address } = await bootstrap({ priceMode: 'random', port: 0 }, {})
    running = app
    expect(address.host).toBe('127.0.0.1')
    expect(address.port).toBeGreaterThan(0)
    const bound = app.getHttpServer().address() as { address: string }
    expect(bound.address).toBe('127.0.0.1')
  })

  test('enables shutdown hooks: the process gets a SIGTERM listener that closing the app removes', async () => {
    const before = process.listenerCount('SIGTERM')
    const { app } = await bootstrap({ priceMode: 'random', port: 0 }, {})
    expect(process.listenerCount('SIGTERM')).toBe(before + 1)
    await app.close()
    expect(process.listenerCount('SIGTERM')).toBe(before)
  })
})
